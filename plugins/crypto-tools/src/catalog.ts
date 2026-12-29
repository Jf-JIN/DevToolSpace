export const algorithms = ['SHA-1','SHA-224','SHA-256','SHA-384','SHA-512','SHA3-224','SHA3-256','SHA3-384','SHA3-512','MD5','RIPEMD-160','SM3','BLAKE2b-512','BLAKE3','xxHash64','xxHash128','CRC32'] as const;
export type Algorithm = typeof algorithms[number];
export type Encoding = 'utf8'|'hex'|'base64'|'int32-le'|'int32-be'|'int64-le'|'int64-be'|'float64-le'|'float64-be';
export type Output = 'hex'|'HEX'|'base64';
export const encodings: Encoding[] = ['utf8','hex','base64','int32-le','int32-be','int64-le','int64-be','float64-le','float64-be'];
export function algorithmName(value: string): Algorithm {
  const normalize = (s:string) => s.replace(/[-_\s]/g,'').toLowerCase();
  const found = algorithms.find(a => normalize(a) === normalize(value));
  if (!found) throw new Error(`不支持的算法：${value}。请选择列表中的算法。`);
  return found;
}
export function hmacSupported(value:string) { return !['xxHash64','xxHash128','CRC32','BLAKE3'].includes(value); }
