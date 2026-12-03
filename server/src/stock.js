import { db } from './db.js';
import { bad } from './util.js';

const getProduct = db.prepare('SELECT id, internal_sku, name FROM products WHERE id = ?');
const getWarehouse = db.prepare('SELECT id, name FROM warehouses WHERE id = ?');
const getQty = db.prepare('SELECT qty FROM product_stocks WHERE product_id = ? AND warehouse_id = ?');
const upsertQty = db.prepare(`
  INSERT INTO product_stocks (product_id, warehouse_id, qty) VALUES (?, ?, ?)
  ON CONFLICT (product_id, warehouse_id) DO UPDATE SET qty = excluded.qty`);
const addTotal = db.prepare("UPDATE products SET stock = stock + ?, updated_at = datetime('now','localtime') WHERE id = ?");
const addMovement = db.prepare(`
  INSERT INTO stock_movements (product_id, warehouse_id, type, qty, balance, ref_no, note, username)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

export function warehouseQty(productId, warehouseId) {
  return getQty.get(productId, warehouseId)?.qty ?? 0;
}

/**
 * 變更某倉庫存並寫入異動紀錄。必須在 tx() 內呼叫。
 * 各倉庫存都不允許變成負數。balance 記錄的是該倉異動後庫存。
 */
export function changeStock({ productId, warehouseId, delta, type, refNo = null, note = null, username = null }) {
  const p = getProduct.get(productId);
  if (!p) throw bad(`商品 #${productId} 不存在`);
  const w = getWarehouse.get(warehouseId);
  if (!w) throw bad('倉庫不存在');
  const current = warehouseQty(productId, warehouseId);
  const balance = current + delta;
  if (balance < 0) {
    throw bad(`${w.name}倉庫存不足：${p.internal_sku} ${p.name} 目前 ${current}，需要 ${-delta}`);
  }
  upsertQty.run(productId, warehouseId, balance);
  addTotal.run(delta, productId);
  addMovement.run(productId, warehouseId, type, delta, balance, refNo, note, username);
  return balance;
}
