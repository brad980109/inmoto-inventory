import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { db, UPLOAD_DIR, attachStocks, activeWarehouses, ZERO_COUNT_SQL, WAREHOUSE_COUNT_SQL } from '../db.js';
import { COST_KEYS } from '../auth.js';
import { audit } from '../audit.js';
import { bad, notFound, str, toInt, toNum, pagedQuery } from '../util.js';
import { diffProduct, recordChanges, describeChanges, productChanges } from '../productChanges.js';
import { unitStock } from '../stock.js';

/* ---------------- 倉庫 ---------------- */
export const warehouses = Router();
warehouses.get('/', (_req, res) => res.json(activeWarehouses()));

/* ---------------- 分類 ---------------- */
export const categories = Router();

categories.get('/', (_req, res) => {
  res.json(db.prepare(`
    SELECT c.id, c.name, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
    FROM categories c ORDER BY c.name`).all());
});

categories.post('/', (req, res) => {
  const name = str(req.body.name);
  if (!name) throw bad('請輸入分類名稱');
  if (db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name)) throw bad('分類名稱已存在');
  const { lastInsertRowid } = db.prepare('INSERT INTO categories (name) VALUES (?)').run(name);
  audit(req, '新增分類', name);
  res.json({ id: Number(lastInsertRowid) });
});

categories.put('/:id', (req, res) => {
  const name = str(req.body.name);
  if (!name) throw bad('請輸入分類名稱');
  const id = toInt(req.params.id);
  if (db.prepare('SELECT 1 FROM categories WHERE name = ? AND id != ?').get(name, id)) throw bad('分類名稱已存在');
  db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(name, id);
  audit(req, '修改分類', name);
  res.json({ ok: true });
});

categories.delete('/:id', (req, res) => {
  const id = toInt(req.params.id);
  if (db.prepare('SELECT 1 FROM products WHERE category_id = ?').get(id)) throw bad('此分類下還有商品，無法刪除');
  const row = db.prepare('SELECT name FROM categories WHERE id = ?').get(id);
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  audit(req, '刪除分類', row?.name);
  res.json({ ok: true });
});

/* ---------------- 供應商 / 客戶 ---------------- */
function partyRouter(table, label, orderTable, fk) {
  const r = Router();
  const fields = ['name', 'code', 'contact', 'phone', 'address', 'tax_id', 'note'];

  // 單一客戶／供應商（列印單據時帶出電話、地址、統編）
  r.get('/:id', (req, res, next) => {
    if (!/^\d+$/.test(req.params.id)) return next();
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(toInt(req.params.id));
    if (!row) throw notFound(`找不到${label}`);
    res.json(row);
  });

  r.get('/', (req, res) => {
    const where = [];
    const params = [];
    const q = str(req.query.q);
    if (q) {
      where.push('(name LIKE ? OR code LIKE ? OR contact LIKE ? OR phone LIKE ? OR tax_id LIKE ?)');
      params.push(...Array(5).fill(`%${q}%`));
    }
    if (req.query.active === '1') where.push('active = 1');
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // 客戶可能上萬筆：有分頁參數時回傳分頁結果，否則回傳全部（給下拉選單用）
    if (req.query.page) {
      return res.json(pagedQuery({
        selectSql: `SELECT * FROM ${table}`, countSql: `SELECT COUNT(*) AS c FROM ${table}`,
        where, params, orderBy: 'active DESC, name', query: req.query,
      }));
    }
    const limit = toInt(req.query.limit);
    res.json(db.prepare(`SELECT * FROM ${table} ${w} ORDER BY active DESC, name${limit ? ` LIMIT ${limit}` : ''}`).all(...params));
  });

  const values = (body) => fields.map((f) => str(body[f]));

  r.post('/', (req, res) => {
    const v = values(req.body);
    if (!v[0]) throw bad(`請輸入${label}名稱`);
    const { lastInsertRowid } = db.prepare(
      `INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`).run(...v);
    audit(req, `新增${label}`, v[0]);
    res.json({ id: Number(lastInsertRowid) });
  });

  r.put('/:id', (req, res) => {
    const v = values(req.body);
    if (!v[0]) throw bad(`請輸入${label}名稱`);
    const active = req.body.active === undefined ? 1 : (req.body.active ? 1 : 0);
    db.prepare(`UPDATE ${table} SET ${fields.map((f) => `${f} = ?`).join(',')}, active = ? WHERE id = ?`)
      .run(...v, active, toInt(req.params.id));
    audit(req, `修改${label}`, v[0]);
    res.json({ ok: true });
  });

  // 有單據使用時改為停用，否則直接刪除
  r.delete('/:id', (req, res) => {
    const id = toInt(req.params.id);
    const row = db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id);
    if (!row) throw notFound();
    const used = db.prepare(`SELECT 1 FROM ${orderTable} WHERE ${fk} = ?`).get(id)
      || (table === 'suppliers' && db.prepare('SELECT 1 FROM products WHERE supplier_id = ?').get(id));
    if (used) {
      db.prepare(`UPDATE ${table} SET active = 0 WHERE id = ?`).run(id);
      audit(req, `停用${label}`, row.name);
      return res.json({ ok: true, deactivated: true });
    }
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    audit(req, `刪除${label}`, row.name);
    res.json({ ok: true });
  });

  return r;
}

export const suppliers = partyRouter('suppliers', '供應商', 'purchase_orders', 'supplier_id');
export const customers = partyRouter('customers', '客戶', 'sales_orders', 'customer_id');

/* ---------------- 圖片上傳 ---------------- */
const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ALLOWED[file.mimetype]}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => (ALLOWED[file.mimetype] ? cb(null, true) : cb(bad('只接受 JPG、PNG、WEBP 圖片'))),
});

export const uploadRouter = Router();
uploadRouter.post('/', upload.single('file'), (req, res) => {
  if (!req.file) throw bad('沒有收到檔案');
  res.json({ path: `/uploads/${req.file.filename}` });
});

// 舊系統搬來的圖片可能多個商品共用同一檔，還有人用就不刪
function removeImage(p) {
  if (!p || !p.startsWith('/uploads/')) return;
  if (db.prepare('SELECT 1 FROM products WHERE image_path = ? LIMIT 1').get(p)) return;
  const file = path.join(UPLOAD_DIR, p.slice('/uploads/'.length));
  if (!file.startsWith(UPLOAD_DIR)) return;
  fs.rm(file, { force: true }, () => {});
}

/* ---------------- 商品 ---------------- */
export const products = Router();

const PRODUCT_SELECT = `
  SELECT p.*, c.name AS category_name, s.name AS supplier_name
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN suppliers s ON s.id = p.supplier_id`;

// 商品列表的篩選條件；skip 用來在算「分類 / 品牌各有幾項」時略過自己那一項
function productWhere(query, skip = '') {
  const where = [];
  const params = [];
  const q = str(query.q);
  // 用空白分開的多個關鍵字：每個字都要出現在料號、品名或品牌其中之一（例如「AGV K1」）
  for (const term of (q || '').split(/\s+/).filter(Boolean).slice(0, 6)) {
    where.push('(p.internal_sku LIKE ? OR p.supplier_sku LIKE ? OR p.name LIKE ? OR p.brand LIKE ?)');
    params.push(`%${term}%`, `%${term}%`, `%${term}%`, `%${term}%`);
  }
  if (skip !== 'brand' && str(query.brand)) { where.push('UPPER(TRIM(p.brand)) = UPPER(?)'); params.push(str(query.brand)); } // 品牌不分大小寫（ACERBIS = Acerbis）
  if (skip !== 'category' && toInt(query.category_id)) { where.push('p.category_id = ?'); params.push(toInt(query.category_id)); }
  if (toInt(query.supplier_id)) { where.push('p.supplier_id = ?'); params.push(toInt(query.supplier_id)); }
  // zero: all = 全部倉庫都 0（紅）, partial = 部分倉庫 0（黃）, any = 紅或黃
  if (query.zero === 'all') where.push(`${ZERO_COUNT_SQL} = ${WAREHOUSE_COUNT_SQL}`);
  if (query.zero === 'partial') where.push(`${ZERO_COUNT_SQL} BETWEEN 1 AND ${WAREHOUSE_COUNT_SQL} - 1`);
  if (query.zero === 'any') where.push(`${ZERO_COUNT_SQL} > 0`);
  if (query.in_stock === '1') where.push('p.stock > 0'); // 勾選「不顯示沒貨的商品」：各倉合計 0 的不列出
  if (query.active === '1') where.push('p.active = 1');
  if (query.active === '0') where.push('p.active = 0');
  return { where, params };
}

products.get('/', (req, res) => {
  const { where, params } = productWhere(req.query);
  const result = pagedQuery({
    selectSql: PRODUCT_SELECT,
    countSql: 'SELECT COUNT(*) AS c FROM products p',
    where, params, orderBy: 'p.active DESC, p.internal_sku', query: req.query,
  });
  attachStocks(result.rows);
  res.json(result);
});

// 品牌清單：大小寫不同的寫法（ACERBIS / Acerbis）合併成一個，顯示最常用的寫法，數量加總
products.get('/brands', (_req, res) => {
  const rows = db.prepare(`SELECT TRIM(brand) AS name, COUNT(*) AS c FROM products
    WHERE brand IS NOT NULL AND TRIM(brand) != '' AND active = 1 GROUP BY TRIM(brand) ORDER BY c DESC`).all();
  const merged = new Map();
  for (const r of rows) {
    const k = r.name.toUpperCase();
    const m = merged.get(k);
    if (m) m.c += r.c; else merged.set(k, { name: r.name, c: r.c });
  }
  res.json([...merged.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })));
});

// 掃條碼：條碼內容＝內部料號（我們印的標籤），找不到再比對廠商料號（原廠包裝上的條碼）；大小寫、前後空白不計
// 新標籤的條碼＝「內部料號.編號」（例 8602-AUT-ACLC-788-BK.00003）；舊標籤沒有編號＝00000
products.get('/lookup', (req, res) => {
  const code = str(req.query.code);
  if (!code) return res.json([]);
  const bySku = (c) => db.prepare(`${PRODUCT_SELECT} WHERE UPPER(TRIM(p.internal_sku)) = UPPER(?) ORDER BY p.active DESC LIMIT 5`).all(c);
  let serial = 0;
  let rows = bySku(code);
  const m = !rows.length && code.match(/^(.+)\.(\d{5})$/);
  if (m) {
    rows = bySku(m[1]);
    if (rows.length) serial = Number(m[2]);
  }
  if (!rows.length) rows = db.prepare(`${PRODUCT_SELECT} WHERE UPPER(TRIM(p.supplier_sku)) = UPPER(?) ORDER BY p.active DESC, p.internal_sku LIMIT 20`).all(code);
  attachStocks(rows);
  // 只有一項時附上編號庫存，前端用來提醒「還有更舊的」
  rows.forEach((r) => { r.serial = serial; if (rows.length === 1) r.units = unitStock(r.id); });
  res.json(rows);
});

// 商品各倉的編號庫存（商品頁、印條碼用）
products.get('/:id/units', (req, res) => {
  const id = toInt(req.params.id);
  const units = unitStock(id);
  const all = db.prepare('SELECT serial, warehouse_id, in_date, in_ref, out_ref FROM product_units WHERE product_id = ? ORDER BY serial').all(id);
  res.json({ byWarehouse: units, total: all.length, maxSerial: all.length ? all[all.length - 1].serial : 0 });
});

// 篩選面板用：在目前條件（關鍵字、有貨、狀態、另一個篩選）下，每個分類 / 品牌各有幾項商品
products.get('/facets', (req, res) => {
  const sqlWhere = (w) => (w.length ? `WHERE ${w.join(' AND ')}` : '');
  const c = productWhere(req.query, 'category');
  const categories = db.prepare(`SELECT p.category_id AS id, c.name, COUNT(*) AS c FROM products p
    JOIN categories c ON c.id = p.category_id ${sqlWhere(c.where)} GROUP BY p.category_id ORDER BY c DESC`).all(...c.params);
  const b = productWhere(req.query, 'brand');
  b.where.push("p.brand IS NOT NULL AND TRIM(p.brand) != ''");
  const rows = db.prepare(`SELECT TRIM(p.brand) AS name, COUNT(*) AS c FROM products p
    ${sqlWhere(b.where)} GROUP BY TRIM(p.brand) ORDER BY c DESC`).all(...b.params);
  const merged = new Map(); // 大小寫不同的品牌合併，顯示最常用的寫法
  for (const r of rows) {
    const k = r.name.toUpperCase();
    const m = merged.get(k);
    if (m) m.c += r.c; else merged.set(k, { name: r.name, c: r.c });
  }
  res.json({ categories, brands: [...merged.values()].sort((x, y) => y.c - x.c) });
});

// 商品欄位的編輯紀錄（商品詳細頁滑鼠移到欄位上顯示）
products.get('/:id/changes', (req, res) => {
  res.json(productChanges(toInt(req.params.id), req.user.role === 'admin'));
});

// 商品的進貨 / 銷貨 / 調撥紀錄（含草稿與作廢，方便追查）
// 停用 / 啟用：單筆 PUT /products/:id/active，批次 POST /products/batch-active { ids, active }
function setActive(req, ids, active) {
  const list = [...new Set(ids.map((x) => toInt(x)).filter(Boolean))];
  if (!list.length) throw bad('請選擇商品');
  if (list.length > 5000) throw bad('一次最多 5000 項');
  const rows = db.prepare(`SELECT id, internal_sku, active FROM products WHERE id IN (${list.map(() => '?').join(',')})`).all(...list);
  if (!rows.length) throw notFound('找不到商品');
  db.prepare(`UPDATE products SET active = ?, updated_at = datetime('now','localtime') WHERE id IN (${rows.map(() => '?').join(',')})`)
    .run(active ? 1 : 0, ...rows.map((r) => r.id));
  const src = rows.length > 1 ? '批次啟用／停用' : null;
  for (const r of rows) recordChanges(req, r.id, diffProduct(r, { active: active ? 1 : 0 }), src);
  const skus = rows.slice(0, 20).map((r) => r.internal_sku).join('、') + (rows.length > 20 ? ` 等 ${rows.length} 項` : '');
  audit(req, active ? '啟用商品' : '停用商品', skus);
  return rows.length;
}
products.post('/batch-active', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  res.json({ ok: true, count: setActive(req, ids, !!req.body.active) });
});
products.put('/:id/active', (req, res) => {
  res.json({ ok: true, count: setActive(req, [req.params.id], !!req.body.active) });
});

products.get('/:id/history', (req, res) => {
  const id = toInt(req.params.id);
  const kind = req.query.kind;
  let selectSql;
  let countSql;
  if (kind === 'transfer') {
    selectSql = `SELECT o.id AS order_id, o.order_no, o.order_date, o.status, i.qty,
        wf.name AS from_name, wt.name AS to_name
      FROM transfer_items i JOIN transfer_orders o ON o.id = i.order_id
      JOIN warehouses wf ON wf.id = o.from_warehouse_id JOIN warehouses wt ON wt.id = o.to_warehouse_id`;
    countSql = 'SELECT COUNT(*) AS c FROM transfer_items i JOIN transfer_orders o ON o.id = i.order_id';
  } else {
    const c = kind === 'sale'
      ? { orders: 'sales_orders', items: 'sales_items', party: 'customers', fk: 'customer_id' }
      : { orders: 'purchase_orders', items: 'purchase_items', party: 'suppliers', fk: 'supplier_id' };
    selectSql = `SELECT o.id AS order_id, o.order_no, o.order_date, o.status, i.qty, i.price, i.qty * i.price AS amount,
        pt.name AS party_name, w.name AS warehouse_name
      FROM ${c.items} i JOIN ${c.orders} o ON o.id = i.order_id
      JOIN ${c.party} pt ON pt.id = o.${c.fk} LEFT JOIN warehouses w ON w.id = o.warehouse_id`;
    countSql = `SELECT COUNT(*) AS c FROM ${c.items} i JOIN ${c.orders} o ON o.id = i.order_id`;
  }
  const result = pagedQuery({
    selectSql, countSql, where: ['i.product_id = ?'], params: [id],
    orderBy: 'o.order_date DESC, o.id DESC', query: req.query,
  });
  // 進貨價就是成本：一般使用者不回傳
  if (kind !== 'sale' && kind !== 'transfer' && req.user.role !== 'admin') {
    for (const r of result.rows) { delete r.price; delete r.amount; }
  }
  res.json(result);
});

products.get('/:id', (req, res) => {
  const row = db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(toInt(req.params.id));
  if (!row) throw notFound('找不到商品');
  res.json(attachStocks([row])[0]);
});

function productValues(body) {
  const v = {
    internal_sku: str(body.internal_sku),
    supplier_sku: str(body.supplier_sku),
    supplier_id: toInt(body.supplier_id),
    name: str(body.name),
    category_id: toInt(body.category_id),
    unit: str(body.unit),
    brand: str(body.brand),
    cost_price: toNum(body.cost_price),
    std_cost: toNum(body.std_cost),
    last_cost: toNum(body.last_cost),
    avg_cost: toNum(body.avg_cost),
    sale_price: toNum(body.sale_price),
    list_price: toNum(body.list_price),
    wholesale_price: toNum(body.wholesale_price),
    image_path: str(body.image_path),
    note: str(body.note),
    active: body.active === undefined ? 1 : (body.active ? 1 : 0),
  };
  if (!v.internal_sku) throw bad('請輸入內部料號');
  if (!v.name) throw bad('請輸入商品名稱');
  for (const k of ['cost_price', 'std_cost', 'last_cost', 'avg_cost', 'sale_price', 'list_price', 'wholesale_price']) {
    if (v[k] < 0) throw bad('價格不能是負數');
  }
  return v;
}

products.post('/', (req, res) => {
  const v = productValues(req.body);
  if (db.prepare('SELECT 1 FROM products WHERE internal_sku = ?').get(v.internal_sku)) throw bad('內部料號已存在');
  const keys = Object.keys(v);
  const { lastInsertRowid } = db.prepare(
    `INSERT INTO products (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...Object.values(v));
  audit(req, '新增商品', `${v.internal_sku} ${v.name}`);
  res.json({ id: Number(lastInsertRowid) });
});

products.put('/:id', (req, res) => {
  const id = toInt(req.params.id);
  const old = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!old) throw notFound('找不到商品');
  const v = productValues(req.body);
  // 一般使用者看不到成本，修改商品時保留原本的成本
  if (req.user.role !== 'admin') for (const k of COST_KEYS) v[k] = old[k];
  if (db.prepare('SELECT 1 FROM products WHERE internal_sku = ? AND id != ?').get(v.internal_sku, id)) throw bad('內部料號已存在');
  const keys = Object.keys(v);
  db.prepare(`UPDATE products SET ${keys.map((k) => `${k} = ?`).join(',')}, updated_at = datetime('now','localtime') WHERE id = ?`)
    .run(...Object.values(v), id);
  if (old.image_path && old.image_path !== v.image_path) removeImage(old.image_path);
  // 逐欄記錄改了什麼，操作紀錄也寫出改動內容
  const changes = diffProduct(old, v);
  recordChanges(req, id, changes);
  audit(req, '修改商品', `${v.internal_sku} ${v.name}｜${describeChanges(changes)}`);
  res.json({ ok: true });
});

// 有異動或單據時改為停用，否則刪除
products.delete('/:id', (req, res) => {
  const id = toInt(req.params.id);
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!p) throw notFound('找不到商品');
  const used = db.prepare('SELECT 1 FROM stock_movements WHERE product_id = ?').get(id)
    || db.prepare('SELECT 1 FROM purchase_items WHERE product_id = ?').get(id)
    || db.prepare('SELECT 1 FROM sales_items WHERE product_id = ?').get(id)
    || db.prepare('SELECT 1 FROM transfer_items WHERE product_id = ?').get(id);
  if (used) {
    db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(id);
    audit(req, '停用商品', `${p.internal_sku} ${p.name}`);
    return res.json({ ok: true, deactivated: true });
  }
  db.prepare('DELETE FROM product_stocks WHERE product_id = ?').run(id);
  db.prepare('DELETE FROM products WHERE id = ?').run(id);
  removeImage(p.image_path);
  audit(req, '刪除商品', `${p.internal_sku} ${p.name}`);
  res.json({ ok: true });
});
