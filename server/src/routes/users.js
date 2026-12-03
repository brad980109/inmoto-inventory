import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { audit } from '../audit.js';
import { bad, notFound, str, toInt, pagedQuery } from '../util.js';

// 掛在 requireAdmin 之後
const r = Router();

r.get('/', (_req, res) => {
  res.json(db.prepare('SELECT id, username, role, active, created_at FROM users WHERE deleted_at IS NULL ORDER BY id').all());
});

r.post('/', (req, res) => {
  const username = str(req.body.username);
  const password = String(req.body.password ?? '');
  const role = req.body.role === 'admin' ? 'admin' : 'user';
  if (!username) throw bad('請輸入帳號');
  if (password.length < 6) throw bad('密碼至少 6 個字元');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw bad('帳號已存在');
  if (username.includes('#')) throw bad('帳號不能包含 # 符號');
  const { lastInsertRowid } = db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .run(username, bcrypt.hashSync(password, 10), role);
  audit(req, '新增帳號', `${username}（${role}）`);
  res.json({ id: Number(lastInsertRowid) });
});

function activeAdminCount(excludeId) {
  return db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id != ?").get(excludeId).c;
}

r.put('/:id', (req, res) => {
  const id = toInt(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw notFound('找不到帳號');
  const role = req.body.role === 'admin' ? 'admin' : 'user';
  const active = req.body.active ? 1 : 0;
  if (user.role === 'admin' && (role !== 'admin' || !active) && activeAdminCount(id) === 0) {
    throw bad('至少要保留一個啟用中的管理員');
  }
  db.prepare('UPDATE users SET role = ?, active = ? WHERE id = ?').run(role, active, id);
  audit(req, '修改帳號', `${user.username}：角色 ${role}，${active ? '啟用' : '停用'}`);
  res.json({ ok: true });
});

// 刪除帳號：不能再登入、從清單移除；過去的單據、操作紀錄、AI 對話紀錄都保留（記的是帳號名稱）
// 實際做法是標記刪除並把帳號改名，原本的名稱可以再給新的人使用
r.delete('/:id', (req, res) => {
  const id = toInt(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!user) throw notFound('找不到帳號');
  if (id === req.user.id) throw bad('不能刪除自己的帳號');
  if (user.role === 'admin' && user.active && activeAdminCount(id) === 0) throw bad('至少要保留一個啟用中的管理員');
  db.prepare("UPDATE users SET active = 0, deleted_at = datetime('now','localtime'), username = ? WHERE id = ?")
    .run(`${user.username}#已刪除${id}`, id);
  audit(req, '刪除帳號', `${user.username}（${user.role}）`);
  res.json({ ok: true });
});

r.post('/:id/reset-password', (req, res) => {
  const id = toInt(req.params.id);
  const user = db.prepare('SELECT username FROM users WHERE id = ?').get(id);
  if (!user) throw notFound('找不到帳號');
  const password = String(req.body.password ?? '');
  if (password.length < 6) throw bad('密碼至少 6 個字元');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), id);
  audit(req, '重設密碼', user.username);
  res.json({ ok: true });
});

export default r;

// 操作紀錄（同樣只給 admin）
export const auditRouter = Router();
auditRouter.get('/', (req, res) => {
  const where = [];
  const params = [];
  const q = str(req.query.q);
  if (q) {
    where.push('(username LIKE ? OR action LIKE ? OR detail LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (str(req.query.from)) { where.push('created_at >= ?'); params.push(req.query.from); }
  if (str(req.query.to)) { where.push('created_at < date(?, \'+1 day\')'); params.push(req.query.to); }
  res.json(pagedQuery({
    selectSql: 'SELECT * FROM audit_logs',
    countSql: 'SELECT COUNT(*) AS c FROM audit_logs',
    where, params, orderBy: 'id DESC', query: req.query,
  }));
});
