export const RETENTION_DAYS = 90;

// Same exclusions as swfz/kusa-image. Request bodies are not needed for redirects.
export const EXCLUDED_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-forwarded-for',
  'x-real-ip',
  'cf-connecting-ip',
  'cf-connecting-ipv6',
  'true-client-ip',
]);

export interface LogRecord {
  ts: number;
  method: string;
  url: string;
  redirect: Request['redirect'];
  bodyUsed: boolean;
  headers: Record<string, string>;
  status: number;
}

export const buildLogRecord = (request: Request, now: Date, status: number): LogRecord => ({
  ts: Math.floor(now.getTime() / 1000),
  method: request.method,
  url: request.url,
  redirect: request.redirect,
  bodyUsed: request.bodyUsed,
  headers: Object.fromEntries([...request.headers].filter(([name]) => !EXCLUDED_HEADERS.has(name.toLowerCase()))),
  status,
});

export const writeLog = async (db: D1Database, record: LogRecord): Promise<void> => {
  await db
    .prepare('INSERT INTO logs (id, ts, value) VALUES (?, ?, ?)')
    .bind(crypto.randomUUID(), record.ts, JSON.stringify(record))
    .run();
};

export const deleteExpiredLogs = async (db: D1Database, now: Date): Promise<number> => {
  const cutoff = Math.floor(now.getTime() / 1000) - RETENTION_DAYS * 24 * 60 * 60;
  const result = await db.prepare('DELETE FROM logs WHERE ts < ?').bind(cutoff).run();
  return result.meta.changes;
};
