export const BUILTIN_VARIABLES = [
  ['sys.uuid','UUID(含 -)'], ['sys.uuid_compact','UUID(不含 -)'], ['sys.ulid','ULID'],
  ['sys.random_hex','随机十六进制(16 位)'], ['sys.random_u64','系统随机数(64 位)'],
  ['sys.timestamp_ms','时间戳(毫秒)'], ['sys.timestamp_s','时间戳(秒)'], ['sys.utc','UTC 时间'],
] as const;
export function builtinSnapshot(): Record<string,string> {
  const bytes=crypto.getRandomValues(new Uint8Array(32)),date=new Date(),ms=date.getTime();
  const uuid=crypto.randomUUID();let bits=BigInt(ms)<<80n;
  for(let i=0;i<10;i++)bits|=BigInt(bytes[i])<<BigInt((9-i)*8);
  let ulid='';const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';for(let i=0;i<26;i++){ulid=alphabet[Number(bits&31n)]+ulid;bits>>=5n;}
  let number=0n;for(const byte of bytes.slice(18,26))number=(number<<8n)|BigInt(byte);
  return {'sys.uuid':uuid,'sys.uuid_compact':uuid.replace(/-/g,''),'sys.ulid':ulid,'sys.random_hex':Array.from(bytes.slice(10,18),n=>n.toString(16).padStart(2,'0')).join(''),'sys.random_u64':String(number),'sys.timestamp_ms':String(ms),'sys.timestamp_s':String(Math.floor(ms/1000)),'sys.utc':date.toISOString()};
}
