// 画像をまとめて保存するための ZIP。JPEG はすでに圧縮されているので、そのまま詰める。
const TABLE = Uint32Array.from({ length:256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** @param {{name:string, blob:Blob, at?:number}[]} files */
export async function makeZip(files, onProgress = () => {}) {
  if (files.length > 65_000) throw new Error("一度に保存できる枚数を超えています。");
  const parts = [], central = [], encoder = new TextEncoder(), used = new Set();
  let offset = 0;
  for (const [i, { name, blob, at = Date.now() }] of files.entries()) {
    let unique = name;
    for (let n = 2; used.has(unique); n++) unique = name.replace(/(\.\w+)?$/, `-${n}$1`);
    used.add(unique);
    const bytes = new Uint8Array(await blob.arrayBuffer()), label = encoder.encode(unique), d = new Date(at);
    const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = (Math.max(1980, d.getFullYear()) - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
    const head = (signature, extra) => { const v = new DataView(new ArrayBuffer(signature === 0x04034b50 ? 30 : 46)); let p = 0; const u16 = n => { v.setUint16(p, n, true); p += 2; }, u32 = n => { v.setUint32(p, n >>> 0, true); p += 4; };
      u32(signature); if (extra) u16(20); u16(20); u16(0x0800); u16(0); u16(time); u16(date); u32(crc); u32(bytes.length); u32(bytes.length); u16(label.length); u16(0);
      if (extra) { u16(0); u16(0); u16(0); u32(0); u32(offset); } return v.buffer; };
    const crc = crc32(bytes);
    if (offset + bytes.length > 0xfffffff0) throw new Error("まとめて保存できる大きさ（4GB）を超えています。枚数を減らしてください。");
    central.push(head(0x02014b50, true), label);
    parts.push(head(0x04034b50, false), label, blob);
    offset += 30 + label.length + bytes.length;
    onProgress((i + 1) / files.length);
  }
  const size = central.reduce((n, c) => n + c.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type:"application/zip" });
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
