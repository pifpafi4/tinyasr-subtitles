/* Минимальная запись ZIP-архивов без внешних зависимостей (deflate/store, UTF-8 имена). */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, d.getFullYear());
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
  const day = (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { time, day };
}

const COMPRESSIBLE = new Set(['.js', '.mjs', '.json', '.html', '.htm', '.css', '.md', '.txt', '.svg', '.xml', '.map']);

function walk(dir, base = dir, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, base, out);
    else if (ent.isFile()) out.push({ abs, rel: path.relative(base, abs).split(path.sep).join('/') });
  }
  return out;
}

/**
 * Упаковывает содержимое каталога в ZIP (файлы лежат в корне архива).
 * @param {string} sourceDir
 * @param {string} zipPath
 * @returns {{files:number, bytes:number}}
 */
export function zipDirectory(sourceDir, zipPath) {
  const files = walk(sourceDir);
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  const fd = fs.openSync(zipPath, 'w');
  const central = [];
  let offset = 0;
  let totalUncompressed = 0;

  const write = buf => {
    fs.writeSync(fd, buf);
    offset += buf.length;
  };

  try {
    for (const file of files) {
      const data = fs.readFileSync(file.abs);
      const stat = fs.statSync(file.abs);
      const name = Buffer.from(file.rel, 'utf8');
      const ext = path.extname(file.rel).toLowerCase();
      let method = 0;
      let payload = data;
      if (COMPRESSIBLE.has(ext) || data.length < 64 * 1024) {
        const deflated = zlib.deflateRawSync(data, { level: 9 });
        // Мелкие уже сжатые файлы (png и т.п.) дешёво проверить: если не уменьшились — store.
        if (deflated.length < data.length) {
          method = 8;
          payload = deflated;
        }
      }
      const crc = crc32(data);
      const { time, day } = dosDateTime(stat.mtime);
      totalUncompressed += data.length;

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);        // version needed
      local.writeUInt16LE(0x0800, 6);    // UTF-8 names
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(day, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(payload.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);        // extra len

      const localOffset = offset;
      write(local);
      write(name);
      if (payload.length) write(payload);

      const cen = Buffer.alloc(46);
      cen.writeUInt32LE(0x02014b50, 0);
      cen.writeUInt16LE(20, 4);          // version made by
      cen.writeUInt16LE(20, 6);          // version needed
      cen.writeUInt16LE(0x0800, 8);
      cen.writeUInt16LE(method, 10);
      cen.writeUInt16LE(time, 12);
      cen.writeUInt16LE(day, 14);
      cen.writeUInt32LE(crc, 16);
      cen.writeUInt32LE(payload.length, 20);
      cen.writeUInt32LE(data.length, 24);
      cen.writeUInt16LE(name.length, 28);
      cen.writeUInt16LE(0, 30);          // extra
      cen.writeUInt16LE(0, 32);          // comment
      cen.writeUInt16LE(0, 34);          // disk start
      cen.writeUInt16LE(0, 36);          // internal attrs
      cen.writeUInt32LE(0, 38);          // external attrs
      cen.writeUInt32LE(localOffset, 42);
      central.push(cen, name);
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const part of central) {
      write(part);
      centralSize += part.length;
    }
    if (offset > 0xffffffff || centralSize > 0xffffffff || files.length > 0xffff) {
      throw new Error('Архив превышает 4 ГБ — используйте --no-zip и упакуйте папку вручную (zip64).');
    }
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralSize, 12);
    eocd.writeUInt32LE(centralOffset, 16);
    eocd.writeUInt16LE(0, 20);
    write(eocd);
  } finally {
    fs.closeSync(fd);
  }

  return { files: files.length, bytes: totalUncompressed };
}
