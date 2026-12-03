import { Router } from 'express';
import { db, tx, attachStocks, activeWarehouses, ZERO_COUNT_SQL, WAREHOUSE_COUNT_SQL } from '../db.js';
import { audit } from '../audit.js';
import { changeStock, warehouseQty } from '../stock.js';
import { bad, notFound, str, toInt, pagedQuery, sendTable, today } from '../util.js';

export const TYPE_LABEL = { purchase: '進貨', sale: '銷貨', adjust: '盤點調整', transfer: '調撥', void: '作廢沖回' };

/* ---------------- 庫存異動 / 盤點 ---------------- */
export const inventory = Router();

function movementFilter(query) {
  const where = [];
  const params = [];
  const q = str(query.q);
  if (q) {
    where.push('(p.internal_sku LIKE ? OR p.supplier_sku LIKE ? OR p.name LIKE ? OR m.ref_no LIKE ?)');
    params.push(...Array(4).fill(`%${q}%`));
  }
  if (toInt(query.product_id)) { where.push('m.product_id = ?'); params.push(toInt(query.product_id)); }
  if (toInt(query.warehouse_id)) { where.push('m.warehouse_id = ?'); params.push(toInt(query.warehouse_id)); }
  if (str(query.type)) { where.push('m.type = ?'); params.push(query.type); }
  if (str(query.from)) { where.push('m.created_at >= ?'); params.push(query.from); }
  if (str(query.to)) { where.push("m.created_at < date(?, '+1 day')"); params.push(query.to); }
  return { where, params };
}

const MOVEMENT_FROM = `
  FROM stock_movements m JOIN products p ON p.id = m.product_id
  JOIN warehouses w ON w.id = m.warehouse_id`;
const MOVEMENT_SELECT = `SELECT m.*, p.internal_sku, p.supplier_sku, p.name, p.unit, w.name AS warehouse_name ${MOVEMENT_FROM}`;

inventory.get('/movements', async (req, res) => {
  const { where, params } = movementFilter(req.query);
  if (req.query.format === 'xlsx') {
    const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const rows = db.prepare(`${MOVEMENT_SELECT}${w} ORDER BY m.id DESC LIMIT 50000`).all(...params)
      .map((r) => ({ ...r, type: TYPE_LABEL[r.type] }));
    return sendTable(req, res, {
      title: `庫存異動明細_${today()}`,
      columns: [
        { key: 'created_at', label: '時間', width: 20 }, { key: 'warehouse_name', label: '倉庫', width: 10 },
        { key: 'internal_sku', label: '內部料號' }, { key: 'supplier_sku', label: '廠商料號' },
        { key: 'name', label: '品名', width: 28 }, { key: 'type', label: '類型' }, { key: 'qty', label: '異動數量' },
        { key: 'balance', label: '該倉異動後庫存' }, { key: 'ref_no', label: '單號', width: 20 },
        { key: 'note', label: '備註', width: 24 }, { key: 'username', label: '操作者' },
      ],
      rows,
    });
  }
  res.json(pagedQuery({
    selectSql: MOVEMENT_SELECT,
    countSql: `SELECT COUNT(*) AS c ${MOVEMENT_FROM}`,
    where, params, orderBy: 'm.id DESC', query: req.query,
  }));
});

// 盤點調整：輸入某倉的實際數量，自動產生差異
inventory.post('/adjust', (req, res) => {
  const productId = toInt(req.body.product_id);
  const warehouseId = toInt(req.body.warehouse_id);
  const actual = toInt(req.body.actual_qty);
  const reason = str(req.body.reason);
  if (actual === null || actual < 0) throw bad('實際數量必須是 0 以上的整數');
  if (!reason) throw bad('請填寫調整原因');
  const result = tx(() => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!p) throw notFound('找不到商品');
    const w = db.prepare('SELECT * FROM warehouses WHERE id = ? AND active = 1').get(warehouseId);
    if (!w) throw bad('請選擇倉庫');
    const before = warehouseQty(productId, warehouseId);
    const delta = actual - before;
    if (delta === 0) throw bad('實際數量與系統庫存相同，不需調整');
    changeStock({ productId, warehouseId, delta, type: 'adjust', note: reason, username: req.user.username });
    return { p, w, before, delta };
  });
  audit(req, '盤點調整', `${result.w.name}倉 ${result.p.internal_sku} ${result.p.name}：${result.before} → ${actual}（${reason}）`);
  res.json({ ok: true, delta: result.delta });
});

/* ---------------- 儀表板與報表 ---------------- */
export const reports = Router();

reports.get('/dashboard', (req, res) => {
  const t = today();
  const month = t.slice(0, 7);
  const sum = (table, cond, ...p) =>
    db.prepare(`SELECT COALESCE(SUM(total),0) AS s, COUNT(*) AS c FROM ${table} WHERE status = 'confirmed' AND ${cond}`).get(...p);
  const draft = (table) => db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE status = 'draft'`).get().c;
  const out = {
    draftCount: { purchase: draft('purchase_orders'), sale: draft('sales_orders'), transfer: draft('transfer_orders') },
  };
  // 銷售 / 進貨金額屬於分析資料，只給管理員
  if (req.user.role === 'admin') {
    Object.assign(out, {
      todaySales: sum('sales_orders', 'order_date = ?', t),
      monthSales: sum('sales_orders', "substr(order_date,1,7) = ?", month),
      monthPurchases: sum('purchase_orders', "substr(order_date,1,7) = ?", month),
    });
  }
  res.json(out);
});

function range(query) {
  const t = today();
  const from = str(query.from) || `${t.slice(0, 7)}-01`;
  const to = str(query.to) || t;
  return { from, to };
}

const money = (n) => Math.round(n * 100) / 100;

// 銷售 / 進貨統計：group = product | party；可指定倉庫
function tradeReport(kind) {
  const c = kind === 'sale'
    ? { orders: 'sales_orders', items: 'sales_items', party: 'customers', fk: 'customer_id', title: '銷售報表', partyLabel: '客戶' }
    : { orders: 'purchase_orders', items: 'purchase_items', party: 'suppliers', fk: 'supplier_id', title: '進貨報表', partyLabel: '供應商' };

  return async (req, res) => {
    const { from, to } = range(req.query);
    const byParty = req.query.group === 'party';
    const params = [from, to];
    let whCond = '';
    let whName = '全部倉庫';
    if (toInt(req.query.warehouse_id)) {
      whCond = ' AND o.warehouse_id = ?';
      params.push(toInt(req.query.warehouse_id));
      whName = db.prepare('SELECT name FROM warehouses WHERE id = ?').get(toInt(req.query.warehouse_id))?.name ?? '';
    }
    const base = `
      FROM ${c.items} i
      JOIN ${c.orders} o ON o.id = i.order_id
      JOIN products p ON p.id = i.product_id
      JOIN ${c.party} pt ON pt.id = o.${c.fk}
      WHERE o.status = 'confirmed' AND o.order_date BETWEEN ? AND ?${whCond}`;
    let columns;
    let rows;
    if (byParty) {
      rows = db.prepare(`
        SELECT pt.name AS party_name, COUNT(DISTINCT o.id) AS order_count, SUM(i.qty) AS qty, SUM(i.qty * i.price) AS amount
        ${base} GROUP BY pt.id ORDER BY amount DESC`).all(...params);
      columns = [
        { key: 'party_name', label: c.partyLabel, width: 24 }, { key: 'order_count', label: '單數' },
        { key: 'qty', label: '總數量' }, { key: 'amount', label: '金額' },
      ];
    } else {
      rows = db.prepare(`
        SELECT p.internal_sku, p.supplier_sku, p.name, p.unit, SUM(i.qty) AS qty,
          SUM(i.qty * i.price) AS amount, SUM(i.qty * i.price) / SUM(i.qty) AS avg_price
        ${base} GROUP BY p.id ORDER BY amount DESC`).all(...params);
      columns = [
        { key: 'internal_sku', label: '內部料號' }, { key: 'supplier_sku', label: '廠商料號' },
        { key: 'name', label: '品名', width: 28 }, { key: 'unit', label: '單位', width: 8 },
        { key: 'qty', label: '數量' }, { key: 'avg_price', label: '平均單價' }, { key: 'amount', label: '金額' },
      ];
    }
    rows.forEach((r) => { r.amount = money(r.amount); if (r.avg_price != null) r.avg_price = money(r.avg_price); });
    const summary = {
      期間: `${from} ~ ${to}`,
      倉庫: whName,
      總數量: rows.reduce((s, r) => s + r.qty, 0),
      總金額: money(rows.reduce((s, r) => s + r.amount, 0)),
    };
    await sendTable(req, res, { title: `${c.title}_${whName}_${from}_${to}`, columns, rows, summary });
  };
}

reports.get('/sales', tradeReport('sale'));
reports.get('/purchases', tradeReport('purchase'));

// 庫存報表：各倉一欄 + 合計
reports.get('/stock', async (req, res) => {
  const whs = activeWarehouses();
  const where = ['p.active = 1'];
  const params = [];
  const q = str(req.query.q);
  if (q) {
    where.push('(p.internal_sku LIKE ? OR p.supplier_sku LIKE ? OR p.name LIKE ? OR p.brand LIKE ?)');
    params.push(...Array(4).fill(`%${q}%`));
  }
  if (str(req.query.brand)) { where.push('UPPER(TRIM(p.brand)) = UPPER(?)'); params.push(str(req.query.brand)); } // 品牌不分大小寫（ACERBIS = Acerbis）
  if (toInt(req.query.category_id)) { where.push('p.category_id = ?'); params.push(toInt(req.query.category_id)); }
  if (req.query.zero === 'any') where.push(`${ZERO_COUNT_SQL} > 0`);
  if (req.query.zero === 'all') where.push(`${ZERO_COUNT_SQL} = ${WAREHOUSE_COUNT_SQL}`);
  const rows = db.prepare(`
    SELECT p.id, p.internal_sku, p.supplier_sku, p.name, p.brand, c.name AS category_name, s.name AS supplier_name,
      p.unit, p.stock, p.cost_price, p.stock * p.cost_price AS stock_value
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE ${where.join(' AND ')} ORDER BY p.internal_sku`).all(...params);
  attachStocks(rows);
  for (const r of rows) {
    r.stock_value = money(r.stock_value);
    for (const w of whs) r[`wh_${w.id}`] = r.stocks[w.id];
    const alertWhs = whs.filter((w) => w.alert);
    const zeros = alertWhs.filter((w) => r.stocks[w.id] === 0).length;
    r.level = zeros === 0 ? null : zeros === alertWhs.length ? 'all' : 'partial';
    delete r.stocks;
    delete r.id;
  }
  const summary = { 品項數: rows.length };
  for (const w of whs) summary[`${w.name}庫存數量`] = rows.reduce((s, r) => s + r[`wh_${w.id}`], 0);
  summary['全部缺貨品項（紅）'] = rows.filter((r) => r.level === 'all').length;
  summary['部分缺貨品項（黃）'] = rows.filter((r) => r.level === 'partial').length;
  summary.總庫存價值 = money(rows.reduce((s, r) => s + r.stock_value, 0));
  await sendTable(req, res, {
    title: `庫存報表_${today()}`,
    columns: [
      { key: 'internal_sku', label: '內部料號' }, { key: 'supplier_sku', label: '廠商料號' },
      { key: 'name', label: '品名', width: 28 }, { key: 'brand', label: '品牌' }, { key: 'category_name', label: '分類' },
      { key: 'supplier_name', label: '主要供應商', width: 20 }, { key: 'unit', label: '單位', width: 8 },
      ...whs.map((w) => ({ key: `wh_${w.id}`, label: w.name, width: 10 })),
      { key: 'stock', label: '合計' }, { key: 'cost_price', label: '標準進價' }, { key: 'stock_value', label: '庫存價值（標準進價）' },
    ],
    rows,
    summary,
  });
});
