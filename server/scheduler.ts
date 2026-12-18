import type { D1DatabaseLike } from './db.ts';
import { decryptSecret, randomUuid } from './crypto.ts';
import {
  DiscordApiError,
  sendDiscordWebhookMessage,
  type DiscordEnvConfig,
} from './discord.ts';

export interface SchedulerEnvConfig extends DiscordEnvConfig {
  webhookEncryptionKey?: string;
}

interface DueAutomationRow {
  id: string;
  user_id: string;
  name: string;
  webhook_id: string | null;
  guild_id: string;
  guild_name: string;
  channel_id: string;
  channel_name: string;
  message_content: string;
  interval_minutes: number;
  next_run_at: string;
  last_dispatched_slot: string | null;
}

export async function logSystemError(
  db: D1DatabaseLike,
  source: string,
  message: string,
  details?: string | null,
  userId?: string | null,
  automationId?: string | null,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO system_errors (id, source, user_id, automation_id, message, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        randomUuid(),
        source,
        userId ?? null,
        automationId ?? null,
        message.slice(0, 500),
        details ? details.slice(0, 2000) : null,
        new Date().toISOString(),
      )
      .run();
  } catch (err) {
    console.error('Sistem hata kaydı yazılamadı:', err);
  }
}

function makePreview(content: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  return normalized.length > 140 ? `${normalized.slice(0, 137)}...` : normalized;
}

export async function runDueAutomations(
  db: D1DatabaseLike,
  env: SchedulerEnvConfig,
): Promise<{ processed: number; sent: number; failed: number }> {
  const nowIso = new Date().toISOString();

  // Clear stale locks older than 5 minutes in case a worker crashed mid-flight
  const staleCutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  await db
    .prepare(
      `UPDATE automations
       SET is_processing = 0
       WHERE is_processing = 1 AND updated_at < ?`,
    )
    .bind(staleCutoff)
    .run();

  const dueResult = await db
    .prepare(
      `SELECT a.id, a.user_id, a.name, a.webhook_id, a.guild_id, a.guild_name, a.channel_id,
              a.channel_name, a.message_content, a.interval_minutes, a.next_run_at,
              a.last_dispatched_slot
       FROM automations a
       INNER JOIN users u ON u.id = a.user_id
       WHERE a.is_active = 1
         AND a.is_processing = 0
         AND u.is_blocked = 0
         AND a.next_run_at IS NOT NULL
         AND a.next_run_at <= ?
       ORDER BY a.next_run_at ASC
       LIMIT 25`,
    )
    .bind(nowIso)
    .all<DueAutomationRow>();

  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const item of dueResult.results) {
    const claimNow = new Date().toISOString();
    const claim = await db
      .prepare(
        `UPDATE automations
         SET is_processing = 1, updated_at = ?
         WHERE id = ? AND is_active = 1 AND is_processing = 0 AND next_run_at = ?`,
      )
      .bind(claimNow, item.id, item.next_run_at)
      .run();

    if (claim.meta.changes !== 1) {
      continue;
    }

    processed += 1;
    const slotKey = `${item.id}:${item.next_run_at}`;
    const nextIntervalMs = Math.max(1, item.interval_minutes) * 60 * 1000;
    const scheduledBase = Date.parse(item.next_run_at);
    const candidate = Number.isFinite(scheduledBase)
      ? scheduledBase + nextIntervalMs
      : Date.now() + nextIntervalMs;
    const minFuture = Date.now() + Math.max(10_000, nextIntervalMs - 2_000);
    let nextRunIso = new Date(candidate > Date.now() + 5_000 ? candidate : minFuture).toISOString();

    try {
      // 1. Duplicate dispatch guard
      if (item.last_dispatched_slot === slotKey) {
        await db
          .prepare(
            `UPDATE automations SET is_processing = 0, next_run_at = ?, updated_at = ? WHERE id = ?`,
          )
          .bind(nextRunIso, new Date().toISOString(), item.id)
          .run();
        continue;
      }

      const existingLog = await db
        .prepare(`SELECT id FROM send_logs WHERE idempotency_key = ?`)
        .bind(slotKey)
        .first<{ id: string }>();

      if (existingLog) {
        await db
          .prepare(
            `UPDATE automations SET is_processing = 0, next_run_at = ?, updated_at = ? WHERE id = ?`,
          )
          .bind(nextRunIso, new Date().toISOString(), item.id)
          .run();
        continue;
      }

      // 2. Verify configured webhook exists, belongs to user, and is active
      if (!item.webhook_id) {
        throw new Error('Bu otomasyona tanımlı bir webhook bağlantısı bulunmuyor.');
      }

      const webhookRow = await db
        .prepare(
          `SELECT id, webhook_url_encrypted, is_active
           FROM webhooks
           WHERE id = ? AND user_id = ?`,
        )
        .bind(item.webhook_id, item.user_id)
        .first<{ id: string; webhook_url_encrypted: string; is_active: number }>();

      if (!webhookRow || webhookRow.is_active !== 1) {
        throw new Error('Bağlı Discord webhook pasif durumda veya silinmiş.');
      }

      const webhookUrl = await decryptSecret(
        webhookRow.webhook_url_encrypted,
        env.webhookEncryptionKey,
      );

      // 3. Enforce channel rules & hourly cap
      const rule = await db
        .prepare(
          `SELECT min_interval_minutes, max_messages_per_hour, is_restricted
           FROM channel_rules WHERE channel_id = ?`,
        )
        .bind(item.channel_id)
        .first<{
          min_interval_minutes: number;
          max_messages_per_hour: number;
          is_restricted: number;
        }>();

      if (rule?.is_restricted === 1) {
        throw new Error('Bu kanal yönetici kuralları gereği otomasyon gönderimine kapatılmıştır.');
      }

      const hourAgoIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const hourlyCountRow = await db
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM send_logs
           WHERE channel_id = ? AND status = 'success' AND created_at >= ?`,
        )
        .bind(item.channel_id, hourAgoIso)
        .first<{ cnt: number }>();

      const maxPerHour = rule?.max_messages_per_hour ?? 20;
      if ((hourlyCountRow?.cnt ?? 0) >= maxPerHour) {
        const errMsg = `Kanal saatlik gönderim sınırına (${maxPerHour} mesaj/saat) ulaşıldı.`;
        const delayMs = Math.max(nextIntervalMs, 10 * 60 * 1000);
        nextRunIso = new Date(Date.now() + delayMs).toISOString();

        await db
          .prepare(
            `INSERT INTO send_logs
             (id, automation_id, user_id, guild_id, guild_name, channel_id, channel_name,
              message_preview, idempotency_key, status, discord_message_id, error_message, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'rate_limited', NULL, ?, ?)`,
          )
          .bind(
            randomUuid(),
            item.id,
            item.user_id,
            item.guild_id,
            item.guild_name,
            item.channel_id,
            item.channel_name,
            makePreview(item.message_content),
            slotKey,
            errMsg,
            new Date().toISOString(),
          )
          .run();

        await db
          .prepare(
            `UPDATE automations
             SET is_processing = 0, last_error = ?, last_dispatched_slot = ?, next_run_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(errMsg, slotKey, nextRunIso, new Date().toISOString(), item.id)
          .run();

        failed += 1;
        continue;
      }

      // 4. Send message strictly via user's configured Discord Webhook
      const { messageId } = await sendDiscordWebhookMessage(
        webhookUrl,
        item.message_content,
      );

      const sentAt = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO send_logs
           (id, automation_id, user_id, guild_id, guild_name, channel_id, channel_name,
            message_preview, idempotency_key, status, discord_message_id, error_message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', ?, NULL, ?)`,
        )
        .bind(
          randomUuid(),
          item.id,
          item.user_id,
          item.guild_id,
          item.guild_name,
          item.channel_id,
          item.channel_name,
          makePreview(item.message_content),
          slotKey,
          messageId,
          sentAt,
        )
        .run();

      await db
        .prepare(
          `UPDATE automations
           SET is_processing = 0,
               last_sent_at = ?,
               next_run_at = ?,
               last_error = NULL,
               last_dispatched_slot = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .bind(sentAt, nextRunIso, slotKey, sentAt, item.id)
        .run();

      sent += 1;
    } catch (err) {
      const isRateLimit = err instanceof DiscordApiError && err.status === 429;
      const errMsg = err instanceof Error ? err.message : 'Bilinmeyen gönderim hatası';
      const nowStr = new Date().toISOString();

      if (err instanceof DiscordApiError && err.retryAfterSeconds) {
        nextRunIso = new Date(
          Date.now() + Math.max(nextIntervalMs, err.retryAfterSeconds * 1000),
        ).toISOString();
      }

      await db
        .prepare(
          `INSERT INTO send_logs
           (id, automation_id, user_id, guild_id, guild_name, channel_id, channel_name,
            message_preview, idempotency_key, status, discord_message_id, error_message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        )
        .bind(
          randomUuid(),
          item.id,
          item.user_id,
          item.guild_id,
          item.guild_name,
          item.channel_id,
          item.channel_name,
          makePreview(item.message_content),
          slotKey,
          isRateLimit ? 'rate_limited' : 'failed',
          errMsg.slice(0, 500),
          nowStr,
        )
        .run();

      await db
        .prepare(
          `UPDATE automations
           SET is_processing = 0,
               last_error = ?,
               last_dispatched_slot = ?,
               next_run_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .bind(errMsg.slice(0, 500), slotKey, nextRunIso, nowStr, item.id)
        .run();

      await logSystemError(
        db,
        'scheduler',
        errMsg,
        `Otomasyon: ${item.name} (${item.id}) · Kanal: #${item.channel_name} (${item.channel_id})`,
        item.user_id,
        item.id,
      );

      failed += 1;
    }
  }

  return { processed, sent, failed };
}
