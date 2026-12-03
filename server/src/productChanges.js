/**
 * 商品欄位編輯紀錄：每次修改商品，逐欄記下「改了哪個欄位、改前、改後、誰、什麼時候、從哪裡改的」
 * - 商品詳細頁滑鼠移到欄位上可以看到該欄位的歷史
 * - 操作紀錄的「修改商品」會列出改了哪些欄位
 */
import { db } from './db.js';
import { COST_KEYS } from './auth.js';

db.exec(`
CREATE TABLE IF NOT EXISTS product_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  username TEXT,
  source TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_product_changes ON product_changes(product_id, field, id);
`);

export const FIELD_LABEL = {
  internal_sku: '內部料號', supplier_sku: '廠商料號', name: '品名', brand: '品牌', category_id: '分類', supplier_id: '主要供應商',
  unit: '單位', note: '備註', image_path: '圖片', active: '狀態',
  cost_price: '標準進價', std_cost: '標準成本', last_cost: '最近進價', avg_cost: '平均成本',
  sale_price: '零售價', list_price: '定價', wholesale_price: '批發價',
};
const MONEY = new Set([...COST_KEYS, 'sale_price', 'list_price', 'wholesale_price']);

const catName = db.prepare('SELECT name FROM categories WHERE id = ?');
const supName = db.prepare('SELECT name FROM suppliers WHERE id = ?');

// 存成人看得懂的文字（分類、供應商存名稱，不存 id）
function display(field, v) {
  if (v === null || v === undefined || v === '') return null;
  if (field === 'category_id') return catName.get(v)?.name ?? `#${v}`;
  if (field === 'supplier_id') return supName.get(v)?.name ?? `#${v}`;
  if (field === 'active') return v ? '啟用' : '停用';
  if (field === 'image_path') return '（有圖片）';
  if (MONEY.has(field)) return String(Math.round(Number(v) * 100) / 100);
  return String(v);
}

/** 比較修改前後，回傳有變的欄位 */
export function diffProduct(old, next) {
  const out = [];
  for (const field of Object.keys(FIELD_LABEL)) {
    if (!(field in next)) continue;
    const a = old[field];
    const b = next[field];
    const same = MONEY.has(field) ? Math.abs(Number(a || 0) - Number(b || 0)) < 0.005 : (a ?? '') === (b ?? '') || String(a ?? '') === String(b ?? '');
    if (same) continue;
    const ov = display(field, a);
    const nv = field === 'image_path' ? (b ? (a ? '（換了新圖片）' : '（有圖片）') : null) : display(field, b);
    out.push({ field, old: ov, new: nv });
  }
  return out;
}

const insert = db.prepare('INSERT INTO product_changes (product_id, field, old_value, new_value, username, source) VALUES (?, ?, ?, ?, ?, ?)');
export function recordChanges(req, productId, changes, source = null) {
  for (const c of changes) insert.run(productId, c.field, c.old, c.new, req?.user?.username ?? null, source);
}

/** 給操作紀錄用的文字：品名：A → B；零售價：100 → 120 */
export function describeChanges(changes) {
  if (!changes.length) return '（沒有欄位變更）';
  return changes.map((c) => `${FIELD_LABEL[c.field]}：${c.old ?? '（空白）'} → ${c.new ?? '（空白）'}`).join('；');
}

/** 某商品的編輯紀錄（一般使用者看不到成本欄位的紀錄） */
export function productChanges(productId, isAdmin) {
  const rows = db.prepare('SELECT field, old_value, new_value, username, source, created_at FROM product_changes WHERE product_id = ? ORDER BY id DESC LIMIT 500').all(productId);
  return isAdmin ? rows : rows.filter((r) => !COST_KEYS.includes(r.field));
}
