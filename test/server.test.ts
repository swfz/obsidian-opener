import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { handleRequest, isValidObsidianURL } from '../server.ts';

const requestFor = (redirect: string, path = '/') => {
  const url = new URL(path, 'https://obsidian-opener.example');
  url.searchParams.set('redirect', redirect);
  return new Request(url);
};

const validTargets = [
  'obsidian://open?vault=notes&file=hello',
  'obsidian://open?file=hello&vault=notes',
  'obsidian://open?vault=&file=',
  'obsidian://open?vault=My%20Vault&file=folder%2F%E6%97%A5%E6%9C%AC%E8%AA%9E.md',
  'obsidian://open?vault=notes&file=a%26b%23c%2Bd&other=1',
];
const invalidTargets = [
  '',
  'not a url',
  '/relative?vault=notes&file=hello',
  'https://open?vault=notes&file=hello',
  'javascript:alert(1)',
  'obsidian://new?vault=notes&file=hello',
  'obsidian://open.evil.example?vault=notes&file=hello',
  'obsidian://open@evil.example?vault=notes&file=hello',
  'obsidian://open?file=hello',
  'obsidian://open?vault=notes',
  'obsidian://open?Vault=notes&File=hello',
  'obsidian://open#vault=notes&file=hello',
];

beforeEach(async () => {
  await env.DB.exec('DELETE FROM logs');
});
afterEach(() => vi.restoreAllMocks());

describe('existing redirect contract', () => {
  it.each(validTargets)('redirects to %s', (target) => {
    expect(isValidObsidianURL(target)).toBe(true);
    const response = handleRequest(requestFor(target));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(target);
  });

  it.each(invalidTargets)('rejects %s', async (target) => {
    expect(isValidObsidianURL(target)).toBe(false);
    const response = handleRequest(requestFor(target));
    expect(response.status).toBe(400);
    expect(response.headers.has('location')).toBe(false);
    expect(await response.text()).toBe('Invalid or missing redirect parameter. Only obsidian://open URLs are allowed.');
  });

  it('rejects a missing redirect', () => {
    expect(handleRequest(new Request('https://obsidian-opener.example/')).status).toBe(400);
  });

  it('uses the first redirect when the parameter is repeated', () => {
    const req = requestFor(validTargets[0]);
    const url = new URL(req.url);
    url.searchParams.append('redirect', 'https://evil.example');
    expect(handleRequest(new Request(url)).headers.get('location')).toBe(validTargets[0]);
  });

  it.each(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'])('preserves %s on arbitrary paths', (method) => {
    const req = new Request(requestFor(validTargets[0], '/nested/path'), { method });
    expect(handleRequest(req).status).toBe(302);
  });
});

describe('Worker entrypoint integration', () => {
  it.each([validTargets[0], validTargets[3], 'https://evil.example'])(
    'serves %s through the Worker binding',
    async (target) => {
      const req = requestFor(target);
      const response = await exports.default.fetch(req, { redirect: 'manual' });
      const valid = target.startsWith('obsidian:');
      expect(response.status).toBe(valid ? 302 : 400);
      expect(response.headers.get('location')).toBe(valid ? target : null);
    },
  );

  it.each([validTargets[0], 'invalid'])('stores one log for %s', async (target) => {
    const ctx = createExecutionContext();
    const req = requestFor(target);
    const response = worker.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx);
    const { results } = await env.DB.prepare('SELECT value FROM logs').all<{ value: string }>();
    expect(results).toHaveLength(1);
    expect(JSON.parse(results[0].value)).toMatchObject({ method: 'GET', url: req.url, status: response.status });
  });

  it.each([validTargets[0], 'invalid'])('preserves the response when D1 fails for %s', async (target) => {
    const error = new Error('D1 unavailable');
    const brokenDb = {
      prepare: () => {
        throw error;
      },
    } as unknown as D1Database;
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = createExecutionContext();
    const response = worker.fetch(requestFor(target), { DB: brokenDb }, ctx);
    expect(response.status).toBe(target === 'invalid' ? 400 : 302);
    await waitOnExecutionContext(ctx);
    expect(report).toHaveBeenCalledWith('[log] failed to write', error);
  });

  it('returns without waiting for the database write', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const db = { prepare: () => ({ bind: () => ({ run: () => pending }) }) } as unknown as D1Database;
    const ctx = createExecutionContext();
    const response = worker.fetch(requestFor(validTargets[0]), { DB: db }, ctx);
    expect(response.status).toBe(302);
    finish();
    await waitOnExecutionContext(ctx);
  });
});
