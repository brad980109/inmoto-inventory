// 讀取 pg_dump custom 格式（唯讀）：列出 TOC、讀取資料表 COPY 內容
import fs from 'node:fs';
import zlib from 'node:zlib';

export function openDump(file) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  let pos = 0;
  const readBytes = (n) => {
    const b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, pos);
    pos += n;
    return b;
  };
  const byte = () => readBytes(1)[0];
  if (readBytes(5).toString() !== 'PGDMP') throw new Error('not a custom dump');
  const vmaj = byte(), vmin = byte(), vrev = byte();
  const ver = vmaj * 10000 + vmin * 100 + vrev;
  const intSize = byte(), offSize = byte(), format = byte();
  const readInt = () => {
    const sign = byte();
    const b = readBytes(intSize);
    let v = 0;
    for (let i = intSize - 1; i >= 0; i--) v = v * 256 + b[i];
    return sign ? -v : v;
  };
  const readStr = () => {
    const len = readInt();
    if (len < 0) return null;
    return readBytes(len).toString('utf8');
  };
  const readOffset = () => {
    const flag = byte();
    const b = readBytes(offSize);
    let v = 0;
    for (let i = offSize - 1; i >= 0; i--) v = v * 256 + b[i];
    return { flag, off: v };
  };
  const V = (a, b) => ver >= a * 10000 + b * 100;

  const compression = readInt();
  if (V(1, 4)) for (let i = 0; i < 7; i++) readInt();
  const dbname = readStr();
  let remoteVersion = null, dumpVersion = null;
  if (V(1, 10)) { remoteVersion = readStr(); dumpVersion = readStr(); }
  const tocCount = readInt();
  const toc = [];
  for (let i = 0; i < tocCount; i++) {
    const e = {};
    e.dumpId = readInt();
    e.hadDumper = readInt();
    if (V(1, 8)) e.tableoid = readStr();
    e.oid = readStr();
    e.tag = readStr();
    e.desc = readStr();
    if (V(1, 11)) e.section = readInt();
    e.defn = readStr();
    e.dropStmt = readStr();
    if (V(1, 3)) e.copyStmt = readStr();
    if (V(1, 6)) e.namespace = readStr();
    if (V(1, 10)) e.tablespace = readStr();
    e.owner = readStr();
    if (V(1, 9)) e.withOids = readStr();
    e.deps = [];
    for (;;) { const d = readStr(); if (d === null) break; e.deps.push(d); }
    e.offset = readOffset();
    toc.push(e);
  }
  const dataStart = pos;

  function readBlockAt(offset) {
    pos = offset;
    const type = byte();
    const id = readInt();
    const chunks = [];
    for (;;) {
      const len = readInt();
      if (len === 0) break;
      chunks.push(readBytes(len));
    }
    const raw = Buffer.concat(chunks);
    const data = compression ? zlib.inflateSync(raw) : raw;
    return { type, id, data };
  }

  // 若 offset 沒寫入，就從資料區開頭依序掃描
  let index = null;
  function blockIndex() {
    if (index) return index;
    index = new Map();
    pos = dataStart;
    while (pos < size) {
      const start = pos;
      const type = byte();
      const id = readInt();
      for (;;) { const len = readInt(); if (len === 0) break; pos += len; }
      index.set(id, start);
      if (type !== 1 && type !== 3) break;
    }
    return index;
  }

  function tableData(tag) {
    const e = toc.find((t) => t.desc === 'TABLE DATA' && t.tag === tag);
    if (!e) return null;
    const off = e.offset.flag === 2 ? e.offset.off : blockIndex().get(e.dumpId);
    if (off === undefined) return null;
    return { copyStmt: e.copyStmt, text: readBlockAt(off).data };
  }

  return { ver: `${vmaj}.${vmin}.${vrev}`, intSize, offSize, format, compression, dbname, remoteVersion, dumpVersion, toc, tableData };
}

const unesc = (s) => s.replace(/\\(.)/g, (_, c) => ({ t: '\t', n: '\n', r: '\r', b: '\b', f: '\f', v: '\v', '\\': '\\' }[c] ?? c));

/** 解析 COPY 文字格式 → { columns, rows } */
export function parseCopy({ copyStmt, text }, decode = (b) => b.toString('utf8')) {
  const m = copyStmt.match(/\(([^)]*)\)/);
  const columns = m ? m[1].split(',').map((s) => s.trim().replace(/"/g, '')) : [];
  const str = decode(text);
  const rows = [];
  for (const line of str.split('\n')) {
    if (!line || line === '\\.') continue;
    rows.push(line.split('\t').map((v) => (v === '\\N' ? null : unesc(v))));
  }
  return { columns, rows };
}
