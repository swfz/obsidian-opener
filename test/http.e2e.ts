import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

let server: ChildProcess;
let baseURL: string;
let output = '';

before(async () => {
  server = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url).href),
      '--host',
      '127.0.0.1',
      '--port',
      '0',
    ],
    { cwd: fileURLToPath(new URL('..', import.meta.url).href), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Dev server did not start:\n${output}`)), 30_000);
    const fail = (error: Error) => {
      clearTimeout(timeout);
      reject(error);
    };
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`Dev server exited (${code}):\n${output}`)));
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const plainOutput = output.replaceAll(String.fromCharCode(27), '').replace(/\[[0-9;]*m/g, '');
      const match = plainOutput.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) {
        baseURL = match[0];
        clearTimeout(timeout);
        resolve();
      }
    };
    server.stdout!.on('data', read);
    server.stderr!.on('data', read);
  });
});

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill('SIGTERM');
    await exited;
  }
  assert.doesNotMatch(output, /\[log\] failed to write/, output);
});

test('HTTP preserves the encoded custom-scheme Location', async () => {
  const target = 'obsidian://open?vault=My%20Vault&file=folder%2F%E6%97%A5%E6%9C%AC%E8%AA%9E.md';
  const url = new URL('/nested/path', baseURL);
  url.searchParams.set('redirect', target);
  const response = await fetch(url, { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), target);
  assert.equal(await response.text(), '');
});

test('HTTP rejects missing and non-Obsidian redirects', async () => {
  for (const path of ['/', '/?redirect=https%3A%2F%2Fevil.example']) {
    const response = await fetch(new URL(path, baseURL), { redirect: 'manual' });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('location'), null);
    assert.equal(
      await response.text(),
      'Invalid or missing redirect parameter. Only obsidian://open URLs are allowed.',
    );
  }
});

test('HTTP preserves POST redirects', async () => {
  const target = 'obsidian://open?vault=notes&file=hello';
  const url = new URL(baseURL);
  url.searchParams.set('redirect', target);
  const response = await fetch(url, { method: 'POST', body: 'unused', redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), target);
  await response.text();
});
