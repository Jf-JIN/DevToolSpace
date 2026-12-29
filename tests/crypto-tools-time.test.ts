import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTimestamp, formatTimestamp, parseDateTime, formatDateTime } from '../plugins/crypto-tools/src/time.ts';

test('timestamp conversion preserves microseconds and nanoseconds without float rounding', () => {
  const value = parseTimestamp('1798475152.517496', 'seconds');
  assert.equal(formatTimestamp(value, 'seconds'), '1798475152.517496');
  assert.equal(formatTimestamp(value, 'milliseconds'), '1798475152517.496');
  assert.equal(parseTimestamp('1798475152517.496', 'milliseconds'), value);
  assert.equal(formatTimestamp(parseTimestamp('0.000000001', 'seconds'), 'seconds'), '0.000000001');
});

test('UTC roundtrips fractional seconds and instants immediately before the epoch', () => {
  assert.equal(parseDateTime('1970-01-01T00:00:00', 'utc'), 0n);
  const value = parseTimestamp('-0.000000001', 'seconds');
  assert.equal(formatDateTime(value, 'utc'), '1969-12-31T23:59:59.999999999');
  assert.equal(parseDateTime(formatDateTime(value, 'utc'), 'utc'), value);
  const text = '2026-12-28T17:25:52.517496';
  assert.equal(formatDateTime(parseDateTime(text, 'utc'), 'utc'), text);
});

test('early years are not silently changed to 1900 and local times roundtrip', () => {
  assert.equal(formatDateTime(parseDateTime('0099-01-02T03:04:05', 'utc'), 'utc'), '0099-01-02T03:04:05');
  const text = '2026-12-28T12:34:56.123456';
  assert.equal(formatDateTime(parseDateTime(text, 'local'), 'local'), text);
});

test('invalid dates, invalid units precision and out-of-range values are rejected', () => {
  for (const text of ['2025-02-29T00:00:00', '2026-04-31T00:00:00', '2026-12-28T25:00:00', '2026-12-28T12:00:60', 'not a date']) {
    assert.throws(() => parseDateTime(text, 'utc'), undefined, text);
  }
  for (const text of ['', 'NaN', 'Infinity', '1e10', '8640000000000.000000001', '0.0000000001']) {
    assert.throws(() => parseTimestamp(text, 'seconds'), undefined, text);
  }
  assert.throws(() => parseTimestamp('0.0000001', 'milliseconds'));
  assert.equal(formatDateTime(parseTimestamp('8640000000000', 'seconds'), 'utc'), '+275760-09-13T00:00:00');
});
