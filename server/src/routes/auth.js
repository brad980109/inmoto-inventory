import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { authRequired, signToken } from '../auth.js';
import { audit } from '../audit.js';
import { bad, HttpError, str } from '../util.js';

const r = Router();

r.post('/login', (req, res) => {
  const username = str(req.body.username);
  const password = String(req.body.password ?? '');
  const user = username && db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    throw new HttpError(401, '帳號或密碼錯誤');
  }
  if (!user.active) throw new HttpError(401, '帳號已停用');
  req.user = user;
  audit(req, '登入');
  res.json({ token: signToken(user), user: { id: user.id, username: user.username, role: user.role } });
});

r.get('/me', authRequired, (req, res) => {
  const { id, username, role } = req.user;
  res.json({ id, username, role });
});

r.post('/change-password', authRequired, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(oldPassword ?? ''), row.password_hash)) throw bad('舊密碼錯誤');
  if (!newPassword || String(newPassword).length < 6) throw bad('新密碼至少 6 個字元');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(newPassword), 10), req.user.id);
  audit(req, '修改自己的密碼');
  res.json({ ok: true });
});

export default r;
