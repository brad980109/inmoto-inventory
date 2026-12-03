import { Router } from 'express';
import { db, tx } from '../db.js';
import { audit } from '../audit.js';
import { bad, notFound, str, toInt, toNum, pagedQuery, today, sendTable, PAYMENT_METHODS, round2 } from '../util.js';
import { nextNo } from './orders.js';

/**
 * 應收 / 應付帳款與收款單 / 付款單
 *   ar：sales_orders ← receipts（customers）
 *   ap：purchase_orders ← payments（suppliers）
 * 帳款 = 已確認單據的 total - paid_amount
 */
const FIN = {
  ar: {
    orders: 'sales_orders', party: 'customers', fk: 'customer_id', money: 'receipts', alloc: 'receipt_allocations',
    prefix: 'RC', label: '收款單', partyLabel: '客戶', balanceLabel: '應收',
  },
  ap: {
    orders: 'purchase_orders', party: 'suppliers', fk: 'supplier_id', money: 'payments', alloc: 'payment_allocations',
    prefix: 'PY', label: '付款單', partyLabel: '供應商', balanceLabel: '應付',
  },
};
const OPEN = "o.status = 'confirmed' AND ABS(o.total - o.paid_amount) > 0.005";

/* ---------- 應收 / 應付總覽（依客戶 / 供應商） ---------- */
function balanceRouter(k) {
  const c = FIN[k];
  const r = Router();

  r.get('/', async (req, res) => {
    const where = [OPEN];
    const params = [];
    const q = str(req.query.q);
    if (q) { where.push('(pt.name LIKE ? OR pt.code LIKE ? OR pt.phone LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const base = `FROM ${c.orders} o JOIN ${c.party} pt ON pt.id = o.${c.fk} WHERE ${where.join(' AND ')}`;
    const select = `SELECT pt.id AS party_id, pt.name AS party_name, pt.code AS party_code, pt.phone,
        COUNT(*) AS order_count, ROUND(SUM(o.total - o.paid_amount), 2) AS balance,
        MIN(o.order_date) AS oldest_date, MAX(o.order_date) AS latest_date ${base} GROUP BY pt.id`;
    const summary = db.prepare(`SELECT COUNT(DISTINCT o.${c.fk}) AS parties, COUNT(*) AS orders, ROUND(COALESCE(SUM(o.total - o.paid_amount), 0), 2) AS balance ${base}`).get(...params);
    if (req.query.format === 'xlsx') {
      const rows = db.prepare(`${select} ORDER BY balance DESC`).all(...params);
      return sendTable(req, res, {
        title: `${c.balanceLabel}帳款_${today()}`,
        columns: [
          { key: 'party_code', label: '代號' }, { key: 'party_name', label: c.partyLabel, width: 24 }, { key: 'phone', label: '電話' },
          { key: 'order_count', label: '未結單數' }, { key: 'balance', label: `${c.balanceLabel}金額` },
          { key: 'oldest_date', label: '最早單據日' }, { key: 'latest_date', label: '最近單據日' },
        ],
        rows,
        summary: { [`${c.partyLabel}數`]: summary.parties, 單數: summary.orders, [`${c.balanceLabel}合計`]: summary.balance },
      });
    }
    const { page, pageSize } = { page: Math.max(1, toInt(req.query.page, 1)), pageSize: Math.min(200, Math.max(1, toInt(req.query.pageSize, 20))) };
    const sort = req.query.sort === 'oldest' ? 'oldest_date ASC' : 'balance DESC';
    const rows = db.prepare(`${select} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize);
    res.json({ rows, total: summary.parties, summary });
  });

  // 某客戶 / 供應商的未結單據（收付款沖帳用）
  r.get('/:partyId/orders', (req, res) => {
    res.json(db.prepare(`SELECT o.id, o.order_no, o.order_date, o.total, o.paid_amount, o.payment_method, o.legacy,
        ROUND(o.total - o.paid_amount, 2) AS balance
      FROM ${c.orders} o WHERE o.${c.fk} = ? AND ${OPEN} ORDER BY o.order_date, o.id`).all(toInt(req.params.partyId)));
  });
  return r;
}
export const receivables = balanceRouter('ar');
export const payables = balanceRouter('ap');

/* ---------- 收款單 / 付款單 ---------- */
function moneyRouter(k) {
  const c = FIN[k];
  const r = Router();
  const SELECT = `SELECT m.*, pt.name AS party_name, pt.code AS party_code,
      (SELECT COUNT(*) FROM ${c.alloc} a WHERE a.receipt_id = m.id) AS order_count
    FROM ${c.money} m JOIN ${c.party} pt ON pt.id = m.${c.fk}`;

  r.get('/', (req, res) => {
    const where = [];
    const params = [];
    const q = str(req.query.q);
    if (q) {
      where.push(`(m.receipt_no LIKE ? OR pt.name LIKE ? OR pt.code LIKE ? OR m.note LIKE ? OR EXISTS (
        SELECT 1 FROM ${c.alloc} a JOIN ${c.orders} o ON o.id = a.order_id WHERE a.receipt_id = m.id AND o.order_no LIKE ?))`);
      params.push(...Array(5).fill(`%${q}%`));
    }
    if (toInt(req.query.party_id)) { where.push(`m.${c.fk} = ?`); params.push(toInt(req.query.party_id)); }
    if (str(req.query.status)) { where.push('m.status = ?'); params.push(req.query.status); }
    if (str(req.query.method)) { where.push('m.method = ?'); params.push(req.query.method); }
    if (req.query.auto === '0') where.push('m.auto = 0');
    if (str(req.query.from)) { where.push('m.receipt_date >= ?'); params.push(req.query.from); }
    if (str(req.query.to)) { where.push('m.receipt_date <= ?'); params.push(req.query.to); }
    res.json(pagedQuery({
      selectSql: SELECT, countSql: `SELECT COUNT(*) AS c FROM ${c.money} m JOIN ${c.party} pt ON pt.id = m.${c.fk}`,
      where, params, orderBy: 'm.receipt_date DESC, m.id DESC', query: req.query,
    }));
  });

  r.get('/:id', (req, res) => {
    const m = db.prepare(`${SELECT} WHERE m.id = ?`).get(toInt(req.params.id));
    if (!m) throw notFound(`找不到${c.label}`);
    m.party_id = m[c.fk];
    m.allocations = db.prepare(`SELECT a.order_id, a.amount, o.order_no, o.order_date, o.total, o.status
      FROM ${c.alloc} a JOIN ${c.orders} o ON o.id = a.order_id WHERE a.receipt_id = ? ORDER BY o.order_date`).all(m.id);
    res.json(m);
  });

  // 建立即確認：依沖帳明細扣減各單據的未收 / 未付
  r.post('/', (req, res) => {
    const partyId = toInt(req.body.party_id);
    if (!partyId || !db.prepare(`SELECT 1 FROM ${c.party} WHERE id = ?`).get(partyId)) throw bad(`請選擇${c.partyLabel}`);
    const date = str(req.body.receipt_date) || today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad('日期格式錯誤');
    const method = str(req.body.method) || 'cash';
    if (!PAYMENT_METHODS[method]) throw bad('收付款方式不正確');
    const allocs = (Array.isArray(req.body.allocations) ? req.body.allocations : [])
      .map((a) => ({ order_id: toInt(a.order_id), amount: round2(toNum(a.amount)) }))
      .filter((a) => a.order_id && Math.abs(a.amount) > 0.005);
    if (!allocs.length) throw bad('請輸入要沖帳的單據與金額');
    const result = tx(() => {
      for (const a of allocs) {
        const o = db.prepare(`SELECT order_no, total, paid_amount, status, ${c.fk} AS pid FROM ${c.orders} WHERE id = ?`).get(a.order_id);
        if (!o || o.pid !== partyId || o.status !== 'confirmed') throw bad('沖帳的單據不正確');
        const bal = round2(o.total - o.paid_amount);
        if (Math.sign(a.amount) !== Math.sign(bal) || Math.abs(a.amount) > Math.abs(bal) + 0.005) {
          throw bad(`${o.order_no} 的沖帳金額不能超過未結金額 ${bal}`);
        }
      }
      const amount = round2(allocs.reduce((s, a) => s + a.amount, 0));
      const no = nextNo(c.money, c.prefix, date, 'receipt_no');
      const id = Number(db.prepare(`INSERT INTO ${c.money} (receipt_no, ${c.fk}, receipt_date, method, amount, note, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(no, partyId, date, method, amount, str(req.body.note), req.user.username).lastInsertRowid);
      const ins = db.prepare(`INSERT INTO ${c.alloc} (receipt_id, order_id, amount) VALUES (?, ?, ?)`);
      const upd = db.prepare(`UPDATE ${c.orders} SET paid_amount = ROUND(paid_amount + ?, 2) WHERE id = ?`);
      for (const a of allocs) { ins.run(id, a.order_id, a.amount); upd.run(a.amount, a.order_id); }
      return { id, receipt_no: no, amount };
    });
    audit(req, `新增${c.label}`, `${result.receipt_no}（${result.amount}）`);
    res.json(result);
  });

  r.post('/:id/void', (req, res) => {
    const id = toInt(req.params.id);
    const reason = str(req.body.reason);
    const m = tx(() => {
      const m = db.prepare(`SELECT * FROM ${c.money} WHERE id = ?`).get(id);
      if (!m) throw notFound(`找不到${c.label}`);
      if (m.status === 'void') throw bad('此單據已作廢');
      if (m.legacy) throw bad('舊系統匯入的單據不能作廢');
      if (m.auto) throw bad(`這張是單據當場結清自動產生的${c.label}，請作廢原單據`);
      const allocs = db.prepare(`SELECT order_id, amount FROM ${c.alloc} WHERE receipt_id = ?`).all(id);
      const upd = db.prepare(`UPDATE ${c.orders} SET paid_amount = ROUND(paid_amount - ?, 2) WHERE id = ?`);
      allocs.forEach((a) => upd.run(a.amount, a.order_id));
      const note = reason ? [m.note, `作廢原因：${reason}`].filter(Boolean).join('\n') : m.note;
      db.prepare(`UPDATE ${c.money} SET status = 'void', note = ? WHERE id = ?`).run(note, id);
      return m;
    });
    audit(req, `作廢${c.label}`, `${m.receipt_no}${reason ? `：${reason}` : ''}`);
    res.json({ ok: true });
  });
  return r;
}
export const receipts = moneyRouter('ar');
export const payments = moneyRouter('ap');
