import { buildLogRecord, deleteExpiredLogs, writeLog } from './logger.ts';

export interface Env {
  DB: D1Database;
}

export function isValidObsidianURL(url: string): boolean {
  try {
    const redirectURL = new URL(url);

    if (redirectURL.protocol !== 'obsidian:' || redirectURL.hostname !== 'open') {
      return false;
    }

    const fileParam = redirectURL.searchParams.get('file');
    const vaultParam = redirectURL.searchParams.get('vault');

    return fileParam !== null && vaultParam !== null;
  } catch {
    return false;
  }
}

export const handleRequest = (req: Request): Response => {
  const url = new URL(req.url);

  const redirectParam = url.searchParams.get('redirect');

  // リダイレクトパラメータが存在し、かつ有効なobsidian URLである場合のみリダイレクト
  if (redirectParam && isValidObsidianURL(redirectParam)) {
    return Response.redirect(redirectParam, 302);
  }

  return new Response('Invalid or missing redirect parameter. Only obsidian://open URLs are allowed.', {
    status: 400,
  });
};

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const response = handleRequest(request);
    const record = buildLogRecord(request, new Date(), response.status);
    ctx.waitUntil(writeLog(env.DB, record).catch((error: unknown) => console.error('[log] failed to write', error)));
    return response;
  },
  async scheduled(controller, env) {
    const deleted = await deleteExpiredLogs(env.DB, new Date(controller.scheduledTime));
    console.info('[log] deleted expired logs', deleted);
  },
} satisfies ExportedHandler<Env>;
