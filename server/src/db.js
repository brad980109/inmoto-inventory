import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
export const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(ROOT, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

const NOW = `(datetime('now','localtime'))`;

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','user')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  contact TEXT, phone TEXT, address TEXT, tax_id TEXT, note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  contact TEXT, phone TEXT, address TEXT, tax_id TEXT, note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  internal_sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  supplier_sku TEXT,
  supplier_id INTEGER REFERENCES suppliers(id),
  name TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  unit TEXT,
  cost_price REAL NOT NULL DEFAULT 0,
  sale_price REAL NOT NULL DEFAULT 0,
  image_path TEXT,
  stock INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_products_supplier_sku ON products(supplier_sku);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  order_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','void')),
  total REAL NOT NULL DEFAULT 0,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  confirmed_at TEXT
);
CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sales_orders (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  order_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','void')),
  total REAL NOT NULL DEFAULT 0,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  confirmed_at TEXT
);
CREATE TABLE IF NOT EXISTS sales_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY,
  username TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

/* ---------- 多倉庫 ---------- */
CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- 各倉庫存；products.stock 為所有倉庫合計（快取）
CREATE TABLE IF NOT EXISTS product_stocks (
  product_id INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  PRIMARY KEY (product_id, warehouse_id)
);

CREATE TABLE IF NOT EXISTS transfer_orders (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  order_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','void')),
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  confirmed_at TEXT
);
CREATE TABLE IF NOT EXISTS transfer_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES transfer_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0)
);
`);

/* ---------- 預設倉庫與舊資料轉換 ---------- */
if (db.prepare('SELECT COUNT(*) AS c FROM warehouses').get().c === 0) {
  const ins = db.prepare('INSERT INTO warehouses (name, sort) VALUES (?, ?)');
  ins.run('中和', 1);
  ins.run('安坑', 2);
}
export const DEFAULT_WAREHOUSE_ID = db.prepare('SELECT id FROM warehouses ORDER BY sort, id LIMIT 1').get().id;

const columnsOf = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

for (const table of ['purchase_orders', 'sales_orders']) {
  if (!columnsOf(table).includes('warehouse_id')) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN warehouse_id INTEGER REFERENCES warehouses(id)`);
  }
  db.prepare(`UPDATE ${table} SET warehouse_id = ? WHERE warehouse_id IS NULL`).run(DEFAULT_WAREHOUSE_ID);
}

const MOVEMENTS_DDL = `
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  type TEXT NOT NULL CHECK (type IN ('purchase','sale','adjust','transfer','void')),
  qty INTEGER NOT NULL,
  balance INTEGER NOT NULL,
  ref_no TEXT,
  note TEXT,
  username TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
)`;
const movementsSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'stock_movements'").get()?.sql;
if (!movementsSql) {
  db.exec(MOVEMENTS_DDL);
} else if (!movementsSql.includes('warehouse_id')) {
  // 舊版（單倉）異動表：重建並把舊紀錄歸到預設倉庫
  db.exec('BEGIN');
  db.exec('DROP INDEX IF EXISTS idx_movements_product');
  db.exec('ALTER TABLE stock_movements RENAME TO stock_movements_old');
  db.exec(MOVEMENTS_DDL);
  db.prepare(`INSERT INTO stock_movements (id, product_id, warehouse_id, type, qty, balance, ref_no, note, username, created_at)
    SELECT id, product_id, ?, type, qty, balance, ref_no, note, username, created_at FROM stock_movements_old`).run(DEFAULT_WAREHOUSE_ID);
  db.exec('DROP TABLE stock_movements_old');
  db.exec('COMMIT');
}
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_movements_warehouse ON stock_movements(warehouse_id, created_at);
`);

/* ---------- 欄位擴充（舊系統資料搬移） ---------- */
function addColumns(table, defs) {
  const have = columnsOf(table);
  for (const [name, ddl] of Object.entries(defs)) {
    if (!have.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
  }
}
// products.cost_price = 標準進價、sale_price = 零售價
addColumns('products', {
  std_cost: 'REAL NOT NULL DEFAULT 0',        // 標準成本
  last_cost: 'REAL NOT NULL DEFAULT 0',       // 最近進價（進貨入庫時自動更新）
  avg_cost: 'REAL NOT NULL DEFAULT 0',        // 平均成本
  list_price: 'REAL NOT NULL DEFAULT 0',      // 定價（廠商建議售價）
  wholesale_price: 'REAL NOT NULL DEFAULT 0', // 批發價
  brand: 'TEXT',
  last_in_date: 'TEXT',   // 最近進貨日 YYYY-MM-DD（進貨入庫時自動更新）
  last_out_date: 'TEXT',  // 最近出貨日 YYYY-MM-DD（銷貨出貨時自動更新）
});
addColumns('suppliers', { code: 'TEXT' });
addColumns('users', { deleted_at: 'TEXT' }); // 刪除帳號＝標記刪除（保留單據、紀錄上的帳號名稱）

/* ---------- 條碼編號：每個實體商品一個編號（每個商品各自從 1 開始），編號 0 = 舊貨（不逐一記錄） ---------- */
// 某倉的 00000 數量 = 該倉庫存 − 該倉有編號的件數
db.exec(`
CREATE TABLE IF NOT EXISTS product_units (
  product_id INTEGER NOT NULL REFERENCES products(id),
  serial INTEGER NOT NULL,
  warehouse_id INTEGER REFERENCES warehouses(id),   -- NULL = 已出庫
  in_ref TEXT,                                      -- 產生這個編號的進貨單
  in_date TEXT NOT NULL DEFAULT (date('now','localtime')),
  out_ref TEXT,
  updated_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (product_id, serial)
);
CREATE INDEX IF NOT EXISTS idx_units_wh ON product_units(product_id, warehouse_id, serial);
CREATE TABLE IF NOT EXISTS unit_moves (
  id INTEGER PRIMARY KEY,
  ref_no TEXT,
  type TEXT NOT NULL,
  product_id INTEGER NOT NULL,
  serial INTEGER NOT NULL,
  from_wh INTEGER,
  to_wh INTEGER,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_unit_moves_ref ON unit_moves(ref_no, product_id);
`);
addColumns('customers', { code: 'TEXT' });
addColumns('warehouses', { alert: 'INTEGER NOT NULL DEFAULT 1' }); // 是否納入紅黃缺貨判斷
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand);
  CREATE INDEX IF NOT EXISTS idx_suppliers_code ON suppliers(code);
  CREATE INDEX IF NOT EXISTS idx_customers_code ON customers(code);
  CREATE INDEX IF NOT EXISTS idx_product_stocks_wh ON product_stocks(warehouse_id, qty);
`);

/* ---------- 單據明細：允許負數量（退貨）、來源明細、個別倉庫、備註 ---------- */
function rebuildItems(table, orderTable) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)?.sql || '';
  if (sql.includes('src_item_id')) return;
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  db.exec(`ALTER TABLE ${table} RENAME TO ${table}_old`);
  db.exec(`CREATE TABLE ${table} (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES ${orderTable}(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    qty INTEGER NOT NULL CHECK (qty != 0),          -- 負數 = 退貨
    price REAL NOT NULL DEFAULT 0,
    warehouse_id INTEGER REFERENCES warehouses(id), -- 舊系統單據各明細可能不同倉；NULL = 用單頭倉庫
    src_item_id INTEGER,                            -- 由訂單 / 採購單轉來時，對應的來源明細
    note TEXT
  )`);
  db.exec(`INSERT INTO ${table} (id, order_id, product_id, qty, price) SELECT id, order_id, product_id, qty, price FROM ${table}_old`);
  db.exec(`DROP TABLE ${table}_old`);
  db.exec('COMMIT');
  db.exec('PRAGMA foreign_keys = ON');
}
rebuildItems('purchase_items', 'purchase_orders');
rebuildItems('sales_items', 'sales_orders');
// 草稿上掃到的條碼編號（JSON 陣列）；要在 rebuildItems 之後加，新安裝時才不會被重建掉
addColumns('sales_items', { serials: 'TEXT' });
addColumns('purchase_items', { serials: 'TEXT' });
addColumns('transfer_items', { serials: 'TEXT' });

for (const t of ['purchase_orders', 'sales_orders']) {
  const fresh = !columnsOf(t).includes('payment_method');
  addColumns(t, {
    payment_method: 'TEXT',                    // cash / card / paid_transfer（當場結清）, credit / remit / check（產生帳款）
    tax_amount: 'REAL NOT NULL DEFAULT 0',
    paid_amount: 'REAL NOT NULL DEFAULT 0',    // 已收 / 已付
    legacy: 'INTEGER NOT NULL DEFAULT 0',      // 1 = 舊系統匯入（不影響庫存、不可作廢）
    src_order_id: 'INTEGER',                   // 由客戶訂單 / 採購單轉來
  });
  if (fresh) {
    db.prepare(`UPDATE ${t} SET payment_method = 'cash' WHERE payment_method IS NULL`).run();
    db.prepare(`UPDATE ${t} SET paid_amount = total WHERE status = 'confirmed'`).run();
  }
}
addColumns('transfer_orders', { legacy: 'INTEGER NOT NULL DEFAULT 0' });

db.exec(`
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  order_date TEXT NOT NULL,
  valid_until TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','void')),
  total REAL NOT NULL DEFAULT 0,
  note TEXT,
  legacy INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS quote_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price REAL NOT NULL DEFAULT 0,
  done_qty INTEGER NOT NULL DEFAULT 0,
  src_item_id INTEGER,
  note TEXT
);

CREATE TABLE IF NOT EXISTS cust_orders (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  warehouse_id INTEGER REFERENCES warehouses(id),
  order_date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','void')),
  total REAL NOT NULL DEFAULT 0,
  note TEXT,
  src_order_id INTEGER,          -- 由報價單轉來
  legacy INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS cust_order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES cust_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price REAL NOT NULL DEFAULT 0,
  done_qty INTEGER NOT NULL DEFAULT 0,   -- 已出貨
  src_item_id INTEGER,
  note TEXT
);

CREATE TABLE IF NOT EXISTS supply_orders (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  warehouse_id INTEGER REFERENCES warehouses(id),
  order_date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','void')),
  total REAL NOT NULL DEFAULT 0,
  note TEXT,
  src_order_id INTEGER,
  legacy INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS supply_order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES supply_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price REAL NOT NULL DEFAULT 0,
  done_qty INTEGER NOT NULL DEFAULT 0,   -- 已到貨
  src_item_id INTEGER,
  note TEXT
);

-- 收款單 / 付款單，以及沖帳明細
CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY,
  receipt_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  receipt_date TEXT NOT NULL,
  method TEXT,
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','void')),
  auto INTEGER NOT NULL DEFAULT 0,     -- 1 = 銷貨單當場收款自動產生
  legacy INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS receipt_allocations (
  id INTEGER PRIMARY KEY,
  receipt_id INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id),
  amount REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  receipt_no TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  receipt_date TEXT NOT NULL,
  method TEXT,
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','void')),
  auto INTEGER NOT NULL DEFAULT 0,
  legacy INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS payment_allocations (
  id INTEGER PRIMARY KEY,
  receipt_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  amount REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_orders_date ON sales_orders(order_date);
CREATE INDEX IF NOT EXISTS idx_sales_orders_customer ON sales_orders(customer_id, status);
CREATE INDEX IF NOT EXISTS idx_sales_items_order ON sales_items(order_id);
CREATE INDEX IF NOT EXISTS idx_sales_items_product ON sales_items(product_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_date ON purchase_orders(order_date);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier ON purchase_orders(supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_purchase_items_order ON purchase_items(order_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_product ON purchase_items(product_id);
CREATE INDEX IF NOT EXISTS idx_transfer_items_order ON transfer_items(order_id);
CREATE INDEX IF NOT EXISTS idx_transfer_items_product ON transfer_items(product_id);
CREATE INDEX IF NOT EXISTS idx_quote_items_order ON quote_items(order_id);
CREATE INDEX IF NOT EXISTS idx_cust_order_items_order ON cust_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_supply_order_items_order ON supply_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_receipt_alloc_order ON receipt_allocations(order_id);
CREATE INDEX IF NOT EXISTS idx_receipt_alloc_receipt ON receipt_allocations(receipt_id);
CREATE INDEX IF NOT EXISTS idx_payment_alloc_order ON payment_allocations(order_id);
CREATE INDEX IF NOT EXISTS idx_payment_alloc_receipt ON payment_allocations(receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipts_customer ON receipts(customer_id, receipt_date);
CREATE INDEX IF NOT EXISTS idx_payments_supplier ON payments(supplier_id, receipt_date);
`);

// 既有庫存（單倉時期）歸到預設倉庫
db.prepare(`INSERT INTO product_stocks (product_id, warehouse_id, qty)
  SELECT p.id, ?, p.stock FROM products p
  WHERE p.stock > 0 AND NOT EXISTS (SELECT 1 FROM product_stocks ps WHERE ps.product_id = p.id)`).run(DEFAULT_WAREHOUSE_ID);

export function activeWarehouses() {
  return db.prepare('SELECT id, name, alert FROM warehouses WHERE active = 1 ORDER BY sort, id').all();
}

/** 把各倉庫存附加到列上：row.stocks = { [warehouseId]: qty } */
export function attachStocks(rows, idKey = 'id') {
  if (!rows.length) return rows;
  const ids = [...new Set(rows.map((r) => r[idKey]))];
  let list;
  if (ids.length > 900) {
    // 大量（例如庫存報表）時直接全部讀出，避免超過 SQL 參數上限
    list = db.prepare('SELECT product_id, warehouse_id, qty FROM product_stocks WHERE qty != 0').all();
  } else {
    list = db.prepare(`SELECT product_id, warehouse_id, qty FROM product_stocks WHERE product_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  }
  const map = new Map();
  for (const s of list) {
    if (!map.has(s.product_id)) map.set(s.product_id, {});
    map.get(s.product_id)[s.warehouse_id] = s.qty;
  }
  const whs = activeWarehouses();
  for (const r of rows) {
    const m = map.get(r[idKey]) || {};
    r.stocks = Object.fromEntries(whs.map((w) => [w.id, m[w.id] ?? 0]));
  }
  return rows;
}

/**
 * 缺貨等級（只看 alert = 1 的倉庫，例如中和、安坑）：
 * all = 這些倉庫都是 0（紅），partial = 部分是 0（黃），null = 都有貨
 * 給 SQL 用的運算式，p 為 products 別名
 */
export const ZERO_COUNT_SQL = `(SELECT COUNT(*) FROM warehouses w
  LEFT JOIN product_stocks ps ON ps.warehouse_id = w.id AND ps.product_id = p.id
  WHERE w.active = 1 AND w.alert = 1 AND COALESCE(ps.qty, 0) = 0)`;
export const WAREHOUSE_COUNT_SQL = '(SELECT COUNT(*) FROM warehouses WHERE active = 1 AND alert = 1)';

/** 在 IMMEDIATE 交易中執行，失敗自動 rollback */
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const DEFAULT_ADMIN_PASSWORD = 'admin1234';

const { c } = db.prepare('SELECT COUNT(*) AS c FROM users').get();
if (c === 0) {
  db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .run('admin', bcrypt.hashSync(DEFAULT_ADMIN_PASSWORD, 10), 'admin');
  console.log(`已建立預設管理員帳號 admin / ${DEFAULT_ADMIN_PASSWORD}，請登入後立即修改密碼`);
}
