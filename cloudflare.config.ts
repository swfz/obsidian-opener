import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './server.ts' with { type: 'cf-worker' };

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'obsidian-opener',
    // Match kusa-image and the workerd version pinned by the Cloudflare tooling.
    compatibilityDate: '2026-11-13',
    entrypoint,
    domains: ['obsidian-opener.swfz.dev'],
    observability: { enabled: true },
    triggers: [triggers.scheduled({ schedule: '0 3 * * *' })],
    env: {
      // The local-only ID lets development work before provisioning production D1.
      // Add the production database ID after creating it (see README).
      DB: bindings.d1({
        name: 'obsidian-opener',
        id: mode === 'development' ? '00000000-0000-4000-8000-000000000001' : '31517888-f5ea-497f-8f41-f7182f0d9f9f',
      }),
    },
  },
}));
