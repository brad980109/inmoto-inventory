// 伺服器啟動器：啟動進銷存系統，程式結束（例如「系統更新」完成後）就自動再開起來。
// 用法：npm run serve
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LOG_DIR = path.join(ROOT, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const logFile = path.join(LOG_DIR, 'server.log');

// log 超過 5MB 就換新檔
try { if (fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, path.join(LOG_DIR, 'server.old.log')); } catch {}
const out = fs.createWriteStream(logFile, { flags: 'a' });
const write = (s) => { process.stdout.write(s); out.write(s); };
const stamp = () => new Date().toLocaleString('zh-TW', { hour12: false });

let quickCrashes = 0;
function start() {
  const startedAt = Date.now();
  write(`\n[${stamp()}] 啟動進銷存系統\n`);
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'src', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, INV_SUPERVISED: '1', INV_PARENT_PID: String(process.pid) },
    windowsHide: true,
  });
  child.stdout.on('data', (d) => write(d.toString()));
  child.stderr.on('data', (d) => write(d.toString()));
  child.on('exit', (code) => {
    write(`[${stamp()}] 系統結束（代碼 ${code}），重新啟動…\n`);
    // 一直剛開就掛掉時，等久一點再試，避免狂轉
    quickCrashes = Date.now() - startedAt < 10000 ? quickCrashes + 1 : 0;
    setTimeout(start, quickCrashes > 3 ? 30000 : 1000);
  });
  const stop = () => { child.removeAllListeners('exit'); child.kill(); process.exit(0); };
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGTERM');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
start();
