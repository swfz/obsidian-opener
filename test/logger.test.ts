import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import { buildLogRecord, deleteExpiredLogs, EXCLUDED_HEADERS, RETENTION_DAYS, writeLog } from '../logger.ts';
import worker from '../server.ts';

const NOW = new Date('2026-12-29T00:00:00.999Z');
const seconds = Math.floor(NOW.getTime() / 1000);
const cutoff = seconds - RETENTION_DAYS * 86400;
const insert = (id: string, ts: number) =>
  env.DB.prepare('INSERT INTO logs (id, ts, value) VALUES (?, ?, ?)').bind(id, ts, '{}').run();

beforeEach(async () => {
  await env.DB.exec('DELETE FROM logs');
});
afterEach(() => vi.restoreAllMocks());

describe('access logs', () => {
  it('keeps request metadata, without reading or storing the body', async () => {
    const request = new Request('https://example.com/?redirect=test', {
      method: 'POST',
      body: 'private body',
      headers: { 'user-agent': 'test' },
      redirect: 'manual',
    });
    const record = buildLogRecord(request, NOW, 400);
    expect(record).toMatchObject({
      ts: seconds,
      method: 'POST',
      url: request.url,
      redirect: 'manual',
      bodyUsed: false,
      status: 400,
      headers: { 'user-agent': 'test' },
    });
    expect(record).not.toHaveProperty('body');
    expect(await request.text()).toBe('private body');
  });

  it('excludes sensitive headers case-insensitively', () => {
    const headers = Object.fromEntries([...EXCLUDED_HEADERS].map((name) => [name.toUpperCase(), `secret-${name}`]));
    const record = buildLogRecord(
      new Request('https://example.com/', {
        headers: { ...headers, 'User-Agent': 'test', Accept: '*/*' },
      }),
      NOW,
      302,
    );
    expect(record.headers).toEqual({ 'user-agent': 'test', accept: '*/*' });
  });

  it('persists JSON with independent IDs even for identical timestamps', async () => {
    const record = buildLogRecord(new Request('https://example.com/'), NOW, 400);
    await Promise.all([writeLog(env.DB, record), writeLog(env.DB, record)]);
    const { results } = await env.DB.prepare('SELECT id, ts, value FROM logs').all<{
      id: string;
      ts: number;
      value: string;
    }>();
    expect(results).toHaveLength(2);
    expect(new Set(results.map((row) => row.id)).size).toBe(2);
    for (const row of results) {
      expect(row.ts).toBe(seconds);
      expect(JSON.parse(row.value)).toEqual(record);
    }
  });
});

describe('90-day retention', () => {
  it('deletes only rows older than the cutoff', async () => {
    await insert('expired', cutoff - 1);
    await insert('boundary', cutoff);
    await insert('recent', seconds);
    expect(await deleteExpiredLogs(env.DB, NOW)).toBe(1);
    const { results } = await env.DB.prepare('SELECT id FROM logs ORDER BY ts').all<{ id: string }>();
    expect(results.map((row) => row.id)).toEqual(['boundary', 'recent']);
    expect(await deleteExpiredLogs(env.DB, NOW)).toBe(0);
  });

  it('handles an empty database', async () => {
    expect(await deleteExpiredLogs(env.DB, NOW)).toBe(0);
  });

  it('uses the scheduled event time for cleanup', async () => {
    await insert('expired', cutoff - 1);
    await insert('boundary', cutoff);
    const report = vi.spyOn(console, 'info').mockImplementation(() => {});
    await worker.scheduled(createScheduledController({ scheduledTime: NOW.getTime(), cron: '0 3 * * *' }), env);
    expect(report).toHaveBeenCalledWith('[log] deleted expired logs', 1);
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM logs').first('count')).toBe(1);
  });

  it('propagates cleanup failures for Cron monitoring', async () => {
    const db = {
      prepare: () => {
        throw new Error('cleanup failed');
      },
    } as unknown as D1Database;
    await expect(worker.scheduled(createScheduledController(), { DB: db })).rejects.toThrow('cleanup failed');
  });
});
