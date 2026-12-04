// Banco de dados SQLite (módulo nativo do Node 22.13+). Sem pacotes externos.
// Tabelas:
//   pedidos            – um registro por comprador, com status e dados do Pix
//   eventos            – histórico de cada pedido (criado, consultado, pago, liberado...)
//   notificacoes       – cada webhook recebido (hash do corpo), para idempotência

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const STATUS = Object.freeze({
  PENDENTE: 'PENDENTE', // pedido criado, aguardando Pix
  PAGO: 'PAGO', // Mercado Pago confirmou approved
  EXPIRADO: 'EXPIRADO', // QR Code venceu sem pagamento
  ERRO: 'ERRO', // falha ao criar a cobrança
});

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS pedidos (
      codigo          TEXT PRIMARY KEY,           -- identificador público, aleatório
      reference_id    TEXT NOT NULL UNIQUE,       -- external_reference no Mercado Pago
      order_id        TEXT UNIQUE,                -- id do pagamento no Mercado Pago
      status          TEXT NOT NULL,
      valor_centavos  INTEGER NOT NULL,
      produto         TEXT NOT NULL,
      nome            TEXT NOT NULL,
      email           TEXT NOT NULL,
      cpf_final       TEXT NOT NULL,              -- só os 2 últimos dígitos (o CPF completo vai só ao Mercado Pago)
      qr_text         TEXT,                       -- Pix copia e cola
      qr_png_url      TEXT,                       -- (não usado: versão antiga)
      expira_em       TEXT,
      charge_id       TEXT,
      pago_em         TEXT,
      liberado_em     TEXT,                       -- quando o acesso foi liberado (uma única vez)
      ultima_consulta TEXT,
      criado_em       TEXT NOT NULL,
      atualizado_em   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pedidos_status ON pedidos(status);

    CREATE TABLE IF NOT EXISTS eventos (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo    TEXT NOT NULL REFERENCES pedidos(codigo),
      tipo      TEXT NOT NULL,
      detalhe   TEXT,
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_eventos_codigo ON eventos(codigo);

    CREATE TABLE IF NOT EXISTS notificacoes (
      hash        TEXT PRIMARY KEY,               -- sha256 do corpo recebido
      order_id    TEXT,
      recebida_em TEXT NOT NULL,
      resultado   TEXT
    );
  `);
  // Migração: coluna da imagem do QR (base64) para bancos criados antes.
  const cols = db.prepare('PRAGMA table_info(pedidos)').all().map((c) => c.name);
  if (!cols.includes('qr_base64')) db.exec('ALTER TABLE pedidos ADD COLUMN qr_base64 TEXT');
  return db;
}

function now() {
  return new Date().toISOString();
}

class Repo {
  constructor(file) {
    this.db = open(file);
    this.s = {
      insert: this.db.prepare(`
        INSERT INTO pedidos (codigo, reference_id, status, valor_centavos, produto, nome, email, cpf_final, criado_em, atualizado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
      setPix: this.db.prepare(`
        UPDATE pedidos SET order_id = ?, qr_text = ?, qr_base64 = ?, expira_em = ?, atualizado_em = ?
        WHERE codigo = ? AND order_id IS NULL`),
      setErro: this.db.prepare(`UPDATE pedidos SET status = 'ERRO', atualizado_em = ? WHERE codigo = ? AND status = 'PENDENTE'`),
      // Idempotente: só muda se ainda não estiver PAGO.
      markPaid: this.db.prepare(`
        UPDATE pedidos SET status = 'PAGO', charge_id = ?, pago_em = ?, atualizado_em = ?
        WHERE codigo = ? AND status IN ('PENDENTE', 'EXPIRADO')`),
      markExpired: this.db.prepare(`UPDATE pedidos SET status = 'EXPIRADO', atualizado_em = ? WHERE codigo = ? AND status = 'PENDENTE'`),
      // Liberação acontece uma única vez.
      markReleased: this.db.prepare(`UPDATE pedidos SET liberado_em = ?, atualizado_em = ? WHERE codigo = ? AND status = 'PAGO' AND liberado_em IS NULL`),
      touch: this.db.prepare(`UPDATE pedidos SET ultima_consulta = ? WHERE codigo = ?`),
      get: this.db.prepare(`SELECT * FROM pedidos WHERE codigo = ?`),
      byRef: this.db.prepare(`SELECT * FROM pedidos WHERE reference_id = ?`),
      byOrder: this.db.prepare(`SELECT * FROM pedidos WHERE order_id = ?`),
      event: this.db.prepare(`INSERT INTO eventos (codigo, tipo, detalhe, criado_em) VALUES (?, ?, ?, ?)`),
      events: this.db.prepare(`SELECT tipo, detalhe, criado_em FROM eventos WHERE codigo = ? ORDER BY id`),
      notif: this.db.prepare(`INSERT OR IGNORE INTO notificacoes (hash, order_id, recebida_em) VALUES (?, ?, ?)`),
      notifResult: this.db.prepare(`UPDATE notificacoes SET resultado = ? WHERE hash = ?`),
      notifForget: this.db.prepare(`DELETE FROM notificacoes WHERE hash = ?`),
    };
  }

  create(p) {
    const t = now();
    this.s.insert.run(p.codigo, p.referenceId, STATUS.PENDENTE, p.valorCentavos, p.produto, p.nome, p.email, p.cpfFinal, t, t);
    this.event(p.codigo, 'CRIADO', `valor=${p.valorCentavos}`);
    return this.get(p.codigo);
  }

  setPix(codigo, { orderId, qrText, qrBase64, expiraEm }) {
    this.s.setPix.run(orderId, qrText, qrBase64 || null, expiraEm, now(), codigo);
    this.event(codigo, 'PIX_GERADO', orderId);
  }

  setErro(codigo, detalhe) {
    this.s.setErro.run(now(), codigo);
    this.event(codigo, 'ERRO', detalhe);
  }

  // Retorna true só na PRIMEIRA vez que o pedido vira PAGO.
  markPaid(codigo, { chargeId, pagoEm, origem }) {
    const r = this.s.markPaid.run(chargeId || null, pagoEm || now(), now(), codigo);
    if (r.changes > 0) {
      this.event(codigo, 'PAGO', `origem=${origem} charge=${chargeId || '-'}`);
      return true;
    }
    return false;
  }

  markExpired(codigo) {
    const r = this.s.markExpired.run(now(), codigo);
    if (r.changes > 0) this.event(codigo, 'EXPIRADO', null);
  }

  // Retorna true só na primeira liberação.
  markReleased(codigo) {
    const t = now();
    const r = this.s.markReleased.run(t, t, codigo);
    if (r.changes > 0) this.event(codigo, 'ACESSO_LIBERADO', null);
    return r.changes > 0;
  }

  touch(codigo) {
    this.s.touch.run(now(), codigo);
  }

  get(codigo) {
    return this.s.get.get(codigo) || null;
  }

  findByReferenceId(ref) {
    return this.s.byRef.get(ref) || null;
  }

  findByOrderId(orderId) {
    return this.s.byOrder.get(orderId) || null;
  }

  event(codigo, tipo, detalhe) {
    this.s.event.run(codigo, tipo, detalhe == null ? null : String(detalhe).slice(0, 500), now());
  }

  events(codigo) {
    return this.s.events.all(codigo);
  }

  // Registra a notificação. Retorna false se o mesmo corpo já foi processado antes.
  registerNotification(hash, orderId) {
    return this.s.notif.run(hash, orderId || null, now()).changes > 0;
  }

  notificationResult(hash, resultado) {
    this.s.notifResult.run(resultado, hash);
  }

  // Se o processamento falhar, apaga o registro para o Mercado Pago poder reenviar.
  forgetNotification(hash) {
    this.s.notifForget.run(hash);
  }
}

module.exports = { Repo, STATUS };
