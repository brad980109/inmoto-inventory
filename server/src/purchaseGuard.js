import { db } from './db.js';

/**
 * 進貨單、採購單的單價就是進價（成本），一般使用者（user）不能看：
 * - 回應：拿掉單價、金額、合計、已付、未付、付款紀錄
 * - 存檔：user 送來的單價一律不採用，由伺服器補上
 *     修改既有單據 → 沿用原本同商品的單價
 *     由採購單轉來的明細 → 用採購單上的單價
 *     其他 → 用商品的最近進價（沒有就用成本價、標準成本）
 */
// note：舊系統匯入的進貨單備註大多寫了原幣金額、匯率、匯款帳號，等於成本資料，也一併隱藏
const ORDER_MONEY = ['total', 'paid_amount', 'balance', 'payments', 'note', 'tax_amount'];
const ITEM_MONEY = ['price', 'amount'];

function strip(obj, keys) {
  if (obj && typeof obj === 'object') for (const k of keys) delete obj[k];
}

function stripOrderMoney(body) {
  if (!body || typeof body !== 'object') return body;
  if (Array.isArray(body.rows)) body.rows.forEach((r) => strip(r, ORDER_MONEY));
  if (Array.isArray(body.items)) {
    strip(body, ORDER_MONEY);
    body.items.forEach((i) => strip(i, ITEM_MONEY));
  }
  return body;
}

const productCost = db.prepare('SELECT COALESCE(NULLIF(last_cost, 0), NULLIF(cost_price, 0), std_cost, 0) AS c FROM products WHERE id = ?');

function fillPrices(req, kind) {
  const items = Array.isArray(req.body?.items) ? req.body.items : null;
  if (!items) return;
  const itemsTable = kind === 'purchase' ? 'purchase_items' : 'supply_order_items';
  const old = new Map();
  const id = Number(req.path.slice(1));
  if (req.method === 'PUT' && id) {
    // user 看不到原本的備註，修改時一律保留原備註，避免被空白蓋掉
    const ordersTable = kind === 'purchase' ? 'purchase_orders' : 'supply_orders';
    req.body.note = db.prepare(`SELECT note FROM ${ordersTable} WHERE id = ?`).get(id)?.note ?? null;
    for (const r of db.prepare(`SELECT product_id, price FROM ${itemsTable} WHERE order_id = ? ORDER BY id`).all(id)) {
      if (!old.has(r.product_id)) old.set(r.product_id, r.price);
    }
  }
  const srcPrice = db.prepare('SELECT price FROM supply_order_items WHERE id = ? AND product_id = ?');
  for (const it of items) {
    const pid = Number(it.product_id);
    let price = old.get(pid);
    if (price === undefined && kind === 'purchase' && it.src_item_id) price = srcPrice.get(Number(it.src_item_id), pid)?.price;
    if (price === undefined) price = productCost.get(pid)?.c ?? 0;
    it.price = price;
  }
}

export function purchasePriceGuard(kind) {
  return (req, res, next) => {
    if (req.user?.role === 'admin') return next();
    const json = res.json.bind(res);
    res.json = (body) => json(stripOrderMoney(body));
    if ((req.method === 'POST' && req.path === '/') || (req.method === 'PUT' && /^\/\d+$/.test(req.path))) fillPrices(req, kind);
    next();
  };
}
