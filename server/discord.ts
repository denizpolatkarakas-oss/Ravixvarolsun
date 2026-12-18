import type { D1DatabaseLike } from './db.ts';
import type { DiscordChannelOption, DiscordGuildOption } from '../shared/types.ts';

const DISCORD_API_BASE = 'https://discord.com/api/v10';

const PERM_ADMINISTRATOR = 1n << 3n;
const PERM_MANAGE_CHANNELS = 1n << 4n;
const PERM_MANAGE_GUILD = 1n << 5n;
const PERM_VIEW_CHANNEL = 1n << 10n;
const PERM_SEND_MESSAGES = 1n << 11n;
const PERM_MANAGE_WEBHOOKS = 1n << 29n;

const ALLOWED_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

export interface DiscordEnvConfig {
  discordClientId?: string;
  discordClientSecret?: string;
  discordBotToken?: string;
}

interface RawDiscordGuild {
  id: string;
  name: string;
  icon: string | null;
  owner?: boolean;
  permissions?: string;
}

interface RawDiscordOverwrite {
  id: string;
  type: number; // 0 = role, 1 = member
  allow: string;
  deny: string;
}

interface RawDiscordChannel {
  id: string;
  name: string;
  type: number;
  parent_id?: string | null;
  rate_limit_per_user?: number;
  permission_overwrites?: RawDiscordOverwrite[];
}

interface RawDiscordRole {
  id: string;
  permissions: string;
}

interface RawDiscordMember {
  roles: string[];
}

interface RawDiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

interface RawDiscordWebhook {
  id: string;
  type: number;
  guild_id?: string | null;
  channel_id?: string | null;
  name?: string | null;
}

export class DiscordApiError extends Error {
  status: number;
  retryAfterSeconds?: number;

  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function parseAndValidateDiscordWebhookUrl(rawUrl: string): {
  webhookId: string;
  webhookToken: string;
  canonicalUrl: string;
  maskedUrl: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Geçerli bir Discord Webhook adresi giriniz.');
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      'Yalnızca resmî Discord Webhook adresleri (https://discord.com/api/webhooks/...) kabul edilir.',
    );
  }

  const match = parsed.pathname.match(/^\/api\/webhooks\/(\d{15,25})\/([A-Za-z0-9._-]{20,140})\/?$/);
  if (!match) {
    throw new Error(
      'Webhook adresi beklenen biçimde değil. Örnek: https://discord.com/api/webhooks/<id>/<token>',
    );
  }

  const webhookId = match[1];
  const webhookToken = match[2];
  const canonicalUrl = `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`;
  const maskedUrl = `https://discord.com/api/webhooks/${webhookId}/••••${webhookToken.slice(-4)}`;

  return { webhookId, webhookToken, canonicalUrl, maskedUrl };
}

async function discordFetch<T>(url: string, authHeader?: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  if (authHeader) {
    headers['Authorization'] = authHeader;
  }

  const response = await fetch(url, {
    ...init,
    headers,
  });

  if (response.status === 429) {
    let retryAfter = 5;
    try {
      const body = (await response.json()) as { retry_after?: number };
      if (typeof body.retry_after === 'number' && body.retry_after > 0) {
        retryAfter = Math.ceil(body.retry_after);
      }
    } catch {
      const header = response.headers.get('Retry-After');
      if (header && !Number.isNaN(Number(header))) {
        retryAfter = Math.ceil(Number(header));
      }
    }
    throw new DiscordApiError(
      `Discord hız sınırına takıldı (${retryAfter} saniye sonra tekrar denenebilir).`,
      429,
      retryAfter,
    );
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errObj = parsed as { message?: string; code?: number } | null;
    const msg = errObj?.message || `Discord API hatası (HTTP ${response.status})`;
    throw new DiscordApiError(msg, response.status);
  }

  return parsed as T;
}

export async function inspectDiscordWebhook(canonicalUrl: string): Promise<{
  id: string;
  name: string;
  guildId: string;
  channelId: string;
}> {
  const info = await discordFetch<RawDiscordWebhook>(canonicalUrl);
  if (!info.id || !info.channel_id || !info.guild_id) {
    throw new Error('Bu webhook bir Discord sunucu kanalına bağlı görünmüyor.');
  }
  return {
    id: info.id,
    name: info.name?.trim() || 'Discord Webhook',
    guildId: info.guild_id,
    channelId: info.channel_id,
  };
}

export async function sendDiscordWebhookMessage(
  canonicalUrl: string,
  content: string,
): Promise<{ messageId: string }> {
  const res = await discordFetch<{ id?: string }>(`${canonicalUrl}?wait=true`, undefined, {
    method: 'POST',
    body: JSON.stringify({
      content,
      allowed_mentions: { parse: [] },
    }),
  });

  return { messageId: res?.id ?? 'webhook_sent' };
}

export async function exchangeDiscordCode(
  code: string,
  redirectUri: string,
  env: DiscordEnvConfig,
): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}> {
  if (!env.discordClientId || !env.discordClientSecret) {
    throw new Error('DISCORD_CLIENT_ID veya DISCORD_CLIENT_SECRET yapılandırılmamış.');
  }

  const resp = await fetch(`${DISCORD_API_BASE}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      client_id: env.discordClientId,
      client_secret: env.discordClientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
  });

  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Discord OAuth2 token değişimi başarısız oldu.');
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: data.expires_in,
  };
}

export async function refreshDiscordUserToken(
  db: D1DatabaseLike,
  userId: string,
  refreshToken: string,
  env: DiscordEnvConfig,
): Promise<string | null> {
  if (!env.discordClientId || !env.discordClientSecret || !refreshToken) {
    return null;
  }
  const resp = await fetch(`${DISCORD_API_BASE}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      client_id: env.discordClientId,
      client_secret: env.discordClientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });
  if (!resp.ok) return null;

  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) return null;

  const expiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000).toISOString()
    : null;

  await db
    .prepare(
      `UPDATE discord_connections
       SET access_token = ?, refresh_token = COALESCE(?, refresh_token), token_expires_at = ?
       WHERE user_id = ?`,
    )
    .bind(data.access_token, data.refresh_token ?? null, expiresAt, userId)
    .run();

  return data.access_token;
}

export async function fetchDiscordCurrentUser(accessToken: string): Promise<RawDiscordUser> {
  return discordFetch<RawDiscordUser>(`${DISCORD_API_BASE}/users/@me`, `Bearer ${accessToken}`);
}

export async function getValidUserAccessToken(
  db: D1DatabaseLike,
  userId: string,
  env: DiscordEnvConfig,
): Promise<string | null> {
  const conn = await db
    .prepare(
      `SELECT access_token, refresh_token, token_expires_at
       FROM discord_connections WHERE user_id = ?`,
    )
    .bind(userId)
    .first<{
      access_token: string;
      refresh_token: string | null;
      token_expires_at: string | null;
    }>();

  if (!conn) return null;

  if (conn.token_expires_at && Date.parse(conn.token_expires_at) <= Date.now() + 60_000) {
    if (conn.refresh_token) {
      const refreshed = await refreshDiscordUserToken(db, userId, conn.refresh_token, env);
      if (refreshed) return refreshed;
    }
  }
  return conn.access_token;
}

export async function fetchUserDiscordGuilds(
  db: D1DatabaseLike,
  userId: string,
  env: DiscordEnvConfig,
): Promise<RawDiscordGuild[]> {
  const userToken = await getValidUserAccessToken(db, userId, env);
  if (!userToken) {
    throw new Error('Önce Discord hesabınızı bağlamanız gerekiyor.');
  }
  return discordFetch<RawDiscordGuild[]>(
    `${DISCORD_API_BASE}/users/@me/guilds`,
    `Bearer ${userToken}`,
  );
}

export function userHasGuildWebhookAccess(guild: RawDiscordGuild): boolean {
  if (guild.owner) return true;
  const perms = BigInt(guild.permissions || '0');
  return (
    (perms & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR ||
    (perms & PERM_MANAGE_GUILD) === PERM_MANAGE_GUILD ||
    (perms & PERM_MANAGE_CHANNELS) === PERM_MANAGE_CHANNELS ||
    (perms & PERM_MANAGE_WEBHOOKS) === PERM_MANAGE_WEBHOOKS
  );
}

export async function listSelectableGuildsForUser(
  db: D1DatabaseLike,
  userId: string,
  env: DiscordEnvConfig,
): Promise<DiscordGuildOption[]> {
  const userGuilds = await fetchUserDiscordGuilds(db, userId, env);

  const botGuildIds = new Set<string>();
  if (env.discordBotToken) {
    try {
      const botGuilds = await discordFetch<RawDiscordGuild[]>(
        `${DISCORD_API_BASE}/users/@me/guilds`,
        `Bot ${env.discordBotToken}`,
      );
      for (const bg of botGuilds) botGuildIds.add(bg.id);
    } catch {
      // Bot token optional when operating strictly via webhooks
    }
  }

  const webhookCountsRes = await db
    .prepare(
      `SELECT guild_id, COUNT(*) as cnt
       FROM webhooks
       WHERE user_id = ? AND is_active = 1
       GROUP BY guild_id`,
    )
    .bind(userId)
    .all<{ guild_id: string; cnt: number }>();

  const webhookCountMap = new Map(
    webhookCountsRes.results.map((r) => [r.guild_id, Number(r.cnt ?? 0)]),
  );

  return userGuilds.map((guild) => {
    const botPresent = botGuildIds.has(guild.id);
    const hasManageAccess = userHasGuildWebhookAccess(guild);
    const webhookCount = webhookCountMap.get(guild.id) ?? 0;
    const selectable = hasManageAccess || webhookCount > 0;

    return {
      id: guild.id,
      name: guild.name,
      icon: guild.icon,
      botPresent,
      hasManageAccess,
      webhookCount,
      selectable,
      reason: !selectable
        ? 'Bu sunucuda kanal veya webhook yönetim izniniz yok'
        : undefined,
    };
  });
}

function computeBotChannelPermissions(
  guildId: string,
  botUserId: string,
  botMemberRoleIds: string[],
  guildRoles: RawDiscordRole[],
  overwrites: RawDiscordOverwrite[],
): bigint {
  const roleMap = new Map<string, bigint>();
  for (const r of guildRoles) {
    roleMap.set(r.id, BigInt(r.permissions || '0'));
  }

  let permissions = roleMap.get(guildId) ?? 0n;
  for (const roleId of botMemberRoleIds) {
    permissions |= roleMap.get(roleId) ?? 0n;
  }

  if ((permissions & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR) {
    return PERM_ADMINISTRATOR | PERM_VIEW_CHANNEL | PERM_SEND_MESSAGES;
  }

  const everyoneOw = overwrites.find((o) => o.id === guildId);
  if (everyoneOw) {
    permissions &= ~BigInt(everyoneOw.deny || '0');
    permissions |= BigInt(everyoneOw.allow || '0');
  }

  let roleAllow = 0n;
  let roleDeny = 0n;
  for (const roleId of botMemberRoleIds) {
    const ow = overwrites.find((o) => o.type === 0 && o.id === roleId);
    if (ow) {
      roleAllow |= BigInt(ow.allow || '0');
      roleDeny |= BigInt(ow.deny || '0');
    }
  }
  permissions &= ~roleDeny;
  permissions |= roleAllow;

  const memberOw = overwrites.find((o) => o.type === 1 && o.id === botUserId);
  if (memberOw) {
    permissions &= ~BigInt(memberOw.deny || '0');
    permissions |= BigInt(memberOw.allow || '0');
  }

  return permissions;
}

export async function resolveBotChannelName(
  guildId: string,
  channelId: string,
  env: DiscordEnvConfig,
): Promise<string | null> {
  if (!env.discordBotToken) return null;
  try {
    const channels = await discordFetch<RawDiscordChannel[]>(
      `${DISCORD_API_BASE}/guilds/${guildId}/channels`,
      `Bot ${env.discordBotToken}`,
    );
    const ch = channels.find((c) => c.id === channelId);
    return ch?.name ?? null;
  } catch {
    return null;
  }
}

export async function listSelectableChannelsForGuild(
  db: D1DatabaseLike,
  userId: string,
  guildId: string,
  env: DiscordEnvConfig,
): Promise<DiscordChannelOption[]> {
  const guilds = await listSelectableGuildsForUser(db, userId, env);
  const targetGuild = guilds.find((g) => g.id === guildId);
  if (!targetGuild) {
    throw new Error('Bu sunucuya erişim yetkiniz bulunmuyor.');
  }
  if (!targetGuild.selectable) {
    throw new Error(targetGuild.reason || 'Bu sunucuda kanal seçme izniniz bulunmuyor.');
  }

  const rulesRes = await db
    .prepare(
      `SELECT channel_id, min_interval_minutes, max_messages_per_hour, is_restricted
       FROM channel_rules WHERE guild_id = ?`,
    )
    .bind(guildId)
    .all<{
      channel_id: string;
      min_interval_minutes: number;
      max_messages_per_hour: number;
      is_restricted: number;
    }>();
  const rulesByChannel = new Map(rulesRes.results.map((r) => [r.channel_id, r]));

  const webhooksRes = await db
    .prepare(
      `SELECT channel_id, channel_name, is_active
       FROM webhooks
       WHERE user_id = ? AND guild_id = ? AND is_active = 1`,
    )
    .bind(userId, guildId)
    .all<{ channel_id: string; channel_name: string; is_active: number }>();

  const webhookChannels = new Map<string, string>();
  for (const w of webhooksRes.results) {
    webhookChannels.set(w.channel_id, w.channel_name);
  }

  // If bot token is present and bot is in the guild, inspect all guild channels with Discord Bot API
  if (env.discordBotToken && targetGuild.botPresent) {
    const botAuth = `Bot ${env.discordBotToken}`;
    const [botUser, roles, channels] = await Promise.all([
      discordFetch<RawDiscordUser>(`${DISCORD_API_BASE}/users/@me`, botAuth),
      discordFetch<RawDiscordRole[]>(`${DISCORD_API_BASE}/guilds/${guildId}/roles`, botAuth),
      discordFetch<RawDiscordChannel[]>(`${DISCORD_API_BASE}/guilds/${guildId}/channels`, botAuth),
    ]);

    const botMember = await discordFetch<RawDiscordMember>(
      `${DISCORD_API_BASE}/guilds/${guildId}/members/${botUser.id}`,
      botAuth,
    );

    const categories = new Map<string, string>();
    for (const ch of channels) {
      if (ch.type === 4) {
        categories.set(ch.id, ch.name);
      }
    }

    const textChannels = channels.filter((ch) => ch.type === 0 || ch.type === 5);

    return textChannels.map((ch) => {
      const perms = computeBotChannelPermissions(
        guildId,
        botUser.id,
        botMember.roles || [],
        roles,
        ch.permission_overwrites || [],
      );

      const hasAdmin = (perms & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR;
      const canView = hasAdmin || (perms & PERM_VIEW_CHANNEL) === PERM_VIEW_CHANNEL;
      const hasWebhook = webhookChannels.has(ch.id);

      const rule = rulesByChannel.get(ch.id);
      const isRestricted = rule?.is_restricted === 1;
      const slowmodeMinutes = ch.rate_limit_per_user
        ? Math.ceil(ch.rate_limit_per_user / 60)
        : 1;
      const effectiveMinInterval = Math.max(1, slowmodeMinutes, rule?.min_interval_minutes ?? 1);

      let reason: string | undefined;
      if (!canView) {
        reason = 'Kanal erişim izni yok';
      } else if (isRestricted) {
        reason = 'Kanal yönetici tarafından otomasyona kapatılmış';
      } else if (!hasWebhook) {
        reason = 'Bu kanal için webhook eklenmemiş';
      }

      return {
        id: ch.id,
        name: ch.name,
        type: ch.type,
        parentName: ch.parent_id ? categories.get(ch.parent_id) ?? null : null,
        rateLimitPerUser: ch.rate_limit_per_user ?? 0,
        canSend: hasWebhook,
        hasWebhook,
        selectable: canView && hasWebhook && !isRestricted,
        reason,
        ruleMinIntervalMinutes: effectiveMinInterval,
        ruleMaxPerHour: rule?.max_messages_per_hour ?? 20,
        ruleRestricted: isRestricted,
      };
    });
  }

  // Otherwise return channels backed by the user's verified Discord webhooks for this guild
  const out: DiscordChannelOption[] = [];
  for (const [chId, chName] of webhookChannels.entries()) {
    const rule = rulesByChannel.get(chId);
    const isRestricted = rule?.is_restricted === 1;
    out.push({
      id: chId,
      name: chName,
      type: 0,
      parentName: null,
      rateLimitPerUser: 0,
      canSend: true,
      hasWebhook: true,
      selectable: !isRestricted,
      reason: isRestricted ? 'Kanal yönetici tarafından otomasyona kapatılmış' : undefined,
      ruleMinIntervalMinutes: Math.max(1, rule?.min_interval_minutes ?? 1),
      ruleMaxPerHour: rule?.max_messages_per_hour ?? 20,
      ruleRestricted: isRestricted,
    });
  }
  return out;
}
