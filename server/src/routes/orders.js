import { Router } from 'express';
import { db, tx, attachStocks } from '../db.js';
import { audit } from '../audit.js';
import { changeStock, cleanSerials, movedSerials, serialsAt } from '../stock.js';
import { diffProduct, recordChanges } from '../productChanges.js';
import { bad, notFound, str, toInt, toNum, pagedQuery, today, PAYMENT_METHODS, round2 } from '../util.js';

/**
 * 進貨單與銷貨單共用同一套邏輯：
 *  - purchase：確認入庫 → 加庫存；作廢 → 扣回
 *  - sale：確認出貨 → 扣庫存；作廢 → 加回
 *  - 明細數量可為負數（退貨），庫存方向相反
 *  - 收付款方式為當場結清時，確認後自動產生收款 / 付款單；否則成為應收 / 應付
 *  - 可由客戶訂單 / 採購單轉來，確認時累計來源明細的已出貨 / 已到貨數量
 *  - legacy = 舊系統匯入：唯讀、不可作廢（庫存已含在期初數量裡）
 */
export const ORDER_CFG = {
  purchase: {
    orders: 'purchase_orders', items: 'purchase_items', party: 'suppliers', fk: 'supplier_id', prefix: 'PO', sign: 1,
    label: '進貨單', confirmLabel: '確認入庫',
    src: { orders: 'supply_orders', items: 'supply_order_items', label: '採購單' },
    money: { table: 'payments', alloc: 'payment_allocations', fk: 'supplier_id', prefix: 'PY', label: '付款單' },
  },
  sale: {
    orders: 'sales_orders', items: 'sales_items', party: 'customers', fk: 'customer_id', prefix: 'SO', sign: -1,
    label: '銷貨單', confirmLabel: '確認出貨',
    src: { orders: 'cust_orders', items: 'cust_order_items', label: '客戶訂單' },
    money: { table: 'receipts', alloc: 'receipt_allocations', fk: 'customer_id', prefix: 'RC', label: '收款單' },
  },
};

export function nextNo(table, prefix, date, col = 'order_no') {
  const base = `${prefix}-${date.replaceAll('-', '')}-`;
  const last = db.prepare(`SELECT ${col} AS no FROM ${table} WHERE ${col} LIKE ? ORDER BY ${col} DESC LIMIT 1`).get(`${base}%`);
  const seq = last ? Number(last.no.slice(base.length)) + 1 : 1;
  return base + String(seq).padStart(3, '0');
}

function orderRouter(kind) {
  const cfg = ORDER_CFG[kind];
  const r = Router();

  const LIST_SELECT = `
    SELECT o.*, pt.name AS party_name, pt.code AS party_code, w.name AS warehouse_name,
      (SELECT COUNT(*) FROM ${cfg.items} i WHERE i.order_id = o.id) AS item_count,
      CASE WHEN o.status = 'confirmed' THEN ROUND(o.total - o.paid_amount, 2) ELSE 0 END AS balance
    FROM ${cfg.orders} o JOIN ${cfg.party} pt ON pt.id = o.${cfg.fk}
    LEFT JOIN warehouses w ON w.id = o.warehouse_id`;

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
    if (toInt(req.query.warehouse_id)) { where.push('o.warehouse_id = ?'); params.push(toInt(req.query.warehouse_id)); }
    if (str(req.query.from)) { where.push('o.order_date >= ?'); params.push(req.query.from); }
    if (str(req.query.to)) { where.push('o.order_date <= ?'); params.push(req.query.to); }
    if (req.query.unpaid === '1') where.push("o.status = 'confirmed' AND ABS(o.total - o.paid_amount) > 0.005");
    if (req.query.legacy === '0') where.push('o.legacy = 0');
    if (req.query.legacy === '1') where.push('o.legacy = 1');
    res.json(pagedQuery({
      selectSql: LIST_SELECT,
      countSql: `SELECT COUNT(*) AS c FROM ${cfg.orders} o JOIN ${cfg.party} pt ON pt.id = o.${cfg.fk}`,
      where, params, orderBy: 'o.order_date DESC, o.id DESC', query: req.query,
    }));
  });

  function loadOrder(id) {
    const order = db.prepare(`${LIST_SELECT} WHERE o.id = ?`).get(id);
    if (!order) throw notFound(`找不到${cfg.label}`);
    order.party_id = order[cfg.fk];
    order.items = db.prepare(`
      SELECT i.id, i.product_id, i.qty, i.price, i.qty * i.price AS amount, i.src_item_id, i.note, i.serials,
        i.warehouse_id, iw.name AS item_warehouse_name,
        p.internal_sku, p.supplier_sku, p.name, p.unit, p.image_path, p.stock,
        si.qty AS src_qty, si.done_qty AS src_done_qty
      FROM ${cfg.items} i JOIN products p ON p.id = i.product_id
      LEFT JOIN warehouses iw ON iw.id = i.warehouse_id
      LEFT JOIN ${cfg.src.items} si ON si.id = i.src_item_id
      WHERE i.order_id = ? ORDER BY i.id`).all(id);
    attachStocks(order.items, 'product_id');
    order.items.forEach((it) => { it.serials = cleanSerials(it.serials); });
    if (order.src_order_id) {
      order.src_order = db.prepare(`SELECT id, order_no FROM ${cfg.src.orders} WHERE id = ?`).get(order.src_order_id) || null;
    }
    order.payments = db.prepare(`
      SELECT m.id, m.receipt_no, m.receipt_date, m.method, m.status, m.auto, a.amount
      FROM ${cfg.money.alloc} a JOIN ${cfg.money.table} m ON m.id = a.receipt_id
      WHERE a.order_id = ? ORDER BY m.receipt_date, m.id`).all(id);
    return order;
  }

  r.get('/:id', (req, res) => res.json(loadOrder(toInt(req.params.id))));

  // 這張單入庫時產生的條碼編號（印條碼用）
  r.get('/:id/units', (req, res) => {
    const o = db.prepare(`SELECT order_no, status FROM ${cfg.orders} WHERE id = ?`).get(toInt(req.params.id));
    if (!o) throw notFound(`找不到${cfg.label}`);
    const rows = db.prepare(`SELECT u.product_id, u.serial, u.warehouse_id FROM product_units u
      WHERE u.in_ref = ? ORDER BY u.product_id, u.serial`).all(o.order_no);
    res.json({ status: o.status, units: rows });
  });

  function parseBody(body) {
    const partyId = toInt(body.party_id);
    if (!partyId || !db.prepare(`SELECT 1 FROM ${cfg.party} WHERE id = ?`).get(partyId)) {
      throw bad(kind === 'purchase' ? '請選擇供應商' : '請選擇客戶');
    }
    const warehouseId = toInt(body.warehouse_id);
    if (!warehouseId || !db.prepare('SELECT 1 FROM warehouses WHERE id = ? AND active = 1').get(warehouseId)) {
      throw bad('請選擇倉庫');
    }
    const paymentMethod = str(body.payment_method) || 'cash';
    if (!PAYMENT_METHODS[paymentMethod]) throw bad('收付款方式不正確');
    const orderDate = str(body.order_date) || today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) throw bad('日期格式錯誤');
    const srcOrderId = toInt(body.src_order_id);
    const items = (Array.isArray(body.items) ? body.items : []).map((it) => ({
      product_id: toInt(it.product_id),
      qty: toInt(it.qty, 0),
      price: toNum(it.price),
      src_item_id: srcOrderId ? toInt(it.src_item_id) : null,
      note: str(it.note),
      serials: cleanSerials(it.serials),
    }));
    if (!items.length) throw bad('請至少加入一項商品');
    for (const it of items) {
      if (!it.product_id || !db.prepare('SELECT 1 FROM products WHERE id = ?').get(it.product_id)) throw bad('明細中有不存在的商品');
      if (!it.qty) throw bad('數量不能是 0（退貨請輸入負數）');
      if (it.price < 0) throw bad('單價不能是負數');
      if (it.src_item_id) {
        const si = db.prepare(`SELECT product_id FROM ${cfg.src.items} WHERE id = ? AND order_id = ?`).get(it.src_item_id, srcOrderId);
        if (!si || si.product_id !== it.product_id) it.src_item_id = null;
      }
    }
    const total = round2(items.reduce((s, it) => s + it.qty * it.price, 0));
    return { partyId, warehouseId, paymentMethod, orderDate, items, total, srcOrderId, note: str(body.note) };
  }

  const insertItem = db.prepare(`INSERT INTO ${cfg.items} (order_id, product_id, qty, price, src_item_id, note, serials) VALUES (?, ?, ?, ?, ?, ?, ?)`);

  r.post('/', (req, res) => {
    const b = parseBody(req.body);
    const result = tx(() => {
      const orderNo = nextNo(cfg.orders, cfg.prefix, b.orderDate);
      const { lastInsertRowid } = db.prepare(
        `INSERT INTO ${cfg.orders} (order_no, ${cfg.fk}, warehouse_id, payment_method, order_date, total, note, src_order_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(orderNo, b.partyId, b.warehouseId, b.paymentMethod, b.orderDate, b.total, b.note, b.srcOrderId, req.user.username);
      const id = Number(lastInsertRowid);
      b.items.forEach((it) => insertItem.run(id, it.product_id, it.qty, it.price, it.src_item_id, it.note, it.serials.length ? JSON.stringify(it.serials) : null));
      return { id, order_no: orderNo };
    });
    audit(req, `新增${cfg.label}`, result.order_no);
    res.json(result);
  });

  r.put('/:id', (req, res) => {
    const id = toInt(req.params.id);
    const b = parseBody(req.body);
    const order = tx(() => {
      const o = db.prepare(`SELECT * FROM ${cfg.orders} WHERE id = ?`).get(id);
      if (!o) throw notFound(`找不到${cfg.label}`);
      if (o.status !== 'draft') throw bad('只有草稿可以修改');
      db.prepare(`UPDATE ${cfg.orders} SET ${cfg.fk} = ?, warehouse_id = ?, payment_method = ?, order_date = ?, total = ?, note = ?, src_order_id = ? WHERE id = ?`)
        .run(b.partyId, b.warehouseId, b.paymentMethod, b.orderDate, b.total, b.note, b.srcOrderId, id);
      db.prepare(`DELETE FROM ${cfg.items} WHERE order_id = ?`).run(id);
      b.items.forEach((it) => insertItem.run(id, it.product_id, it.qty, it.price, it.src_item_id, it.note, it.serials.length ? JSON.stringify(it.serials) : null));
      return o;
    });
    audit(req, `修改${cfg.label}`, order.order_no);
    res.json({ ok: true });
  });

  r.delete('/:id', (req, res) => {
    const id = toInt(req.params.id);
    const o = db.prepare(`SELECT * FROM ${cfg.orders} WHERE id = ?`).get(id);
    if (!o) throw notFound(`找不到${cfg.label}`);
    if (o.status !== 'draft') throw bad('只有草稿可以刪除，已確認的單據請用作廢');
    db.prepare(`DELETE FROM ${cfg.orders} WHERE id = ?`).run(id);
    audit(req, `刪除${cfg.label}`, o.order_no);
    res.json({ ok: true });
  });

  // 來源訂單 / 採購單的已出貨（到貨）數量，並自動結案或重新開啟
  function applySource(orderId, direction) {
    const lines = db.prepare(`SELECT src_item_id, qty FROM ${cfg.items} WHERE order_id = ? AND src_item_id IS NOT NULL`).all(orderId);
    if (!lines.length) return;
    const upd = db.prepare(`UPDATE ${cfg.src.items} SET done_qty = done_qty + ? WHERE id = ?`);
    const touched = new Set();
    for (const l of lines) {
      if (direction > 0 && l.qty > 0) {
        const si = db.prepare(`SELECT s.qty, s.done_qty, p.internal_sku FROM ${cfg.src.items} s JOIN products p ON p.id = s.product_id WHERE s.id = ?`).get(l.src_item_id);
        if (si && si.done_qty + l.qty > si.qty) {
          throw bad(`${si.internal_sku} 超過${cfg.src.label}的未交數量（訂 ${si.qty}，已交 ${si.done_qty}，本次 ${l.qty}）`);
        }
      }
      upd.run(direction * l.qty, l.src_item_id);
      const so = db.prepare(`SELECT order_id FROM ${cfg.src.items} WHERE id = ?`).get(l.src_item_id);
      if (so) touched.add(so.order_id);
    }
    for (const sid of touched) {
      const left = db.prepare(`SELECT COUNT(*) AS c FROM ${cfg.src.items} WHERE order_id = ? AND done_qty < qty`).get(sid).c;
      const s = db.prepare(`SELECT status FROM ${cfg.src.orders} WHERE id = ?`).get(sid);
      if (left === 0 && s.status === 'open') db.prepare(`UPDATE ${cfg.src.orders} SET status = 'closed' WHERE id = ?`).run(sid);
      if (left > 0 && s.status === 'closed' && direction < 0) db.prepare(`UPDATE ${cfg.src.orders} SET status = 'open' WHERE id = ?`).run(sid);
    }
  }

  r.post('/:id/confirm', (req, res) => {
    const id = toInt(req.params.id);
    const o = tx(() => {
      const o = db.prepare(`SELECT * FROM ${cfg.orders} WHERE id = ?`).get(id);
      if (!o) throw notFound(`找不到${cfg.label}`);
      if (o.status !== 'draft') throw bad('此單據已確認或已作廢');
      const items = db.prepare(`SELECT product_id, qty, price, serials FROM ${cfg.items} WHERE order_id = ?`).all(id);
      for (const it of items) {
        const delta = cfg.sign * it.qty;
        changeStock({
          productId: it.product_id, warehouseId: o.warehouse_id, delta,
          type: kind, refNo: o.order_no, username: req.user.username,
          serials: cleanSerials(it.serials),
          newSerials: kind === 'purchase' && delta > 0, // 進貨入庫：每一個都產生新的條碼編號
        });
      }
      if (kind === 'purchase') {
        const upd = db.prepare(`UPDATE products SET last_cost = ?,
          last_in_date = CASE WHEN last_in_date IS NULL OR last_in_date < ? THEN ? ELSE last_in_date END WHERE id = ?`);
        const getCost = db.prepare('SELECT last_cost FROM products WHERE id = ?');
        items.filter((x) => x.qty > 0).forEach((x) => {
          // 最近進價有變時記到商品編輯紀錄（來源：哪張進貨單）
          recordChanges(req, x.product_id, diffProduct(getCost.get(x.product_id) || {}, { last_cost: x.price }), `進貨單 ${o.order_no} 確認入庫`);
          upd.run(x.price, o.order_date, o.order_date, x.product_id);
        });
      } else {
        db.prepare(`UPDATE products SET
          last_out_date = CASE WHEN last_out_date IS NULL OR last_out_date < ? THEN ? ELSE last_out_date END
          WHERE id IN (SELECT product_id FROM sales_items WHERE order_id = ? AND qty > 0)`).run(o.order_date, o.order_date, id);
      }
      applySource(id, 1);
      db.prepare(`UPDATE ${cfg.orders} SET status = 'confirmed', confirmed_at = datetime('now','localtime') WHERE id = ?`).run(id);

      // 當場結清：自動產生收款 / 付款單
      if (PAYMENT_METHODS[o.payment_method]?.immediate && Math.abs(o.total) > 0.005) {
        const no = nextNo(cfg.money.table, cfg.money.prefix, o.order_date, 'receipt_no');
        const mid = Number(db.prepare(`INSERT INTO ${cfg.money.table}
          (receipt_no, ${cfg.money.fk}, receipt_date, method, amount, auto, note, created_by) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`)
          .run(no, o[cfg.fk], o.order_date, o.payment_method, o.total, `${cfg.label} ${o.order_no} 當場結清`, req.user.username).lastInsertRowid);
        db.prepare(`INSERT INTO ${cfg.money.alloc} (receipt_id, order_id, amount) VALUES (?, ?, ?)`).run(mid, id, o.total);
        db.prepare(`UPDATE ${cfg.orders} SET paid_amount = total WHERE id = ?`).run(id);
      }
      return o;
    });
    audit(req, `${cfg.confirmLabel}`, o.order_no);
    res.json({ ok: true });
  });

  r.post('/:id/void', (req, res) => {
    const id = toInt(req.params.id);
    const reason = str(req.body.reason);
    const o = tx(() => {
      const o = db.prepare(`SELECT * FROM ${cfg.orders} WHERE id = ?`).get(id);
      if (!o) throw notFound(`找不到${cfg.label}`);
      if (o.legacy) throw bad('舊系統匯入的單據不能作廢');
      if (o.status === 'void') throw bad('此單據已作廢');
      if (o.status === 'confirmed') {
        const manual = db.prepare(`SELECT m.receipt_no FROM ${cfg.money.alloc} a JOIN ${cfg.money.table} m ON m.id = a.receipt_id
          WHERE a.order_id = ? AND m.status = 'confirmed' AND m.auto = 0`).all(id);
        if (manual.length) throw bad(`此單已有${cfg.money.label}沖帳（${manual.map((m) => m.receipt_no).join('、')}），請先作廢${cfg.money.label}`);
        // 作廢自動產生的收付款單
        db.prepare(`UPDATE ${cfg.money.table} SET status = 'void' WHERE auto = 1 AND id IN (SELECT receipt_id FROM ${cfg.money.alloc} WHERE order_id = ?)`).run(id);
        const items = db.prepare(`SELECT product_id, SUM(qty) AS qty FROM ${cfg.items} WHERE order_id = ? GROUP BY product_id`).all(id);
        for (const it of items) {
          const delta = -cfg.sign * it.qty;
          // 當初出庫的編號放回來；當初入庫（含新產生）的編號拿走——只處理目前狀態還對得上的
          const serials = delta > 0
            ? serialsAt(it.product_id, movedSerials(o.order_no, it.product_id, 'out'), null)
            : serialsAt(it.product_id, movedSerials(o.order_no, it.product_id, 'in'), o.warehouse_id);
          changeStock({
            productId: it.product_id, warehouseId: o.warehouse_id, delta,
            type: 'void', refNo: o.order_no, note: reason, username: req.user.username,
            serials: serials.slice(0, Math.abs(delta)),
          });
        }
        applySource(id, -1);
      }
      const note = reason ? [o.note, `作廢原因：${reason}`].filter(Boolean).join('\n') : o.note;
      db.prepare(`UPDATE ${cfg.orders} SET status = 'void', paid_amount = 0, note = ? WHERE id = ?`).run(note, id);
      return o;
    });
    audit(req, `作廢${cfg.label}`, `${o.order_no}${reason ? `：${reason}` : ''}`);
    res.json({ ok: true });
  });

  return r;
}

export const purchases = orderRouter('purchase');
export const sales = orderRouter('sale');
