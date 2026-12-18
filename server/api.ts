import type { D1DatabaseLike } from './db.ts';
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  hashPassword,
  randomHex,
  randomUuid,
  sha256Hex,
  verifyPassword,
} from './crypto.ts';
import {
  exchangeDiscordCode,
  fetchDiscordCurrentUser,
  fetchUserDiscordGuilds,
  inspectDiscordWebhook,
  listSelectableChannelsForGuild,
  listSelectableGuildsForUser,
  parseAndValidateDiscordWebhookUrl,
  resolveBotChannelName,
  sendDiscordWebhookMessage,
  userHasGuildWebhookAccess,
  type DiscordEnvConfig,
} from './discord.ts';
import { logSystemError, runDueAutomations } from './scheduler.ts';
import type {
  AdminAutomationItem,
  AdminUserItem,
  AutomationItem,
  ChannelRuleItem,
  DiscordConnectionInfo,
  PublicUser,
  SendLogItem,
  SystemErrorItem,
  WebhookItem,
} from '../shared/types.ts';

export interface AppRuntimeEnv extends DiscordEnvConfig {
  appUrl?: string;
  adminEmail?: string;
  webhookEncryptionKey?: string;
}

export interface ApiContext {
  db: D1DatabaseLike;
  env: AppRuntimeEnv;
  requestUrl: URL;
  scheduleTrigger?: () => void;
}

const SESSION_COOKIE = 'ravix_session';
const STATE_COOKIE = 'oauth_state_nonce';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function buildCookieHeader(
  name: string,
  value: string,
  options: { path?: string; maxAge?: number },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? '/'}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
  ];
  if (typeof options.maxAge === 'number') {
    parts.push(`Max-Age=${options.maxAge}`);
  }
  return parts.join('; ');
}

function getEffectiveAppUrl(env: AppRuntimeEnv, requestUrl: URL): string {
  const raw = env.appUrl && env.appUrl !== 'MY_APP_URL' ? env.appUrl : requestUrl.origin;
  return raw.replace(/\/+$/, '');
}

function isAllowedOrigin(request: Request, env: AppRuntimeEnv, requestUrl: URL): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  const expectedOrigins = new Set<string>([requestUrl.origin]);
  if (env.appUrl && env.appUrl !== 'MY_APP_URL') {
    try {
      expectedOrigins.add(new URL(env.appUrl).origin);
    } catch {
      // ignore invalid URL
    }
  }
  const forwardedHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (forwardedHost) {
    const proto = request.headers.get('x-forwarded-proto') || requestUrl.protocol.replace(':', '');
    expectedOrigins.add(`${proto}://${forwardedHost}`);
    expectedOrigins.add(`https://${forwardedHost}`);
  }

  return expectedOrigins.has(origin);
}

function jsonResponse(
  data: unknown,
  status = 200,
  cookies: string[] = [],
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  for (const c of cookies) {
    headers.append('Set-Cookie', c);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function htmlResponse(html: string, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  for (const c of cookies) {
    headers.append('Set-Cookie', c);
  }
  return new Response(html, { status, headers });
}

function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Discord bağlantısı başarısız oldu' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Discord bağlantısı başarılı. Bu pencere otomatik olarak kapanacaktır.'
    : 'Discord bağlantısı başarısız oldu. Bu pencereyi kapatıp tekrar deneyebilirsiniz.';

  return `<!doctype html>
<html lang="tr">
  <head>
    <meta charset="utf-8" />
    <title>RAVİX VAROLSUN ! — Discord Bağlantısı</title>
    <style>
      body { background: #07090E; color: #F1F5F9; font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      .box { border: 1px solid rgba(212,175,55,0.28); background: #0E1525; padding: 28px 32px; border-radius: 10px; max-width: 420px; }
      h1 { color: #D4AF37; font-size: 16px; margin: 0 0 10px; letter-spacing: 0.04em; }
      p { color: #CBD5E1; font-size: 14px; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="box">
      <h1>RAVİX VAROLSUN !</h1>
      <p>${statusText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}

async function getAuthenticatedUser(
  request: Request,
  db: D1DatabaseLike,
): Promise<PublicUser | null> {
  const cookies = parseCookies(request.headers.get('cookie'));
  const sessionId = cookies[SESSION_COOKIE];
  if (!sessionId) return null;

  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.role, u.is_blocked, u.created_at, s.expires_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`,
    )
    .bind(sessionId)
    .first<{
      id: string;
      email: string;
      role: 'user' | 'admin';
      is_blocked: number;
      created_at: string;
      expires_at: string;
    }>();

  if (!row) return null;

  if (Date.parse(row.expires_at) <= Date.now()) {
    await db.prepare(`DELETE FROM sessions WHERE id = ?`).bind(sessionId).run();
    return null;
  }

  if (row.is_blocked === 1) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    role: row.role,
    isBlocked: row.is_blocked === 1,
    createdAt: row.created_at,
  };
}

interface AutomationRow {
  id: string;
  user_id: string;
  name: string;
  webhook_id: string | null;
  webhook_label?: string | null;
  guild_id: string;
  guild_name: string;
  channel_id: string;
  channel_name: string;
  message_content: string;
  interval_minutes: number;
  is_active: number;
  last_sent_at: string | null;
  next_run_at: string | null;
  last_error: string | null;
  success_count?: number;
  error_count?: number;
  created_at: string;
  updated_at: string;
}

function mapAutomationRow(row: AutomationRow): AutomationItem {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    webhookId: row.webhook_id ?? null,
    webhookLabel: row.webhook_label ?? null,
    guildId: row.guild_id,
    guildName: row.guild_name,
    channelId: row.channel_id,
    channelName: row.channel_name,
    messageContent: row.message_content,
    intervalMinutes: row.interval_minutes,
    isActive: row.is_active === 1,
    lastSentAt: row.last_sent_at,
    nextRunAt: row.next_run_at,
    lastError: row.last_error,
    successCount: Number(row.success_count ?? 0),
    errorCount: Number(row.error_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface WebhookRow {
  id: string;
  label: string;
  discord_webhook_id: string;
  masked_url: string;
  guild_id: string;
  guild_name: string;
  channel_id: string;
  channel_name: string;
  is_active: number;
  last_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapWebhookRow(row: WebhookRow): WebhookItem {
  return {
    id: row.id,
    label: row.label,
    discordWebhookId: row.discord_webhook_id,
    maskedUrl: row.masked_url,
    guildId: row.guild_id,
    guildName: row.guild_name,
    channelId: row.channel_id,
    channelName: row.channel_name,
    isActive: row.is_active === 1,
    lastVerifiedAt: row.last_verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function fetchAutomationWithStats(
  db: D1DatabaseLike,
  automationId: string,
): Promise<AutomationItem | null> {
  const row = await db
    .prepare(
      `SELECT a.id, a.user_id, a.name, a.webhook_id, w.label as webhook_label,
              a.guild_id, a.guild_name, a.channel_id, a.channel_name,
              a.message_content, a.interval_minutes, a.is_active, a.last_sent_at,
              a.next_run_at, a.last_error, a.created_at, a.updated_at,
              (SELECT COUNT(*) FROM send_logs l WHERE l.automation_id = a.id AND l.status = 'success') as success_count,
              (SELECT COUNT(*) FROM send_logs l WHERE l.automation_id = a.id AND l.status IN ('failed', 'rate_limited')) as error_count
       FROM automations a
       LEFT JOIN webhooks w ON w.id = a.webhook_id
       WHERE a.id = ?`,
    )
    .bind(automationId)
    .first<AutomationRow>();

  return row ? mapAutomationRow(row) : null;
}

async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 180;
}

export async function handleApiRequest(request: Request, ctx: ApiContext): Promise<Response> {
  const { db, env, requestUrl } = ctx;
  const path = requestUrl.pathname;
  const method = request.method.toUpperCase();

  // CSRF check on all cookie-authenticated state-changing requests
  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  if (isMutation && !isAllowedOrigin(request, env, requestUrl)) {
    return jsonResponse({ error: 'Geçersiz istek kaynağı (Origin).' }, 403);
  }

  // 1. Health check
  if (method === 'GET' && path === '/api/health') {
    return jsonResponse({ ok: true, brand: 'RAVİX VAROLSUN !' });
  }

  // 2. OAuth Callback
  if (method === 'GET' && (path === '/auth/callback' || path === '/auth/callback/')) {
    const error = requestUrl.searchParams.get('error') ?? undefined;
    const code = requestUrl.searchParams.get('code') ?? undefined;
    const state = requestUrl.searchParams.get('state') ?? undefined;
    const cookies = parseCookies(request.headers.get('cookie'));
    const nonce = cookies[STATE_COOKIE];

    const clearNonceCookie = buildCookieHeader(STATE_COOKIE, '', {
      path: '/auth/callback',
      maxAge: 0,
    });

    if (error || !code || !state || !nonce) {
      return htmlResponse(
        renderOAuthCallbackHtml(false, error || 'OAuth doğrulama durumu geçersiz.'),
        400,
        [clearNonceCookie],
      );
    }

    const pending = await db
      .prepare(`SELECT state, user_id, nonce_hash, expires_at FROM oauth_states WHERE state = ?`)
      .bind(state)
      .first<{ state: string; user_id: string; nonce_hash: string; expires_at: string }>();

    if (pending) {
      await db.prepare(`DELETE FROM oauth_states WHERE state = ?`).bind(state).run();
    }

    const actualHash = await sha256Hex(nonce);
    if (
      !pending ||
      Date.parse(pending.expires_at) <= Date.now() ||
      !constantTimeEqual(pending.nonce_hash, actualHash)
    ) {
      return htmlResponse(
        renderOAuthCallbackHtml(false, 'Güvenlik durumu (CSRF state) doğrulanamadı veya süresi doldu.'),
        400,
        [clearNonceCookie],
      );
    }

    const userRow = await db
      .prepare(`SELECT id, is_blocked FROM users WHERE id = ?`)
      .bind(pending.user_id)
      .first<{ id: string; is_blocked: number }>();

    if (!userRow || userRow.is_blocked === 1) {
      return htmlResponse(
        renderOAuthCallbackHtml(false, 'Kullanıcı hesabı aktif değil.'),
        403,
        [clearNonceCookie],
      );
    }

    try {
      const redirectUri = `${getEffectiveAppUrl(env, requestUrl)}/auth/callback`;
      const tokens = await exchangeDiscordCode(code, redirectUri, env);
      const discordUser = await fetchDiscordCurrentUser(tokens.access_token);
      const expiresAt = tokens.expires_in
        ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
        : null;
      const nowIso = new Date().toISOString();
      const displayName = discordUser.global_name || discordUser.username;

      await db
        .prepare(
          `INSERT INTO discord_connections
           (user_id, discord_user_id, discord_username, discord_avatar, access_token, refresh_token, token_expires_at, connected_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             discord_user_id = excluded.discord_user_id,
             discord_username = excluded.discord_username,
             discord_avatar = excluded.discord_avatar,
             access_token = excluded.access_token,
             refresh_token = COALESCE(excluded.refresh_token, discord_connections.refresh_token),
             token_expires_at = excluded.token_expires_at,
             connected_at = excluded.connected_at`,
        )
        .bind(
          pending.user_id,
          discordUser.id,
          displayName,
          discordUser.avatar ?? null,
          tokens.access_token,
          tokens.refresh_token ?? null,
          expiresAt,
          nowIso,
        )
        .run();

      return htmlResponse(renderOAuthCallbackHtml(true), 200, [clearNonceCookie]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Discord token değişimi başarısız oldu.';
      await logSystemError(db, 'oauth', msg, null, pending.user_id, null);
      return htmlResponse(renderOAuthCallbackHtml(false, msg), 500, [clearNonceCookie]);
    }
  }

  // 3. Auth Endpoints
  if (method === 'GET' && path === '/api/auth/me') {
    const user = await getAuthenticatedUser(request, db);
    const countRow = await db.prepare(`SELECT COUNT(*) as cnt FROM users`).first<{ cnt: number }>();
    return jsonResponse({
      user,
      needsInitialAdmin: (countRow?.cnt ?? 0) === 0,
    });
  }

  if (method === 'POST' && path === '/api/auth/register') {
    const body = await readJsonBody<{ email?: string; password?: string }>(request);
    const email = (body?.email ?? '').trim().toLowerCase();
    const password = body?.password ?? '';

    if (!isValidEmail(email)) {
      return jsonResponse({ error: 'Geçerli bir e-posta adresi giriniz.' }, 400);
    }
    if (password.length < 8 || password.length > 128) {
      return jsonResponse({ error: 'Şifreniz en az 8 karakter olmalıdır.' }, 400);
    }

    const existing = await db
      .prepare(`SELECT id FROM users WHERE email = ?`)
      .bind(email)
      .first<{ id: string }>();

    if (existing) {
      return jsonResponse({ error: 'Bu e-posta adresi zaten kayıtlı.' }, 409);
    }

    const countRow = await db.prepare(`SELECT COUNT(*) as cnt FROM users`).first<{ cnt: number }>();
    const isFirstUser = (countRow?.cnt ?? 0) === 0;
    const isConfiguredAdmin =
      Boolean(env.adminEmail) && env.adminEmail!.trim().toLowerCase() === email;
    const role: 'admin' | 'user' = isFirstUser || isConfiguredAdmin ? 'admin' : 'user';

    const userId = randomUuid();
    const nowIso = new Date().toISOString();
    const passwordHash = await hashPassword(password);

    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, role, is_blocked, created_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
      )
      .bind(userId, email, passwordHash, role, nowIso)
      .run();

    const sessionId = randomHex(32);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await db
      .prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`)
      .bind(sessionId, userId, expiresAt, nowIso)
      .run();

    const cookie = buildCookieHeader(SESSION_COOKIE, sessionId, {
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

    const user: PublicUser = {
      id: userId,
      email,
      role,
      isBlocked: false,
      createdAt: nowIso,
    };

    return jsonResponse({ user }, 201, [cookie]);
  }

  if (method === 'POST' && path === '/api/auth/login') {
    const body = await readJsonBody<{ email?: string; password?: string }>(request);
    const email = (body?.email ?? '').trim().toLowerCase();
    const password = body?.password ?? '';

    if (!isValidEmail(email) || !password) {
      return jsonResponse({ error: 'E-posta ve şifre gereklidir.' }, 400);
    }

    const row = await db
      .prepare(`SELECT id, email, password_hash, role, is_blocked, created_at FROM users WHERE email = ?`)
      .bind(email)
      .first<{
        id: string;
        email: string;
        password_hash: string;
        role: 'user' | 'admin';
        is_blocked: number;
        created_at: string;
      }>();

    if (!row || !(await verifyPassword(password, row.password_hash))) {
      return jsonResponse({ error: 'E-posta veya şifre hatalı.' }, 401);
    }

    if (row.is_blocked === 1) {
      return jsonResponse({ error: 'Hesabınız yönetici tarafından engellenmiştir.' }, 403);
    }

    const sessionId = randomHex(32);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await db
      .prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`)
      .bind(sessionId, row.id, expiresAt, nowIso)
      .run();

    const cookie = buildCookieHeader(SESSION_COOKIE, sessionId, {
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

    const user: PublicUser = {
      id: row.id,
      email: row.email,
      role: row.role,
      isBlocked: false,
      createdAt: row.created_at,
    };

    return jsonResponse({ user }, 200, [cookie]);
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    const cookies = parseCookies(request.headers.get('cookie'));
    const sessionId = cookies[SESSION_COOKIE];
    if (sessionId) {
      await db.prepare(`DELETE FROM sessions WHERE id = ?`).bind(sessionId).run();
    }
    const clearCookie = buildCookieHeader(SESSION_COOKIE, '', { path: '/', maxAge: 0 });
    return jsonResponse({ ok: true }, 200, [clearCookie]);
  }

  // All routes below require authenticated user
  const currentUser = await getAuthenticatedUser(request, db);
  if (!currentUser) {
    return jsonResponse({ error: 'Oturum açmanız gerekiyor.' }, 401);
  }

  // 4. Discord Connection & Guild/Channel Listing
  if (method === 'GET' && path === '/api/discord/status') {
    const conn = await db
      .prepare(
        `SELECT discord_user_id, discord_username, discord_avatar, connected_at
         FROM discord_connections WHERE user_id = ?`,
      )
      .bind(currentUser.id)
      .first<{
        discord_user_id: string;
        discord_username: string;
        discord_avatar: string | null;
        connected_at: string;
      }>();

    const info: DiscordConnectionInfo = {
      connected: Boolean(conn),
      discordUserId: conn?.discord_user_id,
      discordUsername: conn?.discord_username,
      discordAvatar: conn?.discord_avatar,
      connectedAt: conn?.connected_at,
      botConfigured: Boolean(env.discordBotToken),
      oauthConfigured: Boolean(env.discordClientId && env.discordClientSecret),
    };

    return jsonResponse(info);
  }

  if (method === 'GET' && path === '/api/discord/auth/url') {
    if (!env.discordClientId || !env.discordClientSecret) {
      return jsonResponse(
        { error: 'DISCORD_CLIENT_ID veya DISCORD_CLIENT_SECRET yapılandırılmamış.' },
        500,
      );
    }

    await db
      .prepare(`DELETE FROM oauth_states WHERE expires_at <= ?`)
      .bind(new Date().toISOString())
      .run();

    const state = randomHex(32);
    const nonce = randomHex(32);
    const nonceHash = await sha256Hex(nonce);
    const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString();

    await db
      .prepare(
        `INSERT INTO oauth_states (state, user_id, nonce_hash, expires_at) VALUES (?, ?, ?, ?)`,
      )
      .bind(state, currentUser.id, nonceHash, expiresAt)
      .run();

    const redirectUri = `${getEffectiveAppUrl(env, requestUrl)}/auth/callback`;
    const params = new URLSearchParams({
      client_id: env.discordClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'identify guilds',
      state,
      prompt: 'consent',
    });

    const nonceCookie = buildCookieHeader(STATE_COOKIE, nonce, {
      path: '/auth/callback',
      maxAge: Math.floor(STATE_TTL_MS / 1000),
    });

    return jsonResponse(
      { url: `https://discord.com/oauth2/authorize?${params.toString()}` },
      200,
      [nonceCookie],
    );
  }

  if (method === 'POST' && path === '/api/discord/disconnect') {
    await db
      .prepare(`DELETE FROM discord_connections WHERE user_id = ?`)
      .bind(currentUser.id)
      .run();
    return jsonResponse({ ok: true });
  }

  if (method === 'GET' && path === '/api/discord/guilds') {
    try {
      const guilds = await listSelectableGuildsForUser(db, currentUser.id, env);
      return jsonResponse({ guilds });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sunucular yüklenemedi.';
      await logSystemError(db, 'discord_api', msg, null, currentUser.id, null);
      return jsonResponse({ error: msg }, 400);
    }
  }

  const channelsMatch = path.match(/^\/api\/discord\/guilds\/([^/]+)\/channels$/);
  if (method === 'GET' && channelsMatch) {
    const guildId = decodeURIComponent(channelsMatch[1]);
    try {
      const channels = await listSelectableChannelsForGuild(db, currentUser.id, guildId, env);
      return jsonResponse({ channels });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kanallar yüklenemedi.';
      await logSystemError(db, 'discord_api', msg, `Guild: ${guildId}`, currentUser.id, null);
      return jsonResponse({ error: msg }, 400);
    }
  }

  // 5. User-Isolated Webhook Management (NEVER returns raw URLs or tokens)
  if (method === 'GET' && path === '/api/webhooks') {
    const rows = await db
      .prepare(
        `SELECT id, label, discord_webhook_id, masked_url, guild_id, guild_name,
                channel_id, channel_name, is_active, last_verified_at, created_at, updated_at
         FROM webhooks
         WHERE user_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(currentUser.id)
      .all<WebhookRow>();

    return jsonResponse({ webhooks: rows.results.map(mapWebhookRow) });
  }

  if (method === 'POST' && path === '/api/webhooks') {
    const body = await readJsonBody<{
      webhookUrl?: string;
      label?: string;
      channelName?: string;
      guildName?: string;
    }>(request);

    if (!body?.webhookUrl) {
      return jsonResponse({ error: 'Discord Webhook adresi zorunludur.' }, 400);
    }

    try {
      const parsed = parseAndValidateDiscordWebhookUrl(body.webhookUrl);
      const remoteInfo = await inspectDiscordWebhook(parsed.canonicalUrl);

      let guildName = (body.guildName ?? '').trim() || `Sunucu (${remoteInfo.guildId})`;
      let channelName = (body.channelName ?? '').trim().replace(/^#/, '');

      // Enforce access control when Discord OAuth2 is connected
      const conn = await db
        .prepare(`SELECT user_id FROM discord_connections WHERE user_id = ?`)
        .bind(currentUser.id)
        .first<{ user_id: string }>();

      if (conn) {
        const userGuilds = await fetchUserDiscordGuilds(db, currentUser.id, env);
        const targetGuild = userGuilds.find((g) => g.id === remoteInfo.guildId);
        if (!targetGuild) {
          return jsonResponse(
            {
              error:
                'Bu webhook bağlı Discord hesabınızın üye olduğu bir sunucuya ait değil.',
            },
            403,
          );
        }
        if (!userHasGuildWebhookAccess(targetGuild)) {
          return jsonResponse(
            {
              error:
                'Bu sunucuda webhook ekleme veya kanal yönetme izniniz bulunmuyor.',
            },
            403,
          );
        }
        guildName = targetGuild.name;
      }

      if (!channelName) {
        const resolved = await resolveBotChannelName(
          remoteInfo.guildId,
          remoteInfo.channelId,
          env,
        );
        channelName = resolved || remoteInfo.name || `kanal-${remoteInfo.channelId.slice(-4)}`;
      }

      const duplicate = await db
        .prepare(
          `SELECT id FROM webhooks WHERE user_id = ? AND discord_webhook_id = ?`,
        )
        .bind(currentUser.id, remoteInfo.id)
        .first<{ id: string }>();

      if (duplicate) {
        return jsonResponse(
          { error: 'Bu Discord webhook zaten hesabınıza eklenmiş.' },
          409,
        );
      }

      const label = (body.label ?? '').trim() || remoteInfo.name || `#${channelName}`;
      const encryptedUrl = await encryptSecret(
        parsed.canonicalUrl,
        env.webhookEncryptionKey,
      );
      const nowIso = new Date().toISOString();
      const id = randomUuid();

      await db
        .prepare(
          `INSERT INTO webhooks
           (id, user_id, label, discord_webhook_id, webhook_url_encrypted, masked_url,
            guild_id, guild_name, channel_id, channel_name, is_active, last_verified_at,
            created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .bind(
          id,
          currentUser.id,
          label.slice(0, 80),
          remoteInfo.id,
          encryptedUrl,
          parsed.maskedUrl,
          remoteInfo.guildId,
          guildName.slice(0, 100),
          remoteInfo.channelId,
          channelName.slice(0, 100),
          nowIso,
          nowIso,
          nowIso,
        )
        .run();

      const created = await db
        .prepare(
          `SELECT id, label, discord_webhook_id, masked_url, guild_id, guild_name,
                  channel_id, channel_name, is_active, last_verified_at, created_at, updated_at
           FROM webhooks WHERE id = ?`,
        )
        .bind(id)
        .first<WebhookRow>();

      return jsonResponse({ webhook: mapWebhookRow(created!) }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Webhook doğrulanamadı veya eklenemedi.';
      await logSystemError(db, 'discord_api', msg, 'Webhook ekleme hatası', currentUser.id, null);
      return jsonResponse({ error: msg }, 400);
    }
  }

  const webhookTestMatch = path.match(/^\/api\/webhooks\/([^/]+)\/test$/);
  if (method === 'POST' && webhookTestMatch) {
    const webhookId = decodeURIComponent(webhookTestMatch[1]);
    const row = await db
      .prepare(`SELECT id, webhook_url_encrypted FROM webhooks WHERE id = ? AND user_id = ?`)
      .bind(webhookId, currentUser.id)
      .first<{ id: string; webhook_url_encrypted: string }>();

    if (!row) {
      return jsonResponse({ error: 'Webhook bulunamadı.' }, 404);
    }

    try {
      const url = await decryptSecret(row.webhook_url_encrypted, env.webhookEncryptionKey);
      const info = await inspectDiscordWebhook(url);
      const nowIso = new Date().toISOString();
      await db
        .prepare(
          `UPDATE webhooks SET last_verified_at = ?, is_active = 1, updated_at = ? WHERE id = ?`,
        )
        .bind(nowIso, nowIso, webhookId)
        .run();

      return jsonResponse({
        ok: true,
        verifiedAt: nowIso,
        discordName: info.name,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Webhook doğrulanamadı.';
      return jsonResponse({ error: msg }, 400);
    }
  }

  const webhookSendTestMatch = path.match(/^\/api\/webhooks\/([^/]+)\/send-test$/);
  if (method === 'POST' && webhookSendTestMatch) {
    const webhookId = decodeURIComponent(webhookSendTestMatch[1]);
    const row = await db
      .prepare(
        `SELECT id, label, guild_id, guild_name, channel_id, channel_name, webhook_url_encrypted, is_active
         FROM webhooks WHERE id = ? AND user_id = ?`,
      )
      .bind(webhookId, currentUser.id)
      .first<{
        id: string;
        label: string;
        guild_id: string;
        guild_name: string;
        channel_id: string;
        channel_name: string;
        webhook_url_encrypted: string;
        is_active: number;
      }>();

    if (!row) {
      return jsonResponse({ error: 'Webhook bulunamadı.' }, 404);
    }
    if (row.is_active !== 1) {
      return jsonResponse({ error: 'Pasif durumdaki webhook üzerinden test mesajı gönderilemez.' }, 400);
    }

    const body = await readJsonBody<{ message?: string }>(request);
    const content =
      (body?.message ?? '').trim() ||
      'RAVİX VAROLSUN ! — Discord Webhook bağlantı test mesajı.';

    if (content.length > 2000) {
      return jsonResponse({ error: 'Test mesajı en fazla 2000 karakter olabilir.' }, 400);
    }

    try {
      const url = await decryptSecret(row.webhook_url_encrypted, env.webhookEncryptionKey);
      const { messageId } = await sendDiscordWebhookMessage(url, content);
      const nowIso = new Date().toISOString();
      await db
        .prepare(`UPDATE webhooks SET last_verified_at = ?, updated_at = ? WHERE id = ?`)
        .bind(nowIso, nowIso, webhookId)
        .run();

      return jsonResponse({
        ok: true,
        messageId,
        sentAt: nowIso,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test mesajı gönderilemedi.';
      await logSystemError(
        db,
        'discord_api',
        msg,
        `Webhook test gönderimi: ${row.label} (${row.id}) · #${row.channel_name}`,
        currentUser.id,
        null,
      );
      return jsonResponse({ error: msg }, 400);
    }
  }

  const webhookIdMatch = path.match(/^\/api\/webhooks\/([^/]+)$/);
  if (method === 'PUT' && webhookIdMatch) {
    const webhookId = decodeURIComponent(webhookIdMatch[1]);
    const existing = await db
      .prepare(`SELECT * FROM webhooks WHERE id = ? AND user_id = ?`)
      .bind(webhookId, currentUser.id)
      .first<WebhookRow>();

    if (!existing) {
      return jsonResponse({ error: 'Webhook bulunamadı.' }, 404);
    }

    const body = await readJsonBody<{
      label?: string;
      channelName?: string;
      isActive?: boolean;
    }>(request);

    const label = (body?.label ?? existing.label).trim().slice(0, 80) || existing.label;
    const channelName =
      (body?.channelName ?? existing.channel_name).trim().replace(/^#/, '').slice(0, 100) ||
      existing.channel_name;
    const isActive =
      typeof body?.isActive === 'boolean' ? (body.isActive ? 1 : 0) : existing.is_active;
    const nowIso = new Date().toISOString();

    await db
      .prepare(
        `UPDATE webhooks
         SET label = ?, channel_name = ?, is_active = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .bind(label, channelName, isActive, nowIso, webhookId, currentUser.id)
      .run();

    if (isActive === 0) {
      await db
        .prepare(
          `UPDATE automations
           SET is_active = 0, is_processing = 0, next_run_at = NULL,
               last_error = 'Bağlı webhook devre dışı bırakıldı.', updated_at = ?
           WHERE webhook_id = ? AND user_id = ?`,
        )
        .bind(nowIso, webhookId, currentUser.id)
        .run();
    }

    const updated = await db
      .prepare(
        `SELECT id, label, discord_webhook_id, masked_url, guild_id, guild_name,
                channel_id, channel_name, is_active, last_verified_at, created_at, updated_at
         FROM webhooks WHERE id = ?`,
      )
      .bind(webhookId)
      .first<WebhookRow>();

    return jsonResponse({ webhook: mapWebhookRow(updated!) });
  }

  if (method === 'DELETE' && webhookIdMatch) {
    const webhookId = decodeURIComponent(webhookIdMatch[1]);
    const nowIso = new Date().toISOString();

    await db
      .prepare(
        `UPDATE automations
         SET is_active = 0, is_processing = 0, next_run_at = NULL,
             webhook_id = NULL, last_error = 'Bağlı webhook silindi.', updated_at = ?
         WHERE webhook_id = ? AND user_id = ?`,
      )
      .bind(nowIso, webhookId, currentUser.id)
      .run();

    const res = await db
      .prepare(`DELETE FROM webhooks WHERE id = ? AND user_id = ?`)
      .bind(webhookId, currentUser.id)
      .run();

    if (res.meta.changes === 0) {
      return jsonResponse({ error: 'Webhook bulunamadı.' }, 404);
    }
    return jsonResponse({ ok: true });
  }

  // 6. Automation CRUD & Control (strictly user-isolated & webhook-enforced)
  if (method === 'GET' && path === '/api/automations') {
    const rows = await db
      .prepare(
        `SELECT a.id, a.user_id, a.name, a.webhook_id, w.label as webhook_label,
                a.guild_id, a.guild_name, a.channel_id, a.channel_name,
                a.message_content, a.interval_minutes, a.is_active, a.last_sent_at,
                a.next_run_at, a.last_error, a.created_at, a.updated_at,
                (SELECT COUNT(*) FROM send_logs l WHERE l.automation_id = a.id AND l.status = 'success') as success_count,
                (SELECT COUNT(*) FROM send_logs l WHERE l.automation_id = a.id AND l.status IN ('failed', 'rate_limited')) as error_count
         FROM automations a
         LEFT JOIN webhooks w ON w.id = a.webhook_id
         WHERE a.user_id = ?
         ORDER BY a.created_at DESC`,
      )
      .bind(currentUser.id)
      .all<AutomationRow>();

    return jsonResponse({ automations: rows.results.map(mapAutomationRow) });
  }

  if (method === 'POST' && path === '/api/automations') {
    const body = await readJsonBody<{
      name?: string;
      webhookId?: string;
      messageContent?: string;
      intervalMinutes?: number;
    }>(request);

    const name = (body?.name ?? '').trim() || 'Discord Otomasyonu';
    const webhookId = (body?.webhookId ?? '').trim();
    const messageContent = (body?.messageContent ?? '').trim();
    const intervalMinutes = Number(body?.intervalMinutes ?? 0);

    if (!webhookId) {
      return jsonResponse({ error: 'Bir Discord webhook bağlantısı seçmelisiniz.' }, 400);
    }
    if (!messageContent || messageContent.length > 2000) {
      return jsonResponse(
        { error: 'Mesaj içeriği 1 ile 2000 karakter arasında olmalıdır.' },
        400,
      );
    }
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 10080) {
      return jsonResponse(
        { error: 'Gönderim aralığı 1 ile 10080 dakika arasında bir tam sayı olmalıdır.' },
        400,
      );
    }

    const webhook = await db
      .prepare(
        `SELECT id, guild_id, guild_name, channel_id, channel_name, is_active
         FROM webhooks WHERE id = ? AND user_id = ?`,
      )
      .bind(webhookId, currentUser.id)
      .first<{
        id: string;
        guild_id: string;
        guild_name: string;
        channel_id: string;
        channel_name: string;
        is_active: number;
      }>();

    if (!webhook || webhook.is_active !== 1) {
      return jsonResponse({ error: 'Seçilen webhook aktif değil veya bulunamadı.' }, 400);
    }

    const rule = await db
      .prepare(
        `SELECT min_interval_minutes, is_restricted FROM channel_rules WHERE channel_id = ?`,
      )
      .bind(webhook.channel_id)
      .first<{ min_interval_minutes: number; is_restricted: number }>();

    if (rule?.is_restricted === 1) {
      return jsonResponse(
        { error: 'Bu kanal yönetici kuralları gereği otomasyon gönderimine kapatılmıştır.' },
        403,
      );
    }

    const minInterval = Math.max(1, rule?.min_interval_minutes ?? 1);
    if (intervalMinutes < minInterval) {
      return jsonResponse(
        { error: `Bu kanal için minimum gönderim aralığı ${minInterval} dakikadır.` },
        400,
      );
    }

    const id = randomUuid();
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO automations
         (id, user_id, name, webhook_id, guild_id, guild_name, channel_id, channel_name,
          message_content, interval_minutes, is_active, is_processing, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      )
      .bind(
        id,
        currentUser.id,
        name.slice(0, 80),
        webhook.id,
        webhook.guild_id,
        webhook.guild_name,
        webhook.channel_id,
        webhook.channel_name,
        messageContent,
        intervalMinutes,
        nowIso,
        nowIso,
      )
      .run();

    const created = await fetchAutomationWithStats(db, id);
    return jsonResponse({ automation: created }, 201);
  }

  const autoIdMatch = path.match(/^\/api\/automations\/([^/]+)$/);
  if (autoIdMatch && method === 'PUT') {
    const automationId = decodeURIComponent(autoIdMatch[1]);
    const existing = await db
      .prepare(`SELECT * FROM automations WHERE id = ? AND user_id = ?`)
      .bind(automationId, currentUser.id)
      .first<AutomationRow>();

    if (!existing) {
      return jsonResponse({ error: 'Otomasyon bulunamadı.' }, 404);
    }

    const body = await readJsonBody<{
      name?: string;
      webhookId?: string;
      messageContent?: string;
      intervalMinutes?: number;
    }>(request);

    const name = (body?.name ?? existing.name).trim() || 'Discord Otomasyonu';
    const webhookId = (body?.webhookId ?? existing.webhook_id ?? '').trim();
    const messageContent = (body?.messageContent ?? existing.message_content).trim();
    const intervalMinutes = Number(body?.intervalMinutes ?? existing.interval_minutes);

    if (!webhookId) {
      return jsonResponse({ error: 'Bir Discord webhook bağlantısı seçmelisiniz.' }, 400);
    }
    if (!messageContent || messageContent.length > 2000) {
      return jsonResponse(
        { error: 'Mesaj içeriği 1 ile 2000 karakter arasında olmalıdır.' },
        400,
      );
    }
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 10080) {
      return jsonResponse(
        { error: 'Gönderim aralığı 1 ile 10080 dakika arasında olmalıdır.' },
        400,
      );
    }

    const webhook = await db
      .prepare(
        `SELECT id, guild_id, guild_name, channel_id, channel_name, is_active
         FROM webhooks WHERE id = ? AND user_id = ?`,
      )
      .bind(webhookId, currentUser.id)
      .first<{
        id: string;
        guild_id: string;
        guild_name: string;
        channel_id: string;
        channel_name: string;
        is_active: number;
      }>();

    if (!webhook || webhook.is_active !== 1) {
      return jsonResponse({ error: 'Seçilen webhook aktif değil veya bulunamadı.' }, 400);
    }

    const rule = await db
      .prepare(
        `SELECT min_interval_minutes, is_restricted FROM channel_rules WHERE channel_id = ?`,
      )
      .bind(webhook.channel_id)
      .first<{ min_interval_minutes: number; is_restricted: number }>();

    if (rule?.is_restricted === 1) {
      return jsonResponse(
        { error: 'Bu kanal yönetici kuralları gereği otomasyon gönderimine kapatılmıştır.' },
        403,
      );
    }

    const minInterval = Math.max(1, rule?.min_interval_minutes ?? 1);
    if (intervalMinutes < minInterval) {
      return jsonResponse(
        { error: `Bu kanal için minimum gönderim aralığı ${minInterval} dakikadır.` },
        400,
      );
    }

    const nowIso = new Date().toISOString();
    const nextRunAt =
      existing.is_active === 1
        ? new Date(Date.now() + intervalMinutes * 60 * 1000).toISOString()
        : existing.next_run_at;

    await db
      .prepare(
        `UPDATE automations
         SET name = ?, webhook_id = ?, guild_id = ?, guild_name = ?, channel_id = ?, channel_name = ?,
             message_content = ?, interval_minutes = ?, next_run_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .bind(
        name.slice(0, 80),
        webhook.id,
        webhook.guild_id,
        webhook.guild_name,
        webhook.channel_id,
        webhook.channel_name,
        messageContent,
        intervalMinutes,
        nextRunAt,
        nowIso,
        automationId,
        currentUser.id,
      )
      .run();

    const updated = await fetchAutomationWithStats(db, automationId);
    return jsonResponse({ automation: updated });
  }

  if (autoIdMatch && method === 'DELETE') {
    const automationId = decodeURIComponent(autoIdMatch[1]);
    const res = await db
      .prepare(`DELETE FROM automations WHERE id = ? AND user_id = ?`)
      .bind(automationId, currentUser.id)
      .run();

    if (res.meta.changes === 0) {
      return jsonResponse({ error: 'Otomasyon bulunamadı.' }, 404);
    }
    return jsonResponse({ ok: true });
  }

  const startMatch = path.match(/^\/api\/automations\/([^/]+)\/start$/);
  if (startMatch && method === 'POST') {
    const automationId = decodeURIComponent(startMatch[1]);
    const existing = await db
      .prepare(`SELECT * FROM automations WHERE id = ? AND user_id = ?`)
      .bind(automationId, currentUser.id)
      .first<AutomationRow>();

    if (!existing) {
      return jsonResponse({ error: 'Otomasyon bulunamadı.' }, 404);
    }
    if (!existing.webhook_id) {
      return jsonResponse(
        { error: 'Otomasyonu başlatmadan önce geçerli bir webhook seçip kaydedin.' },
        400,
      );
    }

    const webhook = await db
      .prepare(`SELECT id, is_active FROM webhooks WHERE id = ? AND user_id = ?`)
      .bind(existing.webhook_id, currentUser.id)
      .first<{ id: string; is_active: number }>();

    if (!webhook || webhook.is_active !== 1) {
      return jsonResponse(
        { error: 'Bağlı webhook pasif veya silinmiş. Lütfen webhook seçiminizi güncelleyin.' },
        400,
      );
    }

    const rule = await db
      .prepare(
        `SELECT min_interval_minutes, is_restricted FROM channel_rules WHERE channel_id = ?`,
      )
      .bind(existing.channel_id)
      .first<{ min_interval_minutes: number; is_restricted: number }>();

    if (rule?.is_restricted === 1) {
      return jsonResponse(
        { error: 'Bu kanal yönetici kuralları gereği otomasyon gönderimine kapatılmıştır.' },
        403,
      );
    }

    const minInterval = Math.max(1, rule?.min_interval_minutes ?? 1);
    if (existing.interval_minutes < minInterval) {
      return jsonResponse(
        {
          error: `Bu kanal için minimum gönderim aralığı ${minInterval} dakikadır. Lütfen aralığı güncelleyin.`,
        },
        400,
      );
    }

    const nowMs = Date.now();
    const lastSentMs = existing.last_sent_at ? Date.parse(existing.last_sent_at) : 0;
    const intervalMs = existing.interval_minutes * 60 * 1000;
    const shouldRunImmediately = !lastSentMs || nowMs - lastSentMs >= intervalMs;
    const nextRunAt = shouldRunImmediately
      ? new Date(nowMs).toISOString()
      : new Date(lastSentMs + intervalMs).toISOString();

    await db
      .prepare(
        `UPDATE automations
         SET is_active = 1, next_run_at = ?, last_error = NULL, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .bind(nextRunAt, new Date(nowMs).toISOString(), automationId, currentUser.id)
      .run();

    if (shouldRunImmediately && ctx.scheduleTrigger) {
      ctx.scheduleTrigger();
    } else if (shouldRunImmediately) {
      await runDueAutomations(db, env);
    }

    const updated = await fetchAutomationWithStats(db, automationId);
    return jsonResponse({ automation: updated });
  }

  const stopMatch = path.match(/^\/api\/automations\/([^/]+)\/stop$/);
  if (stopMatch && method === 'POST') {
    const automationId = decodeURIComponent(stopMatch[1]);
    const nowIso = new Date().toISOString();
    const res = await db
      .prepare(
        `UPDATE automations
         SET is_active = 0, is_processing = 0, next_run_at = NULL, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .bind(nowIso, automationId, currentUser.id)
      .run();

    if (res.meta.changes === 0) {
      return jsonResponse({ error: 'Otomasyon bulunamadı.' }, 404);
    }

    const updated = await fetchAutomationWithStats(db, automationId);
    return jsonResponse({ automation: updated });
  }

  // 7. Send History Logs (strictly user-isolated)
  if (method === 'GET' && path === '/api/logs') {
    const automationIdFilter = requestUrl.searchParams.get('automationId');
    const statusFilter = requestUrl.searchParams.get('status');

    let sql = `SELECT l.id, l.automation_id, a.name as automation_name, l.guild_id, l.guild_name,
                      l.channel_id, l.channel_name, l.message_preview, l.status,
                      l.discord_message_id, l.error_message, l.created_at
               FROM send_logs l
               LEFT JOIN automations a ON a.id = l.automation_id
               WHERE l.user_id = ?`;
    const bindings: unknown[] = [currentUser.id];

    if (automationIdFilter) {
      sql += ` AND l.automation_id = ?`;
      bindings.push(automationIdFilter);
    }
    if (statusFilter && ['success', 'failed', 'rate_limited'].includes(statusFilter)) {
      sql += ` AND l.status = ?`;
      bindings.push(statusFilter);
    }
    sql += ` ORDER BY l.created_at DESC LIMIT 100`;

    const rows = await db
      .prepare(sql)
      .bind(...bindings)
      .all<{
        id: string;
        automation_id: string;
        automation_name: string | null;
        guild_id: string;
        guild_name: string;
        channel_id: string;
        channel_name: string;
        message_preview: string;
        status: 'success' | 'failed' | 'rate_limited';
        discord_message_id: string | null;
        error_message: string | null;
        created_at: string;
      }>();

    const logs: SendLogItem[] = rows.results.map((r) => ({
      id: r.id,
      automationId: r.automation_id,
      automationName: r.automation_name ?? 'Silinmiş Otomasyon',
      guildId: r.guild_id,
      guildName: r.guild_name,
      channelId: r.channel_id,
      channelName: r.channel_name,
      messagePreview: r.message_preview,
      status: r.status,
      discordMessageId: r.discord_message_id,
      errorMessage: r.error_message,
      createdAt: r.created_at,
    }));

    return jsonResponse({ logs });
  }

  // 8. Admin Routes (strictly admin role enforced on server)
  if (path.startsWith('/api/admin/')) {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Bu işlem için yönetici yetkisi gerekiyor.' }, 403);
    }

    if (method === 'GET' && path === '/api/admin/users') {
      const rows = await db
        .prepare(
          `SELECT u.id, u.email, u.role, u.is_blocked, u.created_at,
                  dc.discord_username,
                  (SELECT COUNT(*) FROM automations a WHERE a.user_id = u.id) as automation_count,
                  (SELECT COUNT(*) FROM automations a WHERE a.user_id = u.id AND a.is_active = 1) as active_automation_count,
                  (SELECT COUNT(*) FROM webhooks w WHERE w.user_id = u.id) as webhook_count
           FROM users u
           LEFT JOIN discord_connections dc ON dc.user_id = u.id
           ORDER BY u.created_at DESC`,
        )
        .all<{
          id: string;
          email: string;
          role: 'user' | 'admin';
          is_blocked: number;
          created_at: string;
          discord_username: string | null;
          automation_count: number;
          active_automation_count: number;
          webhook_count: number;
        }>();

      const users: AdminUserItem[] = rows.results.map((u) => ({
        id: u.id,
        email: u.email,
        role: u.role,
        isBlocked: u.is_blocked === 1,
        createdAt: u.created_at,
        automationCount: Number(u.automation_count ?? 0),
        activeAutomationCount: Number(u.active_automation_count ?? 0),
        webhookCount: Number(u.webhook_count ?? 0),
        discordConnected: Boolean(u.discord_username),
        discordUsername: u.discord_username,
      }));

      return jsonResponse({ users });
    }

    const blockMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/block$/);
    if (method === 'POST' && blockMatch) {
      const targetUserId = decodeURIComponent(blockMatch[1]);
      if (targetUserId === currentUser.id) {
        return jsonResponse({ error: 'Kendi yönetici hesabınızı engelleyemezsiniz.' }, 400);
      }

      const body = await readJsonBody<{ blocked?: boolean }>(request);
      const blocked = Boolean(body?.blocked);

      const res = await db
        .prepare(`UPDATE users SET is_blocked = ? WHERE id = ?`)
        .bind(blocked ? 1 : 0, targetUserId)
        .run();

      if (res.meta.changes === 0) {
        return jsonResponse({ error: 'Kullanıcı bulunamadı.' }, 404);
      }

      if (blocked) {
        await db.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetUserId).run();
        await db
          .prepare(
            `UPDATE automations SET is_active = 0, is_processing = 0, next_run_at = NULL, updated_at = ?
             WHERE user_id = ?`,
          )
          .bind(new Date().toISOString(), targetUserId)
          .run();
      }

      return jsonResponse({ ok: true, blocked });
    }

    if (method === 'GET' && path === '/api/admin/automations') {
      const rows = await db
        .prepare(
          `SELECT a.*, u.email as user_email, w.label as webhook_label,
                  (SELECT COUNT(*) FROM send_logs l WHERE l.automation_id = a.id AND l.status = 'success') as success_count,
                  (SELECT COUNT(*) FROM send_logs l WHERE l.automation_id = a.id AND l.status IN ('failed', 'rate_limited')) as error_count
           FROM automations a
           INNER JOIN users u ON u.id = a.user_id
           LEFT JOIN webhooks w ON w.id = a.webhook_id
           ORDER BY a.is_active DESC, a.updated_at DESC
           LIMIT 200`,
        )
        .all<AutomationRow & { user_email: string }>();

      const automations: AdminAutomationItem[] = rows.results.map((r) => ({
        ...mapAutomationRow(r),
        userEmail: r.user_email,
      }));

      return jsonResponse({ automations });
    }

    const adminStopMatch = path.match(/^\/api\/admin\/automations\/([^/]+)\/stop$/);
    if (method === 'POST' && adminStopMatch) {
      const automationId = decodeURIComponent(adminStopMatch[1]);
      await db
        .prepare(
          `UPDATE automations SET is_active = 0, is_processing = 0, next_run_at = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .bind(new Date().toISOString(), automationId)
        .run();
      return jsonResponse({ ok: true });
    }

    if (method === 'GET' && path === '/api/admin/logs') {
      const statusFilter = requestUrl.searchParams.get('status');
      let sql = `SELECT l.id, l.automation_id, a.name as automation_name, u.email as user_email,
                        l.guild_id, l.guild_name, l.channel_id, l.channel_name,
                        l.message_preview, l.status, l.discord_message_id, l.error_message, l.created_at
                 FROM send_logs l
                 LEFT JOIN automations a ON a.id = l.automation_id
                 LEFT JOIN users u ON u.id = l.user_id`;
      const bindings: unknown[] = [];
      if (statusFilter && ['success', 'failed', 'rate_limited'].includes(statusFilter)) {
        sql += ` WHERE l.status = ?`;
        bindings.push(statusFilter);
      }
      sql += ` ORDER BY l.created_at DESC LIMIT 150`;

      const rows = await db
        .prepare(sql)
        .bind(...bindings)
        .all<{
          id: string;
          automation_id: string;
          automation_name: string | null;
          user_email: string | null;
          guild_id: string;
          guild_name: string;
          channel_id: string;
          channel_name: string;
          message_preview: string;
          status: 'success' | 'failed' | 'rate_limited';
          discord_message_id: string | null;
          error_message: string | null;
          created_at: string;
        }>();

      const logs: SendLogItem[] = rows.results.map((r) => ({
        id: r.id,
        automationId: r.automation_id,
        automationName: r.automation_name ?? 'Silinmiş Otomasyon',
        userEmail: r.user_email ?? 'Bilinmeyen',
        guildId: r.guild_id,
        guildName: r.guild_name,
        channelId: r.channel_id,
        channelName: r.channel_name,
        messagePreview: r.message_preview,
        status: r.status,
        discordMessageId: r.discord_message_id,
        errorMessage: r.error_message,
        createdAt: r.created_at,
      }));

      return jsonResponse({ logs });
    }

    if (method === 'GET' && path === '/api/admin/errors') {
      const rows = await db
        .prepare(
          `SELECT id, source, user_id, automation_id, message, details, created_at
           FROM system_errors
           ORDER BY created_at DESC
           LIMIT 100`,
        )
        .all<{
          id: string;
          source: string;
          user_id: string | null;
          automation_id: string | null;
          message: string;
          details: string | null;
          created_at: string;
        }>();

      const errors: SystemErrorItem[] = rows.results.map((e) => ({
        id: e.id,
        source: e.source,
        userId: e.user_id,
        automationId: e.automation_id,
        message: e.message,
        details: e.details,
        createdAt: e.created_at,
      }));

      return jsonResponse({ errors });
    }

    if (method === 'GET' && path === '/api/admin/channel-rules') {
      const rows = await db
        .prepare(`SELECT * FROM channel_rules ORDER BY updated_at DESC`)
        .all<{
          channel_id: string;
          guild_id: string;
          min_interval_minutes: number;
          max_messages_per_hour: number;
          is_restricted: number;
          updated_at: string;
        }>();

      const rules: ChannelRuleItem[] = rows.results.map((r) => ({
        channelId: r.channel_id,
        guildId: r.guild_id,
        minIntervalMinutes: r.min_interval_minutes,
        maxMessagesPerHour: r.max_messages_per_hour,
        isRestricted: r.is_restricted === 1,
        updatedAt: r.updated_at,
      }));

      return jsonResponse({ rules });
    }

    const ruleMatch = path.match(/^\/api\/admin\/channel-rules\/([^/]+)$/);
    if (method === 'PUT' && ruleMatch) {
      const channelId = decodeURIComponent(ruleMatch[1]);
      const body = await readJsonBody<{
        guildId?: string;
        minIntervalMinutes?: number;
        maxMessagesPerHour?: number;
        isRestricted?: boolean;
      }>(request);

      const guildId = (body?.guildId ?? '').trim();
      const minInterval = Math.max(1, Math.min(1440, Number(body?.minIntervalMinutes ?? 1)));
      const maxPerHour = Math.max(1, Math.min(120, Number(body?.maxMessagesPerHour ?? 20)));
      const isRestricted = body?.isRestricted ? 1 : 0;

      if (!guildId) {
        return jsonResponse({ error: 'Sunucu kimliği (guildId) gereklidir.' }, 400);
      }

      const nowIso = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO channel_rules
           (channel_id, guild_id, min_interval_minutes, max_messages_per_hour, is_restricted, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(channel_id) DO UPDATE SET
             guild_id = excluded.guild_id,
             min_interval_minutes = excluded.min_interval_minutes,
             max_messages_per_hour = excluded.max_messages_per_hour,
             is_restricted = excluded.is_restricted,
             updated_at = excluded.updated_at`,
        )
        .bind(channelId, guildId, minInterval, maxPerHour, isRestricted, nowIso)
        .run();

      if (isRestricted === 1) {
        await db
          .prepare(
            `UPDATE automations SET is_active = 0, next_run_at = NULL, last_error = ?, updated_at = ?
             WHERE channel_id = ?`,
          )
          .bind('Kanal yönetici tarafından kısıtlandı.', nowIso, channelId)
          .run();
      }

      return jsonResponse({ ok: true });
    }
  }

  return jsonResponse({ error: 'İstenen API uç noktası bulunamadı.' }, 404);
}
