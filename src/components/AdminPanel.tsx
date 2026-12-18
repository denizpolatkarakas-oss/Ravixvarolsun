import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  PauseCircle,
  RefreshCw,
  Shield,
  Square,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatTurkishDateTime } from '../lib/format.ts';
import type {
  AdminAutomationItem,
  AdminUserItem,
  ChannelRuleItem,
  SendLogItem,
  SystemErrorItem,
} from '../../shared/types.ts';

interface AdminPanelProps {
  currentUserId: string;
}

export function AdminPanel({ currentUserId }: AdminPanelProps) {
  const [tab, setTab] = useState<'users' | 'automations' | 'logs' | 'rules' | 'errors'>('users');
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [automations, setAutomations] = useState<AdminAutomationItem[]>([]);
  const [logs, setLogs] = useState<SendLogItem[]>([]);
  const [rules, setRules] = useState<ChannelRuleItem[]>([]);
  const [errors, setErrors] = useState<SystemErrorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Channel rule editor state
  const [ruleChannelId, setRuleChannelId] = useState('');
  const [ruleGuildId, setRuleGuildId] = useState('');
  const [ruleMinInterval, setRuleMinInterval] = useState(5);
  const [ruleMaxPerHour, setRuleMaxPerHour] = useState(12);
  const [ruleRestricted, setRuleRestricted] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, aRes, lRes, rRes, eRes] = await Promise.all([
        apiRequest<{ users: AdminUserItem[] }>('/api/admin/users'),
        apiRequest<{ automations: AdminAutomationItem[] }>('/api/admin/automations'),
        apiRequest<{ logs: SendLogItem[] }>('/api/admin/logs'),
        apiRequest<{ rules: ChannelRuleItem[] }>('/api/admin/channel-rules'),
        apiRequest<{ errors: SystemErrorItem[] }>('/api/admin/errors'),
      ]);
      setUsers(uRes.users);
      setAutomations(aRes.automations);
      setLogs(lRes.logs);
      setRules(rRes.rules);
      setErrors(eRes.errors);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Yönetim verileri yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleToggleBlock = async (user: AdminUserItem) => {
    setFeedback(null);
    try {
      await apiRequest<{ ok: boolean }>(
        `/api/admin/users/${encodeURIComponent(user.id)}/block`,
        {
          method: 'POST',
          body: JSON.stringify({ blocked: !user.isBlocked }),
        },
      );
      await loadData();
      setFeedback(
        !user.isBlocked
          ? `${user.email} engellendi ve aktif otomasyonları durduruldu.`
          : `${user.email} kullanıcısının engeli kaldırıldı.`,
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'İşlem başarısız.');
    }
  };

  const handleForceStop = async (automationId: string) => {
    setFeedback(null);
    try {
      await apiRequest<{ ok: boolean }>(
        `/api/admin/automations/${encodeURIComponent(automationId)}/stop`,
        { method: 'POST' },
      );
      await loadData();
      setFeedback('Otomasyon yönetici tarafından durduruldu.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Otomasyon durdurulamadı.');
    }
  };

  const handleSaveRule = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest<{ ok: boolean }>(
        `/api/admin/channel-rules/${encodeURIComponent(ruleChannelId.trim())}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            guildId: ruleGuildId.trim(),
            minIntervalMinutes: ruleMinInterval,
            maxMessagesPerHour: ruleMaxPerHour,
            isRestricted: ruleRestricted,
          }),
        },
      );
      setRuleChannelId('');
      setRuleGuildId('');
      setRuleMinInterval(5);
      setRuleMaxPerHour(12);
      setRuleRestricted(false);
      await loadData();
      setFeedback('Kanal gönderim kuralı kaydedildi.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Kural kaydedilemedi.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#0C1220] border border-[#1E293B] rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
            Sistem Yönetimi
          </h2>
          <p className="text-xs text-[#94A3B8] mt-1 font-mono tabular-nums">
            {users.length} kullanıcı · {automations.filter((a) => a.isActive).length} aktif otomasyon ·{' '}
            {logs.length} gönderim kaydı · {errors.length} sistem hatası
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-[#07090E] border border-[#1E293B] rounded-md overflow-x-auto">
            {(
              [
                ['users', 'Kullanıcılar'],
                ['automations', 'Aktif Otomasyonlar'],
                ['logs', 'Gönderim Kayıtları'],
                ['rules', 'Kanal Kuralları'],
                ['errors', 'Hata Kayıtları'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === key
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
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 h-9 px-3 border border-[#1E293B] hover:border-[#D4AF37]/40 bg-[#07090E] text-xs text-[#CBD5E1] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Yenile
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-md bg-[#10182B] border border-[#D4AF37]/30 text-xs text-[#F5DF96]">
          {feedback}
        </div>
      )}

      {loading ? (
        <div className="bg-[#0C1220] border border-[#1E293B] rounded-lg p-6 space-y-3">
          <div className="h-10 bg-[#131C31] rounded animate-pulse" />
          <div className="h-10 bg-[#131C31] rounded animate-pulse" />
        </div>
      ) : tab === 'users' ? (
        <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E293B] text-xs text-[#94A3B8] bg-[#07090E]/60">
                  <th className="py-3 px-4 font-medium">E-posta</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Yetki</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Discord</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap text-right">Webhook</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap text-right">Otomasyonlar</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Durum</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap text-right">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B] text-xs">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#10182B]/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#F1F5F9]">{u.email}</div>
                      <div className="text-[#64748B] font-mono tabular-nums mt-0.5">
                        {formatTurkishDateTime(u.createdAt)}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {u.role === 'admin' ? (
                        <span className="inline-flex items-center gap-1 text-[#D4AF37] font-medium">
                          <Shield className="w-3.5 h-3.5" />
                          Yönetici
                        </span>
                      ) : (
                        <span className="text-[#CBD5E1]">Kullanıcı</span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-[#CBD5E1]">
                      {u.discordConnected ? u.discordUsername : 'Bağlı Değil'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right font-mono tabular-nums text-[#CBD5E1]">
                      {u.webhookCount}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right font-mono tabular-nums text-[#CBD5E1]">
                      {u.activeAutomationCount} aktif / {u.automationCount} toplam
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {u.isBlocked ? (
                        <span className="inline-flex items-center gap-1 text-red-400 font-medium">
                          <Ban className="w-3.5 h-3.5" />
                          Engelli
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Aktif
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right">
                      {u.id !== currentUserId ? (
                        <button
                          type="button"
                          onClick={() => void handleToggleBlock(u)}
                          className={`h-8 px-3 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            u.isBlocked
                              ? 'border border-emerald-700/60 text-emerald-300 hover:bg-emerald-950/40'
                              : 'border border-red-800/60 text-red-300 hover:bg-red-950/40'
                          }`}
                        >
                          {u.isBlocked ? 'Etkinleştir' : 'Engelle'}
                        </button>
                      ) : (
                        <span className="text-[#64748B]">Mevcut Oturum</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : tab === 'automations' ? (
        <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
          {automations.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#94A3B8]">
              Sistemde kayıtlı otomasyon bulunmuyor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E293B] text-xs text-[#94A3B8] bg-[#07090E]/60">
                    <th className="py-3 px-4 font-medium">Kullanıcı</th>
                    <th className="py-3 px-4 font-medium">Otomasyon / Kanal</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap text-right">Aralık</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap text-right">Başarılı / Hata</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Sonraki Gönderim</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Durum</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap text-right">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] text-xs">
                  {automations.map((a) => (
                    <tr key={a.id} className="hover:bg-[#10182B]/70">
                      <td className="py-3 px-4 text-[#CBD5E1]">{a.userEmail}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#F1F5F9]">{a.name}</div>
                        <div className="text-[#94A3B8] mt-0.5">
                          {a.guildName} · #{a.channelName}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                        {a.intervalMinutes} dk
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                        <span className="text-emerald-400">{a.successCount}</span>
                        {' / '}
                        <span className="text-red-400">{a.errorCount}</span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                        {a.isActive && a.nextRunAt ? formatTurkishDateTime(a.nextRunAt) : '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {a.isActive ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Aktif
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#94A3B8]">
                            <PauseCircle className="w-3.5 h-3.5" />
                            Pasif
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {a.isActive && (
                          <button
                            type="button"
                            onClick={() => void handleForceStop(a.id)}
                            className="inline-flex items-center gap-1 h-8 px-3 border border-red-800/60 text-red-300 hover:bg-red-950/40 rounded text-xs font-medium cursor-pointer"
                          >
                            <Square className="w-3 h-3" />
                            Durdur
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : tab === 'logs' ? (
        <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
          {logs.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#94A3B8]">
              Sistemde gönderim kaydı bulunmuyor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E293B] text-xs text-[#94A3B8] bg-[#07090E]/60">
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Zaman</th>
                    <th className="py-3 px-4 font-medium">Kullanıcı</th>
                    <th className="py-3 px-4 font-medium">Otomasyon / Kanal</th>
                    <th className="py-3 px-4 font-medium">Mesaj / Hata</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Durum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] text-xs">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#10182B]/70">
                      <td className="py-3 px-4 font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap align-top">
                        {formatTurkishDateTime(log.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-[#CBD5E1] align-top">
                        {log.userEmail || '—'}
                      </td>
                      <td className="py-3 px-4 align-top">
                        <div className="font-medium text-[#F1F5F9]">{log.automationName}</div>
                        <div className="text-[#94A3B8] mt-0.5">
                          {log.guildName} · #{log.channelName}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#CBD5E1] max-w-[320px] align-top">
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
      ) : tab === 'rules' ? (
        <div className="space-y-6">
          <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-[#F1F5F9] mb-4">
              Kanal Gönderim Kuralı Ekle veya Güncelle
            </h3>
            <form onSubmit={handleSaveRule} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Sunucu ID</label>
                <input
                  type="text"
                  required
                  value={ruleGuildId}
                  onChange={(e) => setRuleGuildId(e.target.value)}
                  placeholder="Sunucu ID"
                  className="w-full h-10 px-3 bg-[#07090E] border border-[#1E293B] rounded text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Kanal ID</label>
                <input
                  type="text"
                  required
                  value={ruleChannelId}
                  onChange={(e) => setRuleChannelId(e.target.value)}
                  placeholder="Kanal ID"
                  className="w-full h-10 px-3 bg-[#07090E] border border-[#1E293B] rounded text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Min. Aralık (dk)</label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={ruleMinInterval}
                  onChange={(e) => setRuleMinInterval(Number(e.target.value))}
                  className="w-full h-10 px-3 bg-[#07090E] border border-[#1E293B] rounded text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Saatlik Limit</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={ruleMaxPerHour}
                  onChange={(e) => setRuleMaxPerHour(Number(e.target.value))}
                  className="w-full h-10 px-3 bg-[#07090E] border border-[#1E293B] rounded text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ruleRestricted}
                    onChange={(e) => setRuleRestricted(e.target.checked)}
                    className="accent-[#D4AF37]"
                  />
                  Kısıtla
                </label>
                <button
                  type="submit"
                  className="h-10 px-4 bg-[#D4AF37] hover:bg-[#E5C158] text-[#07090E] text-xs font-semibold rounded whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Kuralı Kaydet
                </button>
              </div>
            </form>
          </section>

          <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
            {rules.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#94A3B8]">
                Özel kanal gönderim kuralı tanımlanmamış (varsayılan: en az 1 dk, saatlik 20 mesaj).
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E293B] text-xs text-[#94A3B8] bg-[#07090E]/60">
                      <th className="py-3 px-4 font-medium">Kanal ID</th>
                      <th className="py-3 px-4 font-medium">Sunucu ID</th>
                      <th className="py-3 px-4 font-medium text-right">Min. Aralık</th>
                      <th className="py-3 px-4 font-medium text-right">Saatlik Limit</th>
                      <th className="py-3 px-4 font-medium">Durum</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B] text-xs font-mono tabular-nums">
                    {rules.map((r) => (
                      <tr key={r.channelId} className="hover:bg-[#10182B]/70">
                        <td className="py-3 px-4 text-[#F1F5F9]">{r.channelId}</td>
                        <td className="py-3 px-4 text-[#94A3B8]">{r.guildId}</td>
                        <td className="py-3 px-4 text-right text-[#CBD5E1]">{r.minIntervalMinutes} dk</td>
                        <td className="py-3 px-4 text-right text-[#CBD5E1]">{r.maxMessagesPerHour}</td>
                        <td className="py-3 px-4 font-sans">
                          {r.isRestricted ? (
                            <span className="text-red-400 font-medium">Kısıtlı</span>
                          ) : (
                            <span className="text-emerald-400 font-medium">İzinli</span>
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
      ) : (
        <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
          {errors.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#94A3B8]">
              Kayıtlı sistem hatası bulunmuyor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E293B] text-xs text-[#94A3B8] bg-[#07090E]/60">
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Zaman</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Kaynak</th>
                    <th className="py-3 px-4 font-medium">Hata Mesajı ve Detay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] text-xs">
                  {errors.map((err) => (
                    <tr key={err.id} className="hover:bg-[#10182B]/70">
                      <td className="py-3 px-4 font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap align-top">
                        {formatTurkishDateTime(err.createdAt)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className="inline-flex items-center gap-1.5 text-red-400 font-medium">
                          <AlertCircle className="w-3.5 h-3.5" />
                          {err.source}
                        </span>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <div className="text-[#F1F5F9]">{err.message}</div>
                        {err.details && (
                          <div className="mt-1 text-[#94A3B8] font-mono text-[11px]">
                            {err.details}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
