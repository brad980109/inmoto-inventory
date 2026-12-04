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

/* ---------- 條碼編號 ---------- */
const unitsInWh = db.prepare('SELECT serial FROM product_units WHERE product_id = ? AND warehouse_id = ? ORDER BY serial');
const countInWh = db.prepare('SELECT COUNT(*) AS c FROM product_units WHERE product_id = ? AND warehouse_id = ?');
const getUnit = db.prepare('SELECT * FROM product_units WHERE product_id = ? AND serial = ?');
const maxSerial = db.prepare('SELECT COALESCE(MAX(serial), 0) AS m FROM product_units WHERE product_id = ?');
const insUnit = db.prepare('INSERT INTO product_units (product_id, serial, warehouse_id, in_ref) VALUES (?, ?, ?, ?)');
const moveUnit = db.prepare(`UPDATE product_units SET warehouse_id = ?, out_ref = ?, updated_at = datetime('now','localtime')
  WHERE product_id = ? AND serial = ?`);
const addUnitMove = db.prepare('INSERT INTO unit_moves (ref_no, type, product_id, serial, from_wh, to_wh) VALUES (?, ?, ?, ?, ?, ?)');

export const fmtSerial = (n) => String(n).padStart(5, '0');

export function warehouseQty(productId, warehouseId) {
  return getQty.get(productId, warehouseId)?.qty ?? 0;
}

// 把 '[1,2]'、[1,"2"] 之類整理成不重複的正整數陣列（0 = 舊貨，不逐一記錄）
export function cleanSerials(v) {
  let arr = v;
  if (typeof v === 'string') { try { arr = JSON.parse(v); } catch { arr = []; } }
  if (!Array.isArray(arr)) return [];
  return [...new Set(arr.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
}

/**
 * 變更某倉庫存並寫入異動紀錄。必須在 tx() 內呼叫。
 * 各倉庫存都不允許變成負數。balance 記錄的是該倉異動後庫存。
 *
 * 條碼編號：
 * - 出庫（delta < 0）：先扣 serials 指定的編號，其餘先扣 00000（舊貨），再從最小編號扣
 * - 入庫（delta > 0）：newSerials = 產生新編號（進貨確認）；serials = 放回指定編號（調撥轉入、作廢、退回）；其餘算 00000
 * 回傳 { balance, serials: 這次動到的編號 }
 */
export function changeStock({ productId, warehouseId, delta, type, refNo = null, note = null, username = null, serials = [], newSerials = false }) {
  const p = getProduct.get(productId);
  if (!p) throw bad(`商品 #${productId} 不存在`);
  const w = getWarehouse.get(warehouseId);
  if (!w) throw bad('倉庫不存在');
  const current = warehouseQty(productId, warehouseId);
  const balance = current + delta;
  if (balance < 0) {
    throw bad(`${w.name}倉庫存不足：${p.internal_sku} ${p.name} 目前 ${current}，需要 ${-delta}`);
  }
  const want = cleanSerials(serials);
  const moved = [];

  if (delta < 0) {
    const need = -delta;
    if (want.length > need) throw bad(`${p.internal_sku}：掃了 ${want.length} 個編號，但數量只有 ${need}`);
    for (const n of want) {
      const u = getUnit.get(productId, n);
      if (!u || u.warehouse_id !== warehouseId) {
        throw bad(`${p.internal_sku} 編號 ${fmtSerial(n)} 不在${w.name}倉（可能已賣出或在其他倉）`);
      }
    }
    let rest = need - want.length;
    const pool0 = current - countInWh.get(productId, warehouseId).c; // 00000 舊貨數量
    rest -= Math.min(rest, Math.max(0, pool0));
    const auto = rest > 0 ? unitsInWh.all(productId, warehouseId).map((r) => r.serial).filter((n) => !want.includes(n)).slice(0, rest) : [];
    for (const n of [...want, ...auto]) {
      moveUnit.run(null, refNo, productId, n);
      addUnitMove.run(refNo, type, productId, n, warehouseId, null);
      moved.push(n);
    }
  } else if (delta > 0) {
    if (newSerials) {
      const start = maxSerial.get(productId).m + 1;
      for (let i = 0; i < delta; i++) {
        insUnit.run(productId, start + i, warehouseId, refNo);
        addUnitMove.run(refNo, type, productId, start + i, null, warehouseId);
        moved.push(start + i);
      }
    } else {
      if (want.length > delta) throw bad(`${p.internal_sku}：編號 ${want.length} 個，但數量只有 ${delta}`);
      for (const n of want) {
        const u = getUnit.get(productId, n);
        if (!u) throw bad(`${p.internal_sku} 沒有編號 ${fmtSerial(n)}`);
        if (u.warehouse_id !== null) throw bad(`${p.internal_sku} 編號 ${fmtSerial(n)} 目前還在庫存裡，不能再入庫`);
        moveUnit.run(warehouseId, null, productId, n);
        addUnitMove.run(refNo, type, productId, n, null, warehouseId);
        moved.push(n);
      }
    }
  }

  upsertQty.run(productId, warehouseId, balance);
  addTotal.run(delta, productId);
  addMovement.run(productId, warehouseId, type, delta, balance, refNo, note, username);
  return { balance, serials: moved };
}

// 某張單據（ref_no）原本動到這個商品的哪些編號（作廢時用來還原）；direction: 'out' = 當初出庫的、'in' = 當初入庫的
export function movedSerials(refNo, productId, direction) {
  const col = direction === 'out' ? 'from_wh' : 'to_wh';
  return db.prepare(`SELECT serial FROM unit_moves WHERE ref_no = ? AND product_id = ? AND type != 'void' AND ${col} IS NOT NULL ORDER BY id`)
    .all(refNo, productId).map((r) => r.serial);
}

// 篩出目前在某倉（warehouseId = null 表示已出庫）的編號
export function serialsAt(productId, serials, warehouseId) {
  return serials.filter((n) => {
    const u = getUnit.get(productId, n);
    return u && u.warehouse_id === warehouseId;
  });
}

// 商品各倉的編號庫存：{ [warehouse_id]: { old: 00000 數量, units: [{ serial, in_date, in_ref }] } }
export function unitStock(productId) {
  const stocks = db.prepare('SELECT warehouse_id, qty FROM product_stocks WHERE product_id = ?').all(productId);
  const units = db.prepare('SELECT serial, warehouse_id, in_date, in_ref FROM product_units WHERE product_id = ? AND warehouse_id IS NOT NULL ORDER BY serial').all(productId);
  const out = {};
  for (const s of stocks) out[s.warehouse_id] = { old: s.qty, units: [] };
  for (const u of units) {
    out[u.warehouse_id] ||= { old: 0, units: [] };
    out[u.warehouse_id].units.push({ serial: u.serial, in_date: u.in_date, in_ref: u.in_ref });
    out[u.warehouse_id].old -= 1;
  }
  for (const k of Object.keys(out)) out[k].old = Math.max(0, out[k].old);
  return out;
}
