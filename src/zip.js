/* Thread Keeper: a small ZIP writer and reader, for backups that include images.
   Text is compressed (deflate); images and attachments are stored as they are, since they are
   already compressed. Archives up to 4 GB (no ZIP64). */
(function (root) {
  'use strict';

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function streamThrough(bytes, transform) {
    const stream = new Blob([bytes]).stream().pipeThrough(transform);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function dosDateTime(d) {
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
  }

  const LIMIT = 0xffffffff;

  /**
   * Build a ZIP file.
   * entries: [{ name, data: Blob | string | Uint8Array, compress?: boolean }]
   * onProgress(done, total) is called after each entry.
   */
  async function create(entries, onProgress) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const { time, date } = dosDateTime(new Date());

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      // `data` may be a function that loads it, so big archives are read one entry at a time.
      const data = typeof e.data === 'function' ? await e.data() : e.data;
      let raw;
      if (typeof data === 'string') raw = enc.encode(data);
      else if (data instanceof Uint8Array) raw = data;
      else raw = new Uint8Array(await data.arrayBuffer());
      const crc = crc32(raw);
      let method = 0;
      let body = raw;
      if (e.compress && raw.length > 64 && typeof CompressionStream !== 'undefined') {
        const packed = await streamThrough(raw, new CompressionStream('deflate-raw'));
        if (packed.length < raw.length) { body = packed; method = 8; }
      }
      const name = enc.encode(e.name);
      if (offset + 30 + name.length + body.length > LIMIT) {
        throw new Error('The backup would be larger than 4 GB. Export fewer threads, or delete some saved pages first.');
      }

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, method, true);
      local.setUint16(10, time, true);
      local.setUint16(12, date, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, body.length, true);
      local.setUint32(22, raw.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      // Keep the original Blob for stored files, so big images need not stay in memory.
      parts.push(local.buffer, name, method === 0 && data instanceof Blob ? data : new Blob([body]));

      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true);
      cd.setUint16(6, 20, true);
      cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, method, true);
      cd.setUint16(12, time, true);
      cd.setUint16(14, date, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, body.length, true);
      cd.setUint32(24, raw.length, true);
      cd.setUint16(28, name.length, true);
      cd.setUint32(42, offset, true);
      central.push(cd.buffer, name);

      offset += 30 + name.length + body.length;
      if (onProgress) onProgress(i + 1, entries.length);
    }

    const cdSize = central.reduce((n, p) => n + p.byteLength, 0);
    if (offset + cdSize + 22 > LIMIT) throw new Error('The backup would be larger than 4 GB.');
    if (entries.length > 0xffff) throw new Error('Too many files for one backup (over 65,535).');
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  }

  /** Read a ZIP file. Returns a Map of name → { size, blob(), text() }. */
  async function read(blob) {
    const tailSize = Math.min(blob.size, 22 + 0xffff);
    const tail = new DataView(await blob.slice(blob.size - tailSize).arrayBuffer());
    let eocd = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('Not a ZIP file');
    const count = tail.getUint16(eocd + 10, true);
    const cdSize = tail.getUint32(eocd + 12, true);
    const cdOffset = tail.getUint32(eocd + 16, true);
    const cd = new DataView(await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
    const dec = new TextDecoder();
    const out = new Map();
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cd.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged ZIP file');
      const method = cd.getUint16(p + 10, true);
      const compSize = cd.getUint32(p + 20, true);
      const size = cd.getUint32(p + 24, true);
      const nameLen = cd.getUint16(p + 28, true);
      const extraLen = cd.getUint16(p + 30, true);
      const commentLen = cd.getUint16(p + 32, true);
      const localOffset = cd.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nameLen));
      p += 46 + nameLen + extraLen + commentLen;

      const getBlob = async () => {
        const lh = new DataView(await blob.slice(localOffset, localOffset + 30).arrayBuffer());
        const start = localOffset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
        const data = blob.slice(start, start + compSize);
        if (method === 0) return data;
        if (method === 8) {
          const bytes = await streamThrough(new Uint8Array(await data.arrayBuffer()), new DecompressionStream('deflate-raw'));
          return new Blob([bytes]);
        }
        throw new Error('Unsupported compression in ' + name);
      };
      out.set(name, { size, blob: getBlob, text: async () => (await getBlob()).text() });
    }
    return out;
  }

  root.TKZip = { create, read, crc32 };
})(typeof self !== 'undefined' ? self : this);
