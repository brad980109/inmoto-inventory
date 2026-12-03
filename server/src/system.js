// 系統更新（只限管理員）：從 GitHub 拿新版 → 備份資料庫 → 安裝套件 → 重新 build → 重新啟動
import { Router } from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, db } from './db.js';
import { audit } from './audit.js';

export const system = Router();

// 由 scripts/run-server.mjs 啟動時才會自動重開；直接 npm start 的話更新後要手動重開
const SUPERVISED = process.env.INV_SUPERVISED === '1';
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const KEEP_BACKUPS = 10;

// git 在背景執行時不能跳出任何輸入提示
const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  NO_COLOR: '1',
  FORCE_COLOR: '0',
  GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new',
};

// npm 在 Windows 是 .cmd，要透過 shell；git 不經過 shell（避免 | 等符號被 cmd 吃掉）
function run(cmd, args, { log, timeout = 15 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: GIT_ENV, shell: process.platform === 'win32' && cmd === 'npm', windowsHide: true });
    let out = '';
    const onData = (d) => {
      const s = d.toString().replace(/\u001b\[[0-9;]*m/g, ''); // 去掉終端機顏色碼
      out += s;
      if (log) s.split(/\r?\n/).filter((l) => l.trim()).forEach((l) => log(l));
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    const timer = setTimeout(() => { p.kill(); reject(new Error(`${cmd} 執行逾時`)); }, timeout);
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(Object.assign(new Error(`${cmd} ${args.join(' ')} 失敗（代碼 ${code}）`), { output: out }));
    });
  });
}

const git = (...args) => run('git', args);
const isRepo = () => fs.existsSync(path.join(ROOT, '.git'));

const parseLog = (txt) => txt.split('\n').filter(Boolean).map((l) => {
  const [hash, date, ...msg] = l.split('|');
  return { hash, date, message: msg.join('|') };
});

async function currentBranch() {
  return git('rev-parse', '--abbrev-ref', 'HEAD');
}

// 目前版本
system.get('/version', async (_req, res, next) => {
  try {
    if (!isRepo()) return res.json({ git: false, supervised: SUPERVISED });
    const [cur] = parseLog(await git('log', '-1', '--format=%h|%cI|%s'));
    res.json({ git: true, supervised: SUPERVISED, branch: await currentBranch(), ...cur });
  } catch (e) { next(e); }
});

// 檢查 GitHub 上有沒有新版
system.get('/check', async (_req, res) => {
  if (!isRepo()) return res.status(400).json({ message: '這台不是用 git 安裝的，無法線上更新' });
  try {
    const branch = await currentBranch();
    await run('git', ['fetch', '--quiet', 'origin', branch], { timeout: 60 * 1000 });
    const commits = parseLog(await git('log', '--format=%h|%cI|%s', `HEAD..origin/${branch}`));
    res.json({ behind: commits.length, commits });
  } catch (e) {
    res.status(502).json({ message: `連不到 GitHub：${(e.output || e.message).trim().split('\n').pop()}` });
  }
});

// 更新進度（前端輪詢）
const state = { running: false, done: false, error: null, log: [], startedAt: null, restarting: false };
system.get('/update', (_req, res) => res.json({ ...state, supervised: SUPERVISED }));

function backupDb(log) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const file = path.join(BACKUP_DIR, `app-${ts}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  log(`資料庫已備份：data/backups/${path.basename(file)}`);
  // 只留最近幾份
  const old = fs.readdirSync(BACKUP_DIR).filter((f) => /^app-.*\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS);
  old.forEach((f) => fs.rmSync(path.join(BACKUP_DIR, f), { force: true }));
}

system.post('/update', async (req, res) => {
  if (!isRepo()) return res.status(400).json({ message: '這台不是用 git 安裝的，無法線上更新' });
  if (state.running) return res.status(409).json({ message: '正在更新中' });
  Object.assign(state, { running: true, done: false, error: null, log: [], startedAt: new Date().toISOString(), restarting: false });
  const log = (l) => { state.log.push(l); if (state.log.length > 400) state.log.shift(); };
  res.json({ ok: true });

  const user = req.user?.username;
  try {
    const branch = await currentBranch();
    const before = await git('rev-parse', 'HEAD');
    log('▶ 取得新版…');
    await run('git', ['fetch', 'origin', branch], { log, timeout: 2 * 60 * 1000 });
    const behind = Number(await git('rev-list', '--count', `HEAD..origin/${branch}`));
    if (!behind) {
      log('已經是最新版，不需要更新');
      Object.assign(state, { running: false, done: true });
      return;
    }
    log('▶ 備份資料庫…');
    backupDb(log);

    const lockBefore = fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8');
    log('▶ 套用新版程式…');
    await run('git', ['merge', '--ff-only', `origin/${branch}`], { log });
    const after = await git('rev-parse', 'HEAD');

    if (fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8') !== lockBefore) {
      log('▶ 安裝套件（npm install）…');
      await run('npm', ['install', '--no-audit', '--no-fund'], { log });
    } else {
      log('套件沒有變動，略過安裝');
    }
    log('▶ 建置畫面（npm run build）…');
    await run('npm', ['run', 'build'], { log });

    const summary = parseLog(await git('log', '--format=%h|%cI|%s', `${before}..${after}`)).map((c) => c.message).join('；');
    audit({ user: { username: user } }, '系統更新', `${before.slice(0, 7)} → ${after.slice(0, 7)}：${summary}`.slice(0, 1000));
    log(`✔ 更新完成（${before.slice(0, 7)} → ${after.slice(0, 7)}）`);

    if (SUPERVISED) {
      log('▶ 系統重新啟動中，約 5 秒後恢復…');
      Object.assign(state, { running: false, done: true, restarting: true });
      setTimeout(() => process.exit(0), 1500); // 啟動器會自動再開起來
    } else {
      log('⚠ 這台不是用啟動器開的，請手動關掉再重新執行 npm start');
      Object.assign(state, { running: false, done: true });
    }
  } catch (e) {
    log(`✘ ${e.message}`);
    audit({ user: { username: user } }, '系統更新失敗', e.message);
    Object.assign(state, { running: false, done: true, error: e.message });
  }
});
