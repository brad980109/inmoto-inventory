import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db, DATA_DIR } from './db.js';
import { HttpError } from './util.js';

// JWT 密鑰：優先用環境變數，否則產生一次並存在 data/ 下
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, 'jwt-secret.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(48).toString('hex'));
  return fs.readFileSync(file, 'utf8').trim();
}
const SECRET = loadSecret();

export function signToken(user) {
  return jwt.sign({ id: user.id }, SECRET, { expiresIn: '12h' });
}

export function authRequired(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(new HttpError(401, '請先登入'));
  try {
    const { id } = jwt.verify(token, SECRET);
    const user = db.prepare('SELECT id, username, role, active FROM users WHERE id = ?').get(id);
    if (!user || !user.active) return next(new HttpError(401, '帳號不存在或已停用'));
    req.user = user;
    next();
  } catch {
    next(new HttpError(401, '登入已過期，請重新登入'));
  }
}

export function requireAdmin(req, _res, next) {
  if (req.user?.role !== 'admin') return next(new HttpError(403, '需要管理員權限'));
  next();
}

// 商品成本欄位：一般使用者（user）的 API 回應一律拿掉
export const COST_KEYS = ['cost_price', 'std_cost', 'last_cost', 'avg_cost'];
function stripCost(v) {
  if (Array.isArray(v)) v.forEach(stripCost);
  else if (v && typeof v === 'object') {
    for (const k of COST_KEYS) delete v[k];
    for (const x of Object.values(v)) if (x && typeof x === 'object') stripCost(x);
  }
  return v;
}
export function hideCostForUser(req, res, next) {
  if (req.user?.role !== 'admin') {
    const json = res.json.bind(res);
    res.json = (body) => json(stripCost(body));
  }
  next();
}
