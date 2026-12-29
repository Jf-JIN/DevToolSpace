export type TimeZone = 'local' | 'utc';
export type TimestampUnit = 'seconds' | 'milliseconds';
const NS_PER_SECOND = 1_000_000_000n;
const NS_PER_MS = 1_000_000n;
const MAX_INSTANT = 8_640_000_000_000_000n * NS_PER_MS;

function checked(value: bigint): bigint {
  if (value < -MAX_INSTANT || value > MAX_INSTANT) throw new Error('时间超出支持范围');
  return value;
}

/** Use integer arithmetic so copied fractional timestamps retain their precision. */
export function parseTimestamp(input: string, unit: TimestampUnit): bigint {
  const text = input.trim();
  if (text.length > 100) throw new Error('时间戳过长');
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error('请输入整数或小数时间戳');
  const digits = unit === 'seconds' ? 9 : 6;
  const fraction = match[3] ?? '';
  if (fraction.length > digits) throw new Error(`此单位最多支持 ${digits} 位小数`);
  const value = BigInt(match[2]) * (unit === 'seconds' ? NS_PER_SECOND : NS_PER_MS)
    + BigInt(fraction.padEnd(digits, '0'));
  return checked(match[1] === '-' ? -value : value);
}

export function formatTimestamp(instant: bigint, unit: TimestampUnit): string {
  checked(instant);
  const factor = unit === 'seconds' ? NS_PER_SECOND : NS_PER_MS;
  const digits = unit === 'seconds' ? 9 : 6;
  const absolute = instant < 0n ? -instant : instant;
  const fraction = (absolute % factor).toString().padStart(digits, '0').replace(/0+$/, '');
  return `${instant < 0n ? '-' : ''}${absolute / factor}${fraction ? '.' + fraction : ''}`;
}

export function parseDateTime(input: string, zone: TimeZone): bigint {
  const match = /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/.exec(input.trim());
  if (!match) throw new Error('日期格式应为 YYYY-MM-DD HH:mm:ss，可带小数秒');
  const [year, month, day, hour, minute, second] = [match[1], match[2], match[3], match[4], match[5], match[6] ?? '0'].map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error('日期或时间无效');
  }
  const date = new Date(0);
  if (zone === 'utc') {
    date.setUTCFullYear(year, month - 1, day);
    date.setUTCHours(hour, minute, second, 0);
  } else {
    date.setFullYear(year, month - 1, day);
    date.setHours(hour, minute, second, 0);
  }
  const actual = zone === 'utc'
    ? [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    : [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
  if (!Number.isFinite(date.getTime()) || [year, month, day, hour, minute, second].some((value, i) => value !== actual[i])) {
    throw new Error('日期无效或本地时区中不存在这个时间');
  }
  return checked(BigInt(date.getTime()) * NS_PER_MS + BigInt((match[7] ?? '').padEnd(9, '0')));
}

export function formatDateTime(instant: bigint, zone: TimeZone): string {
  checked(instant);
  // Floor rather than truncate for instants immediately before the Unix epoch.
  const milliseconds = instant / NS_PER_MS - (instant < 0n && instant % NS_PER_MS !== 0n ? 1n : 0n);
  const date = new Date(Number(milliseconds));
  const values = zone === 'utc'
    ? [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    : [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
  const [year, ...rest] = values;
  const yearText = year >= 0 && year <= 9999 ? String(year).padStart(4, '0')
    : `${year < 0 ? '-' : '+'}${String(Math.abs(year)).padStart(6, '0')}`;
  const [month, day, hour, minute, second] = rest.map(value => String(value).padStart(2, '0'));
  const fraction = ((instant % NS_PER_SECOND + NS_PER_SECOND) % NS_PER_SECOND)
    .toString().padStart(9, '0').replace(/0+$/, '');
  return `${yearText}-${month}-${day}T${hour}:${minute}:${second}${fraction ? '.' + fraction : ''}`;
}

/** Browser clocks provide milliseconds; do not invent sub-millisecond digits. */
export function currentInstant(): bigint { return BigInt(Date.now()) * NS_PER_MS; }
