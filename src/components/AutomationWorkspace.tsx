import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  Save,
  Square,
  Trash2,
  Webhook,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatRelativeRemaining, formatTurkishDateTime } from '../lib/format.ts';
import type {
  AutomationItem,
  DiscordChannelOption,
  DiscordConnectionInfo,
  DiscordGuildOption,
  SendLogItem,
  WebhookItem,
} from '../../shared/types.ts';
import { DiscordConnectionBar } from './DiscordConnectionBar.tsx';
import { WebhookManager } from './WebhookManager.tsx';

export function AutomationWorkspace() {
  const [subTab, setSubTab] = useState<'automations' | 'webhooks'>('automations');

  const [connection, setConnection] = useState<DiscordConnectionInfo | null>(null);
  const [connLoading, setConnLoading] = useState(true);

  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [webhooksLoading, setWebhooksLoading] = useState(true);

  const [guilds, setGuilds] = useState<DiscordGuildOption[]>([]);
  const [guildsLoading, setGuildsLoading] = useState(false);

  const [channels, setChannels] = useState<DiscordChannelOption[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);

  const [automations, setAutomations] = useState<AutomationItem[]>([]);
  const [automationsLoading, setAutomationsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | 'new'>('new');

  const [logs, setLogs] = useState<SendLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'success' | 'failed'>('all');

  // Form fields
  const [name, setName] = useState('Genel Duyuru Otomasyonu');
  const [selectedGuildId, setSelectedGuildId] = useState('');
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [webhookId, setWebhookId] = useState('');
  const [messageContent, setMessageContent] = useState('');
  const [intervalMinutes, setIntervalMinutes] = useState(30);

  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const loadedFormKeyRef = useRef<string | null>(null);

  const selectedAutomation = useMemo(
    () => (selectedId === 'new' ? null : automations.find((a) => a.id === selectedId) ?? null),
    [automations, selectedId],
  );

  const activeWebhooks = useMemo(
    () => webhooks.filter((w) => w.isActive),
    [webhooks],
  );

  // Merge OAuth-discovered servers with servers from user's verified webhooks
  const guildOptions = useMemo(() => {
    const map = new Map<string, DiscordGuildOption>();
    for (const g of guilds) {
      map.set(g.id, g);
    }
    for (const w of activeWebhooks) {
      if (!map.has(w.guildId)) {
        map.set(w.guildId, {
          id: w.guildId,
          name: w.guildName,
          icon: null,
          botPresent: false,
          hasManageAccess: true,
          selectable: true,
          webhookCount: 1,
        });
      }
    }
    return Array.from(map.values());
  }, [guilds, activeWebhooks]);

  const channelOptions = useMemo(() => {
    const map = new Map<string, DiscordChannelOption>();
    for (const ch of channels) {
      map.set(ch.id, ch);
    }
    for (const w of activeWebhooks) {
      if (selectedGuildId && w.guildId !== selectedGuildId) continue;
      if (!map.has(w.channelId)) {
        map.set(w.channelId, {
          id: w.channelId,
          name: w.channelName,
          type: 0,
          parentName: null,
          rateLimitPerUser: 0,
          canSend: true,
          hasWebhook: true,
          selectable: true,
          ruleMinIntervalMinutes: 1,
          ruleMaxPerHour: 20,
        });
      }
    }
    return Array.from(map.values());
  }, [channels, activeWebhooks, selectedGuildId]);

  const webhooksForSelection = useMemo(() => {
    return activeWebhooks.filter((w) => {
      if (selectedGuildId && w.guildId !== selectedGuildId) return false;
      if (selectedChannelId && w.channelId !== selectedChannelId) return false;
      return true;
    });
  }, [activeWebhooks, selectedGuildId, selectedChannelId]);

  const selectedChannelObj = useMemo(
    () => channelOptions.find((c) => c.id === selectedChannelId) ?? null,
    [channelOptions, selectedChannelId],
  );

  const minAllowedInterval = selectedChannelObj?.ruleMinIntervalMinutes ?? 1;

  const loadConnection = useCallback(async () => {
    setConnLoading(true);
    try {
      const info = await apiRequest<DiscordConnectionInfo>('/api/discord/status');
      setConnection(info);
    } catch {
      setConnection(null);
    } finally {
      setConnLoading(false);
    }
  }, []);

  const loadWebhooks = useCallback(async () => {
    setWebhooksLoading(true);
    try {
      const res = await apiRequest<{ webhooks: WebhookItem[] }>('/api/webhooks');
      setWebhooks(res.webhooks);
    } catch {
      setWebhooks([]);
    } finally {
      setWebhooksLoading(false);
    }
  }, []);

  const loadGuilds = useCallback(async () => {
    setGuildsLoading(true);
    try {
      const res = await apiRequest<{ guilds: DiscordGuildOption[] }>('/api/discord/guilds');
      setGuilds(res.guilds);
    } catch {
      setGuilds([]);
    } finally {
      setGuildsLoading(false);
    }
  }, []);

  const loadChannels = useCallback(async (targetGuildId: string) => {
    if (!targetGuildId) {
      setChannels([]);
      return;
    }
    setChannelsLoading(true);
    try {
      const res = await apiRequest<{ channels: DiscordChannelOption[] }>(
        `/api/discord/guilds/${encodeURIComponent(targetGuildId)}/channels`,
      );
      setChannels(res.channels);
    } catch {
      setChannels([]);
    } finally {
      setChannelsLoading(false);
    }
  }, []);

  const loadAutomations = useCallback(async () => {
    try {
      const res = await apiRequest<{ automations: AutomationItem[] }>('/api/automations');
      setAutomations(res.automations);
      setSelectedId((prev) => {
        if (prev === 'new') {
          return res.automations.length > 0 ? res.automations[0].id : 'new';
        }
        return res.automations.some((a) => a.id === prev)
          ? prev
          : res.automations[0]?.id ?? 'new';
      });
    } catch {
      // keep existing state
    } finally {
      setAutomationsLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const params = new URLSearchParams();
      if (logStatusFilter !== 'all') {
        params.set('status', logStatusFilter);
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await apiRequest<{ logs: SendLogItem[] }>(`/api/logs${query}`);
      setLogs(res.logs);
    } catch {
      setLogs([]);
    } finally {
      setLogsLoading(false);
    }
  }, [logStatusFilter]);

  useEffect(() => {
    void loadConnection();
    void loadWebhooks();
    void loadAutomations();
  }, [loadConnection, loadWebhooks, loadAutomations]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (connection?.connected) {
      void loadGuilds();
    } else {
      setGuilds([]);
    }
  }, [connection?.connected, loadGuilds]);

  useEffect(() => {
    if (selectedGuildId && connection?.connected) {
      void loadChannels(selectedGuildId);
    } else {
      setChannels([]);
    }
  }, [selectedGuildId, connection?.connected, loadChannels]);

  useEffect(() => {
    const targetKey = selectedAutomation ? selectedAutomation.id : selectedId === 'new' ? 'new' : null;
    if (!targetKey) return;
    if (loadedFormKeyRef.current === targetKey) {
      // If user is on 'new' and webhooks just finished loading, prefill webhookId once if empty
      if (targetKey === 'new' && !webhookId && activeWebhooks[0]) {
        setSelectedGuildId(activeWebhooks[0].guildId);
        setSelectedChannelId(activeWebhooks[0].channelId);
        setWebhookId(activeWebhooks[0].id);
      }
      return;
    }

    loadedFormKeyRef.current = targetKey;
    setActionError(null);
    setActionSuccess(null);
    if (selectedAutomation) {
      setName(selectedAutomation.name);
      setSelectedGuildId(selectedAutomation.guildId);
      setSelectedChannelId(selectedAutomation.channelId);
      setWebhookId(selectedAutomation.webhookId ?? '');
      setMessageContent(selectedAutomation.messageContent);
      setIntervalMinutes(selectedAutomation.intervalMinutes);
    } else if (selectedId === 'new') {
      setName('Yeni Mesaj Otomasyonu');
      const firstWebhook = activeWebhooks[0];
      setSelectedGuildId(firstWebhook?.guildId ?? '');
      setSelectedChannelId(firstWebhook?.channelId ?? '');
      setWebhookId(firstWebhook?.id ?? '');
      setMessageContent('');
      setIntervalMinutes(30);
    }
  }, [selectedAutomation, selectedId, activeWebhooks, webhookId]);

  // Periodic polling to keep timestamps & counts fresh
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadAutomations();
      void loadLogs();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadAutomations, loadLogs]);

  const handleGuildSelect = (nextGuildId: string) => {
    setSelectedGuildId(nextGuildId);
    const matchingHook = activeWebhooks.find((w) => w.guildId === nextGuildId);
    setSelectedChannelId(matchingHook?.channelId ?? '');
    setWebhookId(matchingHook?.id ?? '');
    setActionError(null);
  };

  const handleChannelSelect = (nextChannelId: string) => {
    setSelectedChannelId(nextChannelId);
    const matchingHook = activeWebhooks.find(
      (w) =>
        (!selectedGuildId || w.guildId === selectedGuildId) &&
        w.channelId === nextChannelId,
    );
    setWebhookId(matchingHook?.id ?? '');
    setActionError(null);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    setSaving(true);

    try {
      if (selectedId === 'new') {
        const res = await apiRequest<{ automation: AutomationItem }>('/api/automations', {
          method: 'POST',
          body: JSON.stringify({
            name,
            webhookId,
            messageContent,
            intervalMinutes,
          }),
        });
        await loadAutomations();
        setSelectedId(res.automation.id);
        setActionSuccess('Otomasyon oluşturuldu. Başlatmak için "Otomasyonu Başlat" butonunu kullanın.');
      } else {
        await apiRequest<{ automation: AutomationItem }>(
          `/api/automations/${encodeURIComponent(selectedId)}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              name,
              webhookId,
              messageContent,
              intervalMinutes,
            }),
          },
        );
        await loadAutomations();
        setActionSuccess('Otomasyon ayarları kaydedildi.');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Otomasyon kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleStart = async () => {
    if (!selectedAutomation) return;
    setActionError(null);
    setActionSuccess(null);
    setToggling(true);
    try {
      await apiRequest<{ automation: AutomationItem }>(
        `/api/automations/${encodeURIComponent(selectedAutomation.id)}/start`,
        { method: 'POST' },
      );
      await Promise.all([loadAutomations(), loadLogs()]);
      setActionSuccess('Otomasyon başlatıldı. Sunucu zamanlayıcısı aktif.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Otomasyon başlatılamadı.');
    } finally {
      setToggling(false);
    }
  };

  const handleStop = async () => {
    if (!selectedAutomation) return;
    setActionError(null);
    setActionSuccess(null);
    setToggling(true);
    try {
      await apiRequest<{ automation: AutomationItem }>(
        `/api/automations/${encodeURIComponent(selectedAutomation.id)}/stop`,
        { method: 'POST' },
      );
      await loadAutomations();
      setActionSuccess('Otomasyon durduruldu.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Otomasyon durdurulamadı.');
    } finally {
      setToggling(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedAutomation) return;
    setActionError(null);
    setActionSuccess(null);
    setDeleting(true);
    try {
      await apiRequest<{ ok: boolean }>(
        `/api/automations/${encodeURIComponent(selectedAutomation.id)}`,
        { method: 'DELETE' },
      );
      setSelectedId('new');
      await Promise.all([loadAutomations(), loadLogs()]);
      setActionSuccess('Otomasyon silindi.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Otomasyon silinemedi.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <DiscordConnectionBar
        connection={connection}
        loading={connLoading}
        onRefresh={async () => {
          await loadConnection();
          await loadGuilds();
        }}
      />

      {/* Workspace segmented navigation: Otomasyonlar vs Webhook Yönetimi */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#0C1220] border border-[#1E293B] rounded-md self-start">
          <button
            type="button"
            onClick={() => setSubTab('automations')}
            className={`px-4 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'automations'
                ? 'bg-[#131C31] text-[#D4AF37] border border-[#D4AF37]/30'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            Otomasyonlar ({automations.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('webhooks')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'webhooks'
                ? 'bg-[#131C31] text-[#D4AF37] border border-[#D4AF37]/30'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Webhook className="w-3.5 h-3.5" />
            Webhook Bağlantıları ({webhooks.length})
          </button>
        </div>

        {activeWebhooks.length === 0 && !webhooksLoading && subTab === 'automations' && (
          <button
            type="button"
            onClick={() => setSubTab('webhooks')}
            className="text-xs font-medium text-[#D4AF37] hover:underline self-start sm:self-auto cursor-pointer"
          >
            Başlamak için önce bir Discord Webhook bağlantısı ekleyin →
          </button>
        )}
      </div>

      {subTab === 'webhooks' ? (
        <WebhookManager
          webhooks={webhooks}
          loading={webhooksLoading}
          onWebhooksChanged={async () => {
            await Promise.all([loadWebhooks(), loadAutomations()]);
            if (connection?.connected) await loadGuilds();
          }}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[310px_1fr] gap-6 items-start">
          {/* Left column: Automation selector list */}
          <aside className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
            <div className="p-4 border-b border-[#1E293B] flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Otomasyonlarım
              </h2>
              <button
                type="button"
                onClick={() => setSelectedId('new')}
                className="inline-flex items-center gap-1.5 h-8 px-3 bg-[#D4AF37] hover:bg-[#E5C158] text-[#07090E] text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Yeni Oluştur
              </button>
            </div>

            {automationsLoading ? (
              <div className="p-4 space-y-2">
                <div className="h-16 bg-[#131C31] rounded animate-pulse" />
                <div className="h-16 bg-[#131C31] rounded animate-pulse" />
              </div>
            ) : automations.length === 0 ? (
              <div className="p-5 text-xs text-[#94A3B8] leading-relaxed">
                Henüz kayıtlı otomasyonunuz bulunmuyor. Webhook bağlantınızı ekledikten sonra sağdaki formu kullanarak ilk otomasyonunuzu oluşturabilirsiniz.
              </div>
            ) : (
              <ul className="divide-y divide-[#1E293B]">
                {automations.map((item) => {
                  const isSelected = item.id === selectedId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className={`w-full text-left p-4 transition-colors cursor-pointer ${
                          isSelected ? 'bg-[#131C31]' : 'hover:bg-[#10182B]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-sm font-medium truncate ${
                              isSelected ? 'text-[#D4AF37]' : 'text-[#F1F5F9]'
                            }`}
                          >
                            {item.name}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-xs shrink-0 ${
                              item.isActive ? 'text-emerald-400' : 'text-[#94A3B8]'
                            }`}
                          >
                            {item.isActive ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <PauseCircle className="w-3.5 h-3.5" />
                            )}
                            {item.isActive ? 'Aktif' : 'Pasif'}
                          </span>
                        </div>
                        <div className="mt-1.5 text-xs text-[#94A3B8] truncate">
                          <span>{item.guildName}</span>
                          <span aria-hidden="true"> · </span>
                          <span>#{item.channelName}</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-xs text-[#64748B] font-mono tabular-nums">
                          <span>Her {item.intervalMinutes} dk</span>
                          <span>
                            {item.successCount} başarılı · {item.errorCount} hata
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          {/* Right column: Active automation editor + 10 panel fields + history */}
          <div className="space-y-6">
            <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg p-5 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-[#1E293B]">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
                    {selectedAutomation ? selectedAutomation.name : 'Yeni Otomasyon Oluştur'}
                  </h2>
                  <div className="mt-1 flex items-center gap-2 text-xs text-[#94A3B8] flex-wrap">
                    <span>
                      {selectedAutomation
                        ? `${selectedAutomation.guildName} · #${selectedAutomation.channelName}`
                        : 'Webhook entegrasyonu üzerinden zamanlanmış gönderim'}
                    </span>
                    <span aria-hidden="true">·</span>
                    {selectedAutomation?.isActive ? (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Aktif
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-[#94A3B8]">
                        <PauseCircle className="w-3.5 h-3.5" />
                        Pasif
                      </span>
                    )}
                  </div>
                </div>

                {selectedAutomation && (
                  <div className="flex items-center gap-2.5 flex-wrap shrink-0">
                    <button
                      type="button"
                      onClick={handleStart}
                      disabled={toggling || selectedAutomation.isActive || !selectedAutomation.webhookId}
                      className="inline-flex items-center gap-1.5 h-10 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Otomasyonu Başlat
                    </button>
                    <button
                      type="button"
                      onClick={handleStop}
                      disabled={toggling || !selectedAutomation.isActive}
                      className="inline-flex items-center gap-1.5 h-10 px-4 bg-[#131C31] hover:bg-[#1A2540] border border-[#334155] disabled:opacity-40 text-[#F1F5F9] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Otomasyonu Durdur
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="inline-flex items-center gap-1.5 h-10 px-3.5 border border-red-900/60 hover:bg-red-950/40 disabled:opacity-40 text-red-300 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Sil
                    </button>
                  </div>
                )}
              </div>

              {/* Panel Summary Strip (All required metrics with tabular-nums) */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 py-4 border-b border-[#1E293B]">
                <div>
                  <div className="text-xs text-[#94A3B8]">Durum</div>
                  <div className="mt-1 text-sm font-semibold text-[#F1F5F9]">
                    {selectedAutomation
                      ? selectedAutomation.isActive
                        ? 'Aktif'
                        : 'Pasif'
                      : 'Taslak'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#94A3B8]">Son Gönderim Zamanı</div>
                  <div className="mt-1 text-xs font-mono tabular-nums text-[#F1F5F9]">
                    {selectedAutomation?.lastSentAt
                      ? formatTurkishDateTime(selectedAutomation.lastSentAt)
                      : 'Henüz yok'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#94A3B8]">Sonraki Gönderim</div>
                  <div className="mt-1 text-xs font-mono tabular-nums text-[#D4AF37]">
                    {selectedAutomation?.isActive && selectedAutomation.nextRunAt ? (
                      <div>
                        <div>{formatTurkishDateTime(selectedAutomation.nextRunAt)}</div>
                        {formatRelativeRemaining(selectedAutomation.nextRunAt) && (
                          <div className="text-[11px] text-[#94A3B8]">
                            {formatRelativeRemaining(selectedAutomation.nextRunAt)}
                          </div>
                        )}
                      </div>
                    ) : (
                      'Planlanmadı'
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#94A3B8]">Toplam Başarılı</div>
                  <div className="mt-1 text-sm font-mono tabular-nums font-semibold text-emerald-400">
                    {selectedAutomation?.successCount ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#94A3B8]">Hata Sayısı</div>
                  <div className="mt-1 text-sm font-mono tabular-nums font-semibold text-red-400">
                    {selectedAutomation?.errorCount ?? 0}
                  </div>
                </div>
              </div>

              {selectedAutomation?.lastError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2.5 p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200"
                >
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">Son Hata Nedeni: </span>
                    <span>{selectedAutomation.lastError}</span>
                  </div>
                </div>
              )}

              <form onSubmit={handleSave} className="mt-5 space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="auto-name"
                      className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                    >
                      Otomasyon Adı
                    </label>
                    <input
                      id="auto-name"
                      type="text"
                      required
                      maxLength={80}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Örn. Günlük Topluluk Duyurusu"
                      className="w-full h-11 px-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="auto-interval"
                      className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                    >
                      Gönderim Aralığı (Dakika)
                    </label>
                    <input
                      id="auto-interval"
                      type="number"
                      required
                      min={minAllowedInterval}
                      max={10080}
                      value={intervalMinutes}
                      onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                      className="w-full h-11 px-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37]"
                    />
                    {selectedChannelObj && (
                      <p className="mt-1 text-[11px] text-[#94A3B8] font-mono tabular-nums">
                        Kanal sınırı: en az {minAllowedInterval} dk · saatlik limit{' '}
                        {selectedChannelObj.ruleMaxPerHour ?? 20} mesaj
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label
                      htmlFor="auto-guild"
                      className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                    >
                      Bağlı Discord Sunucusu
                    </label>
                    <select
                      id="auto-guild"
                      value={selectedGuildId}
                      onChange={(e) => handleGuildSelect(e.target.value)}
                      disabled={guildsLoading}
                      className="w-full h-11 px-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37] disabled:opacity-50"
                    >
                      <option value="">
                        {guildsLoading ? 'Sunucular yükleniyor...' : 'Tüm Sunucular / Seçiniz'}
                      </option>
                      {guildOptions.map((g) => (
                        <option key={g.id} value={g.id} disabled={!g.selectable}>
                          {g.name}
                          {!g.selectable && g.reason ? ` (${g.reason})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="auto-channel"
                      className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                    >
                      Hedef Kanal
                    </label>
                    <select
                      id="auto-channel"
                      value={selectedChannelId}
                      onChange={(e) => handleChannelSelect(e.target.value)}
                      disabled={channelsLoading}
                      className="w-full h-11 px-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37] disabled:opacity-50"
                    >
                      <option value="">
                        {channelsLoading ? 'Kanallar yükleniyor...' : 'Kanal seçiniz'}
                      </option>
                      {channelOptions.map((c) => (
                        <option key={c.id} value={c.id} disabled={!c.selectable}>
                          #{c.name}
                          {!c.selectable && c.reason ? ` — ${c.reason}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="auto-webhook"
                        className="block text-xs font-medium text-[#CBD5E1]"
                      >
                        Webhook Entegrasyonu
                      </label>
                      <button
                        type="button"
                        onClick={() => setSubTab('webhooks')}
                        className="text-[11px] text-[#D4AF37] hover:underline cursor-pointer"
                      >
                        + Webhook Yönet
                      </button>
                    </div>
                    <select
                      id="auto-webhook"
                      required
                      value={webhookId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setWebhookId(nextId);
                        const wh = activeWebhooks.find((w) => w.id === nextId);
                        if (wh) {
                          setSelectedGuildId(wh.guildId);
                          setSelectedChannelId(wh.channelId);
                        }
                      }}
                      className="w-full h-11 px-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37]"
                    >
                      <option value="">
                        {activeWebhooks.length === 0
                          ? 'Önce Webhook Bağlantısı Ekleyin'
                          : 'Webhook seçiniz'}
                      </option>
                      {webhooksForSelection.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.label} ({w.guildName} · #{w.channelName})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="auto-message"
                      className="block text-xs font-medium text-[#CBD5E1]"
                    >
                      Mesaj İçeriği
                    </label>
                    <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
                      {messageContent.length} / 2000
                    </span>
                  </div>
                  <textarea
                    id="auto-message"
                    required
                    rows={6}
                    maxLength={2000}
                    value={messageContent}
                    onChange={(e) => setMessageContent(e.target.value)}
                    placeholder="Seçilen Discord webhook aracılığıyla kanala otomatik olarak gönderilecek mesajı buraya yazın..."
                    className="w-full p-3.5 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] placeholder:text-[#475569] leading-relaxed focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                {actionError && (
                  <div
                    role="alert"
                    className="p-3 rounded-md bg-red-950/50 border border-red-800/60 text-xs text-red-200"
                  >
                    {actionError}
                  </div>
                )}

                {actionSuccess && (
                  <div className="p-3 rounded-md bg-emerald-950/40 border border-emerald-800/50 text-xs text-emerald-200">
                    {actionSuccess}
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={saving || !webhookId}
                    className="inline-flex items-center gap-2 h-11 px-6 bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-50 text-[#07090E] text-sm font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    {saving
                      ? 'Kaydediliyor...'
                      : selectedId === 'new'
                        ? 'Otomasyonu Oluştur'
                        : 'Değişiklikleri Kaydet'}
                  </button>
                </div>
              </form>
            </section>

            {/* Send History */}
            <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
              <div className="p-5 border-b border-[#1E293B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                    Gönderim Geçmişi
                  </h2>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Webhook üzerinden gerçekleştirilen başarılı ve başarısız mesaj gönderim kayıtları.
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-1 p-1 bg-[#07090E] border border-[#1E293B] rounded-md">
                    {(
                      [
                        ['all', 'Tümü'],
                        ['success', 'Gönderildi'],
                        ['failed', 'Başarısız'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setLogStatusFilter(val)}
                        className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          logStatusFilter === val
                            ? 'bg-[#131C31] text-[#D4AF37]'
                            : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      void loadAutomations();
                      void loadLogs();
                    }}
                    aria-label="Geçmişi Yenile"
                    className="inline-flex items-center gap-1.5 h-8 px-3 border border-[#1E293B] hover:border-[#D4AF37]/40 bg-[#07090E] text-xs text-[#CBD5E1] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Yenile
                  </button>
                </div>
              </div>

              {logsLoading ? (
                <div className="p-5 space-y-2">
                  <div className="h-10 bg-[#131C31] rounded animate-pulse" />
                  <div className="h-10 bg-[#131C31] rounded animate-pulse" />
                </div>
              ) : logs.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#94A3B8]">
                  Henüz gönderim kaydı bulunmuyor.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1E293B] text-xs text-[#94A3B8] bg-[#07090E]/60">
                        <th className="py-3 px-4 font-medium whitespace-nowrap">Zaman</th>
                        <th className="py-3 px-4 font-medium whitespace-nowrap">Otomasyon / Kanal</th>
                        <th className="py-3 px-4 font-medium">Mesaj Özeti</th>
                        <th className="py-3 px-4 font-medium whitespace-nowrap">Durum</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B] text-xs">
                      {logs.map((log) => (
                        <tr key={log.id} className="hover:bg-[#10182B]/70">
                          <td className="py-3 px-4 font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap align-top">
                            {formatTurkishDateTime(log.createdAt)}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="font-medium text-[#F1F5F9]">
                              {log.automationName}
                            </div>
                            <div className="text-[#94A3B8] mt-0.5">
                              {log.guildName} · #{log.channelName}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-[#CBD5E1] max-w-[340px] align-top">
                            <div className="line-clamp-2">{log.messagePreview}</div>
                            {log.errorMessage && (
                              <div className="mt-1 text-red-300">{log.errorMessage}</div>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap align-top">
                            {log.status === 'success' ? (
                              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Gönderildi
                              </span>
                            ) : log.status === 'rate_limited' ? (
                              <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
                                <Clock className="w-3.5 h-3.5" />
                                Hız Sınırı
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-red-400 font-medium">
                                <AlertCircle className="w-3.5 h-3.5" />
                                Başarısız
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
