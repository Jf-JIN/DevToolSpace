export type ExportFile = { path: string; content: string; executable?: boolean };
export type ArchiveFormat = 'zip' | 'tar';
const encoder = new TextEncoder();
const MAX_BYTES = 16 * 1024 * 1024;
function fileData(files: ExportFile[]) {
  const names = new Set<string>(); let size = 0;
  return files.map(file => {
    if (!file.path || file.path.startsWith('/') || /[\\\0\r\n]/.test(file.path) || file.path.split('/').some(part => !part || part === '.' || part === '..') || /^[A-Za-z]:/.test(file.path) || names.has(file.path)) throw new Error('导出包中存在无效或重复的文件路径. ');
    names.add(file.path); const name = encoder.encode(file.path), data = encoder.encode(file.content); size += name.length + data.length + 1024;
    if (size > MAX_BYTES || files.length > 65535) throw new Error('导出包超过 16 MiB 或包含过多文件. ');
    return { ...file, name, data };
  });
}
function concat(parts: Uint8Array[]) { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let offset = 0; for (const part of parts) { out.set(part, offset); offset += part.length; } return out; }
const crcTable = Array.from({ length: 256 }, (_, value) => { for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1; return value >>> 0; });
function crc32(data: Uint8Array) { let crc = 0xffffffff; for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
/** Standard uncompressed ZIP with UTF-8 filenames and Unix file modes. */
export function zipFiles(files: ExportFile[]): Uint8Array {
  const local: Uint8Array[] = [], central: Uint8Array[] = []; let offset = 0;
  for (const file of fileData(files)) {
    const crc = crc32(file.data); const header = new Uint8Array(30), h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x21, true);
    h.setUint32(14, crc, true); h.setUint32(18, file.data.length, true); h.setUint32(22, file.data.length, true); h.setUint16(26, file.name.length, true);
    local.push(header, file.name, file.data);
    const directory = new Uint8Array(46), d = new DataView(directory.buffer);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 0x0314, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 0x21, true);
    d.setUint32(16, crc, true); d.setUint32(20, file.data.length, true); d.setUint32(24, file.data.length, true); d.setUint16(28, file.name.length, true);
    d.setUint32(38, ((file.executable ? 0o100755 : 0o100644) << 16) >>> 0, true); d.setUint32(42, offset, true);
    central.push(directory, file.name); offset += header.length + file.name.length + file.data.length;
  }
  const directory = concat(central), end = new Uint8Array(22), view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true); view.setUint16(8, files.length, true); view.setUint16(10, files.length, true); view.setUint32(12, directory.length, true); view.setUint32(16, offset, true);
  return concat([...local, directory, end]);
}

/** Read in memory only. Bounded expansion, central-directory validation and CRC checks. */
export async function readZip(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  const invalid = () => new Error('Invalid or damaged ZIP archive.');
  if (bytes.length > MAX_BYTES) throw new Error('ZIP archives cannot exceed 16 MiB.');
  if (bytes.length < 22) throw invalid();
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && !(data.getUint32(end, true) === 0x06054b50 && end + 22 + data.getUint16(end + 20, true) === bytes.length)) end--;
  if (end < Math.max(0, bytes.length - 65557)) throw invalid();
  const count = data.getUint16(end + 10, true), centralSize = data.getUint32(end + 12, true), centralStart = data.getUint32(end + 16, true);
  if (data.getUint16(end + 4, true) || data.getUint16(end + 6, true) || data.getUint16(end + 8, true) !== count || count === 65535 || centralSize === 0xffffffff || centralStart === 0xffffffff) throw new Error('Multi-volume and ZIP64 archives are not supported.');
  if (count > 2048) throw new Error('ZIP archives cannot contain more than 2048 entries.');
  if (centralStart + centralSize !== end) throw invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true }), names = new Set<string>(), ranges: [number, number][] = [];
  const files: Record<string, Uint8Array> = Object.create(null);
  let position = centralStart, expanded = 0;
  for (let i = 0; i < count; i++) {
    if (position + 46 > end || data.getUint32(position, true) !== 0x02014b50) throw invalid();
    const flags = data.getUint16(position + 8, true), method = data.getUint16(position + 10, true), crc = data.getUint32(position + 16, true);
    const compressed = data.getUint32(position + 20, true), size = data.getUint32(position + 24, true), nameLength = data.getUint16(position + 28, true);
    const next = position + 46 + nameLength + data.getUint16(position + 30, true) + data.getUint16(position + 32, true);
    const offset = data.getUint32(position + 42, true), mode = data.getUint32(position + 38, true) >>> 16;
    if (next > end || !nameLength || data.getUint16(position + 34, true)) throw invalid();
    if (flags & ~0x80e || (method !== 0 && method !== 8)) throw new Error('Only unencrypted ZIP archives using Store or Deflate are supported.');
    if (compressed === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new Error('Multi-volume and ZIP64 archives are not supported.');
    let name: string; try { name = decoder.decode(bytes.subarray(position + 46, position + 46 + nameLength)); } catch { throw new Error('ZIP filenames must use UTF-8.'); }
    const directory = name.endsWith('/'), path = directory ? name.slice(0, -1) : name;
    if (!path || /[\\:\0-\x1f\x7f]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('ZIP archive contains an unsafe file path.');
    const normalized = path.toLowerCase();
    if (names.has(normalized)) throw new Error('ZIP archive contains duplicate file paths.');
    names.add(normalized);
    const kind = mode & 0xf000;
    if (kind && kind !== 0x8000 && kind !== 0x4000) throw new Error('ZIP links and special files are not supported.');
    expanded += size;
    if (expanded > MAX_BYTES || size > 2 * 1024 * 1024) throw new Error('ZIP expanded content exceeds the allowed size.');
    if (offset + 30 > centralStart || data.getUint32(offset, true) !== 0x04034b50) throw invalid();
    const localNameLength = data.getUint16(offset + 26, true), start = offset + 30 + localNameLength + data.getUint16(offset + 28, true);
    if (start + compressed > centralStart || data.getUint16(offset + 6, true) !== flags || data.getUint16(offset + 8, true) !== method || localNameLength !== nameLength) throw invalid();
    const localName = bytes.subarray(offset + 30, offset + 30 + localNameLength), centralName = bytes.subarray(position + 46, position + 46 + nameLength);
    if (!localName.every((value, index) => value === centralName[index])) throw invalid();
    if (!(flags & 8) && (data.getUint32(offset + 14, true) !== crc || data.getUint32(offset + 18, true) !== compressed || data.getUint32(offset + 22, true) !== size)) throw invalid();
    ranges.push([offset, start + compressed]);
    const payload = bytes.subarray(start, start + compressed);
    let content: Uint8Array;
    if (method === 0) { if (compressed !== size) throw invalid(); content = payload.slice(); }
    else {
      let decompressor: DecompressionStream;
      try { decompressor = new DecompressionStream('deflate-raw'); } catch { throw new Error('This WebView cannot read compressed ZIP files. Extract the archive and load its directory instead.'); }
      const reader = new Blob([new Uint8Array(payload)]).stream().pipeThrough(decompressor).getReader();
      const chunks: Uint8Array[] = []; let length = 0;
      try {
        while (true) { const result = await reader.read(); if (result.done) break; length += result.value.length; if (length > size) { await reader.cancel(); throw invalid(); } chunks.push(result.value); }
      } catch { throw invalid(); } finally { reader.releaseLock(); }
      content = concat(chunks);
    }
    if (content.length !== size || crc32(content) !== crc || directory && size !== 0) throw invalid();
    if (!directory) files[name] = content;
    position = next;
  }
  if (position !== end) throw invalid();
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some((range, i) => i > 0 && range[0] < ranges[i - 1][1])) throw invalid();
  return files;
}
/** POSIX ustar + PAX UTF-8 paths; scripts retain executable modes. */
export function tarFiles(files: ExportFile[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const append = (name: string, data: Uint8Array, mode: number, type: string) => {
    const header = new Uint8Array(512);
    const text = (offset: number, value: string) => header.set(encoder.encode(value), offset);
    const octal = (offset: number, length: number, value: number) => text(offset, value.toString(8).padStart(length - 1, '0') + '\0');
    text(0, name); octal(100, 8, mode); octal(108, 8, 0); octal(116, 8, 0); octal(124, 12, data.length); octal(136, 12, 0);
    header.fill(32, 148, 156); header[156] = type.charCodeAt(0); text(257, 'ustar\0'); text(263, '00');
    text(148, header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ');
    parts.push(header, data); if (data.length % 512) parts.push(new Uint8Array(512 - data.length % 512));
  };
  for (const [index, file] of fileData(files).entries()) {
    const pax = /[^\x20-\x7e]/.test(file.path) || file.name.length > 100;
    if (pax) {
      const field = ' path=' + file.path + '\n'; const base = encoder.encode(field).length;
      let size = base + 1; while (size !== base + String(size).length) size = base + String(size).length;
      append('PaxHeaders/' + index, encoder.encode(String(size) + field), 0o644, 'x');
    }
    append(pax ? 'file-' + index : file.path, file.data, file.executable ? 0o755 : 0o644, '0');
  }
  parts.push(new Uint8Array(1024)); return concat(parts);
}
export function archiveFiles(files: ExportFile[], format: ArchiveFormat) { return format === 'zip' ? zipFiles(files) : tarFiles(files); }
