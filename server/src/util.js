import ExcelJS from 'exceljs';
import { db } from './db.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const bad = (msg) => new HttpError(400, msg);
export const notFound = (msg = '找不到資料') => new HttpError(404, msg);

export function toInt(v, fallback = null) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function str(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

/** 分頁參數 */
export function paging(query) {
  const page = Math.max(1, toInt(query.page, 1));
  const pageSize = Math.min(500, Math.max(1, toInt(query.pageSize, 20)));
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

/** 依 where 條件做分頁查詢；selectSql 不含 WHERE/ORDER/LIMIT */
export function pagedQuery({ selectSql, countSql, where, params, orderBy, query }) {
  const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const { limit, offset, page, pageSize } = paging(query);
  const total = db.prepare(countSql + w).get(...params).c;
  const rows = db.prepare(`${selectSql}${w} ORDER BY ${orderBy} LIMIT ? OFFSET ?`).all(...params, limit, offset);
  return { rows, total, page, pageSize };
}

/** 回傳 JSON，或在 ?format=xlsx 時下載 Excel。columns: [{key,label,width?}] */
export async function sendTable(req, res, { title, columns, rows, summary }) {
  if (req.query.format !== 'xlsx') {
    return res.json({ columns, rows, summary });
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 31));
  ws.columns = columns.map((c) => ({ header: c.label, key: c.key, width: c.width || 16 }));
  ws.getRow(1).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  if (summary) {
    ws.addRow({});
    Object.entries(summary).forEach(([k, v]) => ws.addRow([k, v]));
  }
  const filename = encodeURIComponent(`${title}.xlsx`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
  await wb.xlsx.write(res);
  res.end();
}

/** 收付款方式：immediate = 單據確認時當場結清；否則產生應收 / 應付 */
export const PAYMENT_METHODS = {
  cash: { label: '現金', immediate: true },
  card: { label: '刷卡', immediate: true },
  paid_transfer: { label: '轉帳（已收付）', immediate: true },
  credit: { label: '月結', immediate: false },
  remit: { label: '匯款', immediate: false },
  check: { label: '票據', immediate: false },
};

export const round2 = (n) => Math.round(n * 100) / 100;

export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
