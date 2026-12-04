import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { ROOT, UPLOAD_DIR } from './db.js';
import { authRequired, requireAdmin, hideCostForUser } from './auth.js';
import { HttpError } from './util.js';
import authRoutes from './routes/auth.js';
import usersRoutes, { auditRouter } from './routes/users.js';
import { categories, suppliers, customers, products, uploadRouter, warehouses } from './routes/master.js';
import { transfers } from './routes/transfers.js';
import { purchases, sales } from './routes/orders.js';
import { inventory, reports } from './routes/reports.js';
import { quotes, custOrders, supplyOrders } from './routes/docs.js';
import { receivables, payables, receipts, payments } from './routes/finance.js';
import { ai } from './ai.js';
import { purchasePriceGuard } from './purchaseGuard.js';
import { system } from './system.js';

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

const api = express.Router();
api.use('/auth', authRoutes);
api.use(authRequired);
api.use(hideCostForUser);
api.use('/warehouses', warehouses);
api.use('/categories', categories);
api.use('/suppliers', suppliers);
api.use('/customers', customers);
api.use('/products', products);
api.use('/upload', uploadRouter);
// 進貨單、採購單的單價＝進價：一般使用者看不到，存檔時由伺服器補單價
api.use('/purchases', purchasePriceGuard('purchase'), purchases);
api.use('/sales', sales);
api.use('/transfers', transfers);
api.use('/quotes', quotes);
api.use('/cust-orders', custOrders);
api.use('/supply-orders', purchasePriceGuard('supplyOrder'), supplyOrders);
api.use('/receivables', requireAdmin, receivables);
api.use('/payables', requireAdmin, payables);
api.use('/receipts', requireAdmin, receipts);
api.use('/payments', requireAdmin, payments);
api.use('/inventory', inventory);
// 報表（分析）只有管理員可看；首頁的 dashboard 例外
api.use('/reports', (req, res, next) => (req.path === '/dashboard' ? next() : requireAdmin(req, res, next)), reports);
api.use('/users', requireAdmin, usersRoutes);
api.use('/audit', requireAdmin, auditRouter);
api.use('/ai', requireAdmin, ai); // AI 助手目前只開放管理員
api.use('/system', requireAdmin, system);
api.use((_req, _res, next) => next(new HttpError(404, '找不到 API')));
app.use('/api', api);

// 正式模式：提供前端 build 結果
const DIST = path.join(ROOT, 'web', 'dist');
if (fs.existsSync(DIST)) {
  // index.html 不快取（更新後瀏覽器才拿得到新版）；assets 檔名含雜湊，可長期快取
  const noCacheHtml = (res, file) => { if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); };
  app.use(express.static(DIST, { setHeaders: noCacheHtml }));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    if (req.path.startsWith('/assets/')) return res.status(404).end(); // 舊版檔案已不存在，回 404 讓前端自動重新整理
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST, 'index.html'));
  });
}

// 啟動器被關掉（例如工作排程器按「結束」）時，系統也跟著結束，避免殘留佔住連接埠
if (process.env.INV_PARENT_PID) {
  const parent = Number(process.env.INV_PARENT_PID);
  setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 3000).unref();
}

// 錯誤處理
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? '圖片不能超過 5MB' : `上傳失敗：${err.message}`;
    return res.status(400).json({ message: msg });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ message: err.message });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ message: '資料格式錯誤' });
  console.error(err);
  res.status(500).json({ message: '伺服器發生錯誤' });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`進銷存系統已啟動：http://localhost:${PORT}`);
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const n of nets ?? []) {
      if (n.family === 'IPv4' && !n.internal) console.log(`  同事可連線：http://${n.address}:${PORT}`);
    }
  }
});
