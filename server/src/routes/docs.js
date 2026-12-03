import { Router } from 'express';
import { db, tx, attachStocks } from '../db.js';
import { audit } from '../audit.js';
import { bad, notFound, str, toInt, toNum, pagedQuery, today, round2 } from '../util.js';
import { nextNo } from './orders.js';

/**
 * 報價單、客戶訂單、採購單（不影響庫存的前置單據）
 *   報價單 → 轉客戶訂單 → 轉銷貨單（可分批，追蹤已出貨）
 *   採購單 → 轉進貨單（可分批，追蹤已到貨）
 * 狀態：open（進行中）/ closed（已結案、已轉單）/ void（作廢）
 */
const DOC_CFG = {
  quote: {
    orders: 'quotes', items: 'quote_items', party: 'customers', fk: 'customer_id', prefix: 'QT', label: '報價單',
    hasWarehouse: false, extraDate: 'valid_until',
    downstream: { table: 'cust_orders', label: '客戶訂單', statusDone: ['open', 'closed'] },
  },
  custOrder: {
    orders: 'cust_orders', items: 'cust_order_items', party: 'customers', fk: 'customer_id', prefix: 'CO', label: '客戶訂單',
    hasWarehouse: true, extraDate: 'due_date',
    upstream: { table: 'quotes', label: '報價單' },
    downstream: { table: 'sales_orders', label: '銷貨單', statusDone: ['confirmed'] },
  },
  supplyOrder: {
    orders: 'supply_orders', items: 'supply_order_items', party: 'suppliers', fk: 'supplier_id', prefix: 'PU', label: '採購單',
    hasWarehouse: true, extraDate: 'due_date',
    downstream: { table: 'purchase_orders', label: '進貨單', statusDone: ['confirmed'] },
  },
};

function docRouter(kind) {
  const cfg = DOC_CFG[kind];
  const r = Router();

  const LIST_SELECT = `
    SELECT o.*, pt.name AS party_name, pt.code AS party_code, ${cfg.hasWarehouse ? 'w.name' : 'NULL'} AS warehouse_name,
      (SELECT COUNT(*) FROM ${cfg.items} i WHERE i.order_id = o.id) AS item_count,
      (SELECT COALESCE(SUM(i.qty), 0) FROM ${cfg.items} i WHERE i.order_id = o.id) AS total_qty,
      (SELECT COALESCE(SUM(MAX(i.qty - i.done_qty, 0)), 0) FROM ${cfg.items} i WHERE i.order_id = o.id) AS remaining_qty
    FROM ${cfg.orders} o JOIN ${cfg.party} pt ON pt.id = o.${cfg.fk}
    ${cfg.hasWarehouse ? 'LEFT JOIN warehouses w ON w.id = o.warehouse_id' : ''}`;

  r.get('/', (req, res) => {
    const where = [];
    const params = [];
    const q = str(req.query.q);
    if (q) {
      where.push(`(o.order_no LIKE ? OR pt.name LIKE ? OR pt.code LIKE ? OR o.note LIKE ? OR EXISTS (
        SELECT 1 FROM ${cfg.items} i JOIN products p ON p.id = i.product_id
        WHERE i.order_id = o.id AND (p.internal_sku LIKE ? OR p.supplier_sku LIKE ? OR p.name LIKE ?)))`);
      params.push(...Array(7).fill(`%${q}%`));
    }
    if (str(req.query.status)) { where.push('o.status = ?'); params.push(req.query.status); }
    if (toInt(req.query.party_id)) { where.push(`o.${cfg.fk} = ?`); params.push(toInt(req.query.party_id)); }
    if (str(req.query.from)) { where.push('o.order_date >= ?'); params.push(req.query.from); }
    if (str(req.query.to)) { where.push('o.order_date <= ?'); params.push(req.query.to); }
    res.json(pagedQuery({
      selectSql: LIST_SELECT,
      countSql: `SELECT COUNT(*) AS c FROM ${cfg.orders} o JOIN ${cfg.party} pt ON pt.id = o.${cfg.fk}`,
      where, params, orderBy: 'o.order_date DESC, o.id DESC', query: req.query,
    }));
  });

  function loadDoc(id) {
    const o = db.prepare(`${LIST_SELECT} WHERE o.id = ?`).get(id);
    if (!o) throw notFound(`找不到${cfg.label}`);
    o.party_id = o[cfg.fk];
    o.items = db.prepare(`
      SELECT i.id, i.product_id, i.qty, i.price, i.qty * i.price AS amount, i.done_qty, i.note,
        p.internal_sku, p.supplier_sku, p.name, p.unit, p.image_path, p.stock,
        p.sale_price, p.wholesale_price, p.list_price, p.cost_price
      FROM ${cfg.items} i JOIN products p ON p.id = i.product_id WHERE i.order_id = ? ORDER BY i.id`).all(id);
    attachStocks(o.items, 'product_id');
    o.downstream = db.prepare(`SELECT id, order_no, order_date, status FROM ${cfg.downstream.table} WHERE src_order_id = ? ORDER BY id`).all(id);
    if (cfg.upstream && o.src_order_id) {
      o.upstream = db.prepare(`SELECT id, order_no FROM ${cfg.upstream.table} WHERE id = ?`).get(o.src_order_id) || null;
    }
    return o;
  }

  r.get('/:id', (req, res) => res.json(loadDoc(toInt(req.params.id))));

  function parseBody(body) {
    const partyId = toInt(body.party_id);
    if (!partyId || !db.prepare(`SELECT 1 FROM ${cfg.party} WHERE id = ?`).get(partyId)) {
      throw bad(cfg.party === 'suppliers' ? '請選擇供應商' : '請選擇客戶');
    }
    let warehouseId = null;
    if (cfg.hasWarehouse) {
      warehouseId = toInt(body.warehouse_id);
      if (!warehouseId || !db.prepare('SELECT 1 FROM warehouses WHERE id = ? AND active = 1').get(warehouseId)) throw bad('請選擇倉庫');
    }
    const orderDate = str(body.order_date) || today();
    const extra = str(body[cfg.extraDate]);
    for (const d of [orderDate, extra].filter(Boolean)) if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw bad('日期格式錯誤');
    const items = (Array.isArray(body.items) ? body.items : []).map((it) => ({
      product_id: toInt(it.product_id), qty: toInt(it.qty, 0), price: toNum(it.price), note: str(it.note),
    }));
    if (!items.length) throw bad('請至少加入一項商品');
    for (const it of items) {
      if (!it.product_id || !db.prepare('SELECT 1 FROM products WHERE id = ?').get(it.product_id)) throw bad('明細中有不存在的商品');
      if (it.qty <= 0) throw bad('數量必須大於 0');
      if (it.price < 0) throw bad('單價不能是負數');
    }
    const total = round2(items.reduce((s, it) => s + it.qty * it.price, 0));
    return { partyId, warehouseId, orderDate, extra, items, total, note: str(body.note) };
  }

  const insertItem = db.prepare(`INSERT INTO ${cfg.items} (order_id, product_id, qty, price, note, src_item_id) VALUES (?, ?, ?, ?, ?, ?)`);

  r.post('/', (req, res) => {
    const b = parseBody(req.body);
    const result = tx(() => {
      const no = nextNo(cfg.orders, cfg.prefix, b.orderDate);
      const id = Number(db.prepare(`INSERT INTO ${cfg.orders}
        (order_no, ${cfg.fk}, ${cfg.hasWarehouse ? 'warehouse_id, ' : ''}order_date, ${cfg.extraDate}, total, note, created_by)
        VALUES (?, ?, ${cfg.hasWarehouse ? '?, ' : ''}?, ?, ?, ?, ?)`)
        .run(...[no, b.partyId, ...(cfg.hasWarehouse ? [b.warehouseId] : []), b.orderDate, b.extra, b.total, b.note, req.user.username]).lastInsertRowid);
      b.items.forEach((it) => insertItem.run(id, it.product_id, it.qty, it.price, it.note, null));
      return { id, order_no: no };
    });
    audit(req, `新增${cfg.label}`, result.order_no);
    res.json(result);
  });

  // 還沒有任何出貨 / 到貨 / 轉單時才能修改或作廢
  function assertUntouched(o) {
    if (o.legacy) throw bad('舊系統匯入的單據不能修改');
    if (o.status !== 'open') throw bad('只有進行中的單據可以修改');
    const done = db.prepare(`SELECT COALESCE(SUM(done_qty), 0) AS s FROM ${cfg.items} WHERE order_id = ?`).get(o.id).s;
    const down = db.prepare(`SELECT COUNT(*) AS c FROM ${cfg.downstream.table} WHERE src_order_id = ? AND status != 'void'`).get(o.id).c;
    if (done || down) throw bad(`已經轉出${cfg.downstream.label}，不能修改；可以用「結案」停止後續出貨`);
  }

  r.put('/:id', (req, res) => {
    const id = toInt(req.params.id);
    const b = parseBody(req.body);
    const o = tx(() => {
      const o = db.prepare(`SELECT * FROM ${cfg.orders} WHERE id = ?`).get(id);
      if (!o) throw notFound(`找不到${cfg.label}`);
      assertUntouched(o);
      db.prepare(`UPDATE ${cfg.orders} SET ${cfg.fk} = ?, ${cfg.hasWarehouse ? 'warehouse_id = ?, ' : ''}order_date = ?, ${cfg.extraDate} = ?, total = ?, note = ? WHERE id = ?`)
        .run(...[b.partyId, ...(cfg.hasWarehouse ? [b.warehouseId] : []), b.orderDate, b.extra, b.total, b.note, id]);
      db.prepare(`DELETE FROM ${cfg.items} WHERE order_id = ?`).run(id);
      b.items.forEach((it) => insertItem.run(id, it.product_id, it.qty, it.price, it.note, null));
      return o;
    });
    audit(req, `修改${cfg.label}`, o.order_no);
    res.json({ ok: true });
  });

  const setStatus = (action, from, to, label) => r.post(`/:id/${action}`, (req, res) => {
    const id = toInt(req.params.id);
    const o = db.prepare(`SELECT * FROM ${cfg.orders} WHERE id = ?`).get(id);
    if (!o) throw notFound(`找不到${cfg.label}`);
    if (action === 'void') assertUntouched(o);
    else if (o.status !== from) throw bad(`目前狀態不能${label}`);
    const reason = str(req.body.reason);
    const note = reason ? [o.note, `${label}原因：${reason}`].filter(Boolean).join('\n') : o.note;
    db.prepare(`UPDATE ${cfg.orders} SET status = ?, note = ? WHERE id = ?`).run(to, note, id);
    audit(req, `${label}${cfg.label}`, `${o.order_no}${reason ? `：${reason}` : ''}`);
    res.json({ ok: true });
  });
  setStatus('void', 'open', 'void', '作廢');
  setStatus('close', 'open', 'closed', '結案');
  setStatus('reopen', 'closed', 'open', '重新開啟');

  return r;
}

export const quotes = docRouter('quote');
export const custOrders = docRouter('custOrder');
export const supplyOrders = docRouter('supplyOrder');

/* ---------------- 轉單 ---------------- */

// 報價單 → 客戶訂單（整張轉，報價單結案）
quotes.post('/:id/to-order', (req, res) => {
  const id = toInt(req.params.id);
  const result = tx(() => {
    const q = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id);
    if (!q) throw notFound('找不到報價單');
    if (q.status !== 'open') throw bad('只有進行中的報價單可以轉訂單');
    const warehouseId = toInt(req.body.warehouse_id) || db.prepare('SELECT id FROM warehouses WHERE active = 1 ORDER BY sort, id LIMIT 1').get().id;
    const date = today();
    const no = nextNo('cust_orders', 'CO', date);
    const oid = Number(db.prepare(`INSERT INTO cust_orders (order_no, customer_id, warehouse_id, order_date, total, note, src_order_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(no, q.customer_id, warehouseId, date, q.total, q.note, id, req.user.username).lastInsertRowid);
    const items = db.prepare('SELECT * FROM quote_items WHERE order_id = ?').all(id);
    const ins = db.prepare('INSERT INTO cust_order_items (order_id, product_id, qty, price, note, src_item_id) VALUES (?, ?, ?, ?, ?, ?)');
    items.forEach((it) => ins.run(oid, it.product_id, it.qty, it.price, it.note, it.id));
    db.prepare("UPDATE quote_items SET done_qty = qty WHERE order_id = ?").run(id);
    db.prepare("UPDATE quotes SET status = 'closed' WHERE id = ?").run(id);
    return { id: oid, order_no: no, from: q.order_no };
  });
  audit(req, '報價單轉訂單', `${result.from} → ${result.order_no}`);
  res.json(result);
});

// 客戶訂單 → 銷貨單草稿；採購單 → 進貨單草稿（帶入未交數量）
function toDraft(srcKind, target) {
  const s = DOC_CFG[srcKind];
  return (req, res) => {
    const id = toInt(req.params.id);
    const result = tx(() => {
      const o = db.prepare(`SELECT * FROM ${s.orders} WHERE id = ?`).get(id);
      if (!o) throw notFound(`找不到${s.label}`);
      if (o.status !== 'open') throw bad(`只有進行中的${s.label}可以轉單`);
      const draft = db.prepare(`SELECT order_no FROM ${target.orders} WHERE src_order_id = ? AND status = 'draft'`).get(id);
      if (draft) throw bad(`已經有一張${target.label}草稿 ${draft.order_no}，請先確認或刪除`);
      const items = db.prepare(`SELECT * FROM ${s.items} WHERE order_id = ? AND done_qty < qty`).all(id);
      if (!items.length) throw bad('已全部交貨，沒有可轉的數量');
      const date = today();
      const no = nextNo(target.orders, target.prefix, date);
      const total = round2(items.reduce((sum, it) => sum + (it.qty - it.done_qty) * it.price, 0));
      const nid = Number(db.prepare(`INSERT INTO ${target.orders}
        (order_no, ${s.fk}, warehouse_id, payment_method, order_date, total, note, src_order_id, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(no, o[s.fk], o.warehouse_id, target.defaultPayment, date, total,
        `由${s.label} ${o.order_no} 轉入`, id, req.user.username).lastInsertRowid);
      const ins = db.prepare(`INSERT INTO ${target.items} (order_id, product_id, qty, price, src_item_id, note) VALUES (?, ?, ?, ?, ?, ?)`);
      items.forEach((it) => ins.run(nid, it.product_id, it.qty - it.done_qty, it.price, it.id, it.note));
      return { id: nid, order_no: no, from: o.order_no };
    });
    audit(req, `${s.label}轉${target.label}`, `${result.from} → ${result.order_no}`);
    res.json(result);
  };
}
custOrders.post('/:id/to-sale', toDraft('custOrder', { orders: 'sales_orders', items: 'sales_items', prefix: 'SO', label: '銷貨單', defaultPayment: 'cash' }));
supplyOrders.post('/:id/to-purchase', toDraft('supplyOrder', { orders: 'purchase_orders', items: 'purchase_items', prefix: 'PO', label: '進貨單', defaultPayment: 'credit' }));
