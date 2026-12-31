import { describe, expect, it } from 'vitest';
import { monthRange, toExportLine, toJsonLines } from '../export.ts';
import { buildLogRecord } from '../logger.ts';

const TS = Date.UTC(2027, 0, 15, 3, 4, 5);
const RECORD = buildLogRecord(
  new Request('https://obsidian-opener.swfz.dev/?redirect=x', { headers: { 'user-agent': 'test' } }),
  new Date(TS),
  400,
);
const ROW = { id: 'a1b2', ts: TS / 1000, value: JSON.stringify(RECORD) };

describe('monthRange', () => {
  it('covers a UTC month, handling the year boundary', () => {
    expect(monthRange(2027, 1)).toEqual([Date.UTC(2027, 0, 1) / 1000, Date.UTC(2027, 1, 1) / 1000]);
    expect(monthRange(2026, 12)).toEqual([Date.UTC(2026, 11, 1) / 1000, Date.UTC(2027, 0, 1) / 1000]);
  });
});

describe('toExportLine', () => {
  it('matches the BigQuery schema id:STRING, ts:TIMESTAMP, value:JSON', () => {
    expect(toExportLine(ROW)).toEqual({ id: 'a1b2', ts: '2027-01-15T03:04:05.000Z', value: RECORD });
  });
});

describe('toJsonLines', () => {
  it('writes one JSON object per line', () => {
    const lines = toJsonLines([ROW, { ...ROW, id: 'c3d4' }])
      .trimEnd()
      .split('\n');
    expect(lines.map((line) => JSON.parse(line).id)).toEqual(['a1b2', 'c3d4']);
  });

  it('writes nothing for no rows', () => {
    expect(toJsonLines([])).toBe('');
  });
});
