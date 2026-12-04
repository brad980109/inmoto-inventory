import { Router } from 'express';
import { db, tx, attachStocks } from '../db.js';
import { audit } from '../audit.js';
import { changeStock, cleanSerials, movedSerials, serialsAt } from '../stock.js';
import { bad, notFound, str, toInt, pagedQuery, today } from '../util.js';

/** 調撥單：確認後從來源倉扣、目的倉加；作廢則反向 */
export const transfers = Router();

const LIST_SELECT = `
  SELECT o.*, wf.name AS from_name, wt.name AS to_name,
    (SELECT COUNT(*) FROM transfer_items i WHERE i.order_id = o.id) AS item_count,
    (SELECT COALESCE(SUM(qty), 0) FROM transfer_items i WHERE i.order_id = o.id) AS total_qty
  FROM transfer_orders o
  JOIN warehouses wf ON wf.id = o.from_warehouse_id
  JOIN warehouses wt ON wt.id = o.to_warehouse_id`;

transfers.get('/', (req, res) => {
  const where = [];
  const params = [];
  const q = str(req.query.q);
  if (q) {
    where.push(`(o.order_no LIKE ? OR o.note LIKE ? OR EXISTS (
      SELECT 1 FROM transfer_items i JOIN products p ON p.id = i.product_id
      WHERE i.order_id = o.id AND (p.internal_sku LIKE ? OR p.supplier_sku LIKE ? OR p.name LIKE ?)))`);
    params.push(...Array(5).fill(`%${q}%`));
  }
  if (str(req.query.status)) { where.push('o.status = ?'); params.push(req.query.status); }
  if (toInt(req.query.warehouse_id)) {
    where.push('(o.from_warehouse_id = ? OR o.to_warehouse_id = ?)');
    params.push(toInt(req.query.warehouse_id), toInt(req.query.warehouse_id));
  }
  if (str(req.query.from)) { where.push('o.order_date >= ?'); params.push(req.query.from); }
  if (str(req.query.to)) { where.push('o.order_date <= ?'); params.push(req.query.to); }
  res.json(pagedQuery({
    selectSql: LIST_SELECT,
    countSql: 'SELECT COUNT(*) AS c FROM transfer_orders o',
    where, params, orderBy: 'o.order_date DESC, o.id DESC', query: req.query,
  }));
});

function loadOrder(id) {
  const order = db.prepare(`${LIST_SELECT} WHERE o.id = ?`).get(id);
  if (!order) throw notFound('找不到調撥單');
  order.items = db.prepare(`
    SELECT i.id, i.product_id, i.qty, i.serials, p.internal_sku, p.supplier_sku, p.name, p.unit, p.image_path, p.stock
    FROM transfer_items i JOIN products p ON p.id = i.product_id
    WHERE i.order_id = ? ORDER BY i.id`).all(id);
  attachStocks(order.items, 'product_id');
  order.items.forEach((it) => { it.serials = cleanSerials(it.serials); });
  return order;
}

transfers.get('/:id', (req, res) => res.json(loadOrder(toInt(req.params.id))));

function parseBody(body) {
  const from = toInt(body.from_warehouse_id);
  const to = toInt(body.to_warehouse_id);
  const exists = (id) => id && db.prepare('SELECT 1 FROM warehouses WHERE id = ? AND active = 1').get(id);
  if (!exists(from)) throw bad('請選擇來源倉庫');
  if (!exists(to)) throw bad('請選擇目的倉庫');
  if (from === to) throw bad('來源倉庫和目的倉庫不能相同');
  const orderDate = str(body.order_date) || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) throw bad('日期格式錯誤');
  const items = (Array.isArray(body.items) ? body.items : []).map((it) => ({
    product_id: toInt(it.product_id),
    qty: toInt(it.qty, 0),
    serials: cleanSerials(it.serials),
  }));
  if (!items.length) throw bad('請至少加入一項商品');
  for (const it of items) {
    if (!it.product_id || !db.prepare('SELECT 1 FROM products WHERE id = ?').get(it.product_id)) throw bad('明細中有不存在的商品');
    if (it.qty <= 0) throw bad('數量必須大於 0（整數）');
  }
  return { from, to, orderDate, items, note: str(body.note) };
}

const insertItem = db.prepare('INSERT INTO transfer_items (order_id, product_id, qty, serials) VALUES (?, ?, ?, ?)');

function nextOrderNo(date) {
  const base = `TR-${date.replaceAll('-', '')}-`;
  const last = db.prepare('SELECT order_no FROM transfer_orders WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1').get(`${base}%`);
  const seq = last ? Number(last.order_no.slice(base.length)) + 1 : 1;
  return base + String(seq).padStart(3, '0');
}

transfers.post('/', (req, res) => {
  const b = parseBody(req.body);
  const result = tx(() => {
    const orderNo = nextOrderNo(b.orderDate);
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO transfer_orders (order_no, from_warehouse_id, to_warehouse_id, order_date, note, created_by)
      VALUES (?, ?, ?, ?, ?, ?)`).run(orderNo, b.from, b.to, b.orderDate, b.note, req.user.username);
    const id = Number(lastInsertRowid);
    b.items.forEach((it) => insertItem.run(id, it.product_id, it.qty, it.serials.length ? JSON.stringify(it.serials) : null));
    return { id, order_no: orderNo };
  });
  audit(req, '新增調撥單', result.order_no);
  res.json(result);
});

transfers.put('/:id', (req, res) => {
  const id = toInt(req.params.id);
  const b = parseBody(req.body);
  const o = tx(() => {
    const o = db.prepare('SELECT * FROM transfer_orders WHERE id = ?').get(id);
    if (!o) throw notFound('找不到調撥單');
    if (o.status !== 'draft') throw bad('只有草稿可以修改');
    db.prepare('UPDATE transfer_orders SET from_warehouse_id = ?, to_warehouse_id = ?, order_date = ?, note = ? WHERE id = ?')
      .run(b.from, b.to, b.orderDate, b.note, id);
    db.prepare('DELETE FROM transfer_items WHERE order_id = ?').run(id);
    b.items.forEach((it) => insertItem.run(id, it.product_id, it.qty, it.serials.length ? JSON.stringify(it.serials) : null));
    return o;
  });
  audit(req, '修改調撥單', o.order_no);
  res.json({ ok: true });
});

transfers.delete('/:id', (req, res) => {
  const id = toInt(req.params.id);
  const o = db.prepare('SELECT * FROM transfer_orders WHERE id = ?').get(id);
  if (!o) throw notFound('找不到調撥單');
  if (o.status !== 'draft') throw bad('只有草稿可以刪除，已確認的單據請用作廢');
  db.prepare('DELETE FROM transfer_orders WHERE id = ?').run(id);
  audit(req, '刪除調撥單', o.order_no);
  res.json({ ok: true });
});

function move(o, { reverse, type, note, username }) {
  const items = db.prepare('SELECT product_id, qty, serials FROM transfer_items WHERE order_id = ?').all(o.id);
  const [out, into] = reverse ? [o.to_warehouse_id, o.from_warehouse_id] : [o.from_warehouse_id, o.to_warehouse_id];
  for (const it of items) {
    // 編號跟著移動：轉出時扣了哪些號，轉入就放哪些號；作廢時把當初移過去的號移回來
    const want = reverse
      ? serialsAt(it.product_id, movedSerials(o.order_no, it.product_id, 'in'), out)
      : cleanSerials(it.serials);
    const taken = changeStock({ productId: it.product_id, warehouseId: out, delta: -it.qty, type, refNo: o.order_no, note, username, serials: want.slice(0, it.qty) });
    changeStock({ productId: it.product_id, warehouseId: into, delta: it.qty, type, refNo: o.order_no, note, username, serials: taken.serials });
  }
}

transfers.post('/:id/confirm', (req, res) => {
  const id = toInt(req.params.id);
  const o = tx(() => {
    const o = db.prepare('SELECT * FROM transfer_orders WHERE id = ?').get(id);
    if (!o) throw notFound('找不到調撥單');
    if (o.status !== 'draft') throw bad('此單據已確認或已作廢');
    move(o, { reverse: false, type: 'transfer', username: req.user.username });
    db.prepare("UPDATE transfer_orders SET status = 'confirmed', confirmed_at = datetime('now','localtime') WHERE id = ?").run(id);
    return o;
  });
  audit(req, '確認調撥', o.order_no);
  res.json({ ok: true });
});

transfers.post('/:id/void', (req, res) => {
  const id = toInt(req.params.id);
  const reason = str(req.body.reason);
  const o = tx(() => {
    const o = db.prepare('SELECT * FROM transfer_orders WHERE id = ?').get(id);
    if (!o) throw notFound('找不到調撥單');
    if (o.legacy) throw bad('舊系統匯入的單據不能作廢');
    if (o.status === 'void') throw bad('此單據已作廢');
    if (o.status === 'confirmed') move(o, { reverse: true, type: 'void', note: reason, username: req.user.username });
    const note = reason ? [o.note, `作廢原因：${reason}`].filter(Boolean).join('\n') : o.note;
    db.prepare("UPDATE transfer_orders SET status = 'void', note = ? WHERE id = ?").run(note, id);
    return o;
  });
  audit(req, '作廢調撥單', `${o.order_no}${reason ? `：${reason}` : ''}`);
  res.json({ ok: true });
});
