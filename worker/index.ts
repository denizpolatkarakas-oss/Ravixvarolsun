import type { D1DatabaseLike } from '../server/db.ts';
import { handleApiRequest, type AppRuntimeEnv } from '../server/api.ts';
import { runDueAutomations } from '../server/scheduler.ts';

export interface WorkerEnv {
  DB: D1DatabaseLike;
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  APP_URL?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  DISCORD_BOT_TOKEN?: string;
  ADMIN_EMAIL?: string;
  WEBHOOK_ENCRYPTION_KEY?: string;
}

function toRuntimeEnv(env: WorkerEnv): AppRuntimeEnv {
  return {
    appUrl: env.APP_URL,
    discordClientId: env.DISCORD_CLIENT_ID,
    discordClientSecret: env.DISCORD_CLIENT_SECRET,
    discordBotToken: env.DISCORD_BOT_TOKEN,
    adminEmail: env.ADMIN_EMAIL,
    webhookEncryptionKey: env.WEBHOOK_ENCRYPTION_KEY,
  };
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: { waitUntil: (promise: Promise<unknown>) => void },
  ): Promise<Response> {
    const requestUrl = new URL(request.url);
    const path = requestUrl.pathname;

    if (
      path.startsWith('/api/') ||
      path === '/auth/callback' ||
      path === '/auth/callback/'
    ) {
      return handleApiRequest(request, {
        db: env.DB,
        env: toRuntimeEnv(env),
        requestUrl,
        scheduleTrigger: () => {
          ctx.waitUntil(runDueAutomations(env.DB, toRuntimeEnv(env)));
        },
      });
    }

    if (env.ASSETS) {
      const assetResponse = await env.ASSETS.fetch(request);
      if (assetResponse.status !== 404) {
        return assetResponse;
      }
      const indexUrl = new URL('/', requestUrl.origin);
      return env.ASSETS.fetch(new Request(indexUrl.toString(), request));
    }

    return new Response('Not Found', { status: 404 });
  },

  async scheduled(
    _event: { cron: string; scheduledTime: number },
    env: WorkerEnv,
    ctx: { waitUntil: (promise: Promise<unknown>) => void },
  ): Promise<void> {
    ctx.waitUntil(runDueAutomations(env.DB, toRuntimeEnv(env)));
  },
};
