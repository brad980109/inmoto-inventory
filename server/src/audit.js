import { db } from './db.js';

const stmt = db.prepare('INSERT INTO audit_logs (username, action, detail) VALUES (?, ?, ?)');

export function audit(req, action, detail = '') {
  // 透過 AI 助手（使用者按確認後）執行的操作，在動作名稱後標註
  const via = req.headers?.['x-via'] === 'ai' ? '（AI 助手）' : '';
  stmt.run(req.user?.username ?? null, action + via, typeof detail === 'string' ? detail : JSON.stringify(detail));
}
