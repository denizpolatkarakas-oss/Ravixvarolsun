import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  PauseCircle,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatTurkishDateTime } from '../lib/format.ts';
import type { WebhookItem } from '../../shared/types.ts';

interface WebhookManagerProps {
  webhooks: WebhookItem[];
  loading: boolean;
  onWebhooksChanged: () => Promise<void>;
}

export function WebhookManager({
  webhooks,
  loading,
  onWebhooksChanged,
}: WebhookManagerProps) {
  const [webhookUrl, setWebhookUrl] = useState('');
  const [showUrl, setShowUrl] = useState(false);
  const [label, setLabel] = useState('');
  const [channelName, setChannelName] = useState('');
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setAdding(true);
    try {
      await apiRequest<{ webhook: WebhookItem }>('/api/webhooks', {
        method: 'POST',
        body: JSON.stringify({
          webhookUrl,
          label,
          channelName,
        }),
      });
      setWebhookUrl('');
      setLabel('');
      setChannelName('');
      await onWebhooksChanged();
      setFeedback('Discord webhook doğrulandı ve güvenli şekilde kaydedildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Webhook eklenemedi.');
    } finally {
      setAdding(false);
    }
  };

  const handleVerify = async (id: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      const res = await apiRequest<{ ok: boolean; discordName: string }>(
        `/api/webhooks/${encodeURIComponent(id)}/test`,
        { method: 'POST' },
      );
      await onWebhooksChanged();
      setFeedback(`Webhook doğrulandı: ${res.discordName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Webhook doğrulanamadı.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendTest = async (item: WebhookItem) => {
    setError(null);
    setFeedback(null);
    setBusyId(item.id);
    try {
      const res = await apiRequest<{ ok: boolean; messageId: string }>(
        `/api/webhooks/${encodeURIComponent(item.id)}/send-test`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: 'RAVİX VAROLSUN ! — Gerçek webhook test mesajı.',
          }),
        },
      );
      await onWebhooksChanged();
      setFeedback(
        `#${item.channelName} kanalına test mesajı gönderildi (Mesaj Kimliği: ${res.messageId}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test mesajı gönderilemedi.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (item: WebhookItem) => {
    setError(null);
    setFeedback(null);
    setBusyId(item.id);
    try {
      await apiRequest<{ webhook: WebhookItem }>(
        `/api/webhooks/${encodeURIComponent(item.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ isActive: !item.isActive }),
        },
      );
      await onWebhooksChanged();
      setFeedback(
        !item.isActive ? 'Webhook etkinleştirildi.' : 'Webhook pasif duruma alındı.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Webhook güncellenemedi.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      await apiRequest<{ ok: boolean }>(`/api/webhooks/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await onWebhooksChanged();
      setFeedback('Webhook kalıcı olarak silindi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Webhook silinemedi.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg p-5 sm:p-6">
        <div className="pb-4 border-b border-[#1E293B]">
          <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
            Yeni Discord Webhook Ekle
          </h2>
          <p className="text-xs text-[#94A3B8] mt-1">
            Webhook adresleri yalnızca sunucuda saklanır ve tarayıcıya hiçbir zaman açık metin olarak gönderilmez.
          </p>
        </div>

        <form onSubmit={handleAdd} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6">
              <label
                htmlFor="webhook-url"
                className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
              >
                Discord Webhook Adresi (URL)
              </label>
              <div className="relative">
                <input
                  id="webhook-url"
                  type={showUrl ? 'text' : 'password'}
                  required
                  autoComplete="off"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="w-full h-11 pl-3 pr-10 bg-[#07090E] border border-[#1E293B] rounded-md text-xs font-mono text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#D4AF37]"
                />
                <button
                  type="button"
                  onClick={() => setShowUrl((v) => !v)}
                  aria-label={showUrl ? 'Adresi Gizle' : 'Adresi Göster'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#F1F5F9] p-1 cursor-pointer"
                >
                  {showUrl ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="lg:col-span-3">
              <label
                htmlFor="webhook-label"
                className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
              >
                Bağlantı Adı
              </label>
              <input
                id="webhook-label"
                type="text"
                maxLength={80}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Örn. Duyuru Kanalı"
                className="w-full h-11 px-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="lg:col-span-3">
              <label
                htmlFor="webhook-channel-name"
                className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
              >
                Kanal Adı (Opsiyonel)
              </label>
              <input
                id="webhook-channel-name"
                type="text"
                maxLength={80}
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
                placeholder="Örn. genel-duyuru"
                className="w-full h-11 px-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-md bg-red-950/50 border border-red-800/60 text-xs text-red-200"
            >
              {error}
            </div>
          )}

          {feedback && (
            <div className="p-3 rounded-md bg-emerald-950/40 border border-emerald-800/50 text-xs text-emerald-200">
              {feedback}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={adding}
              className="inline-flex items-center gap-2 h-10 px-5 bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-50 text-[#07090E] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {adding ? 'Doğrulanıyor...' : 'Doğrula ve Kaydet'}
            </button>
          </div>
        </form>
      </section>

      <section className="bg-[#0C1220] border border-[#1E293B] rounded-lg overflow-hidden">
        <div className="p-5 border-b border-[#1E293B]">
          <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
            Kayıtlı Webhook Bağlantılarım
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5 font-mono tabular-nums">
            Toplam {webhooks.length} webhook bağlantısı
          </p>
        </div>

        {loading ? (
          <div className="p-5 space-y-2">
            <div className="h-12 bg-[#131C31] rounded animate-pulse" />
            <div className="h-12 bg-[#131C31] rounded animate-pulse" />
          </div>
        ) : webhooks.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#94A3B8]">
            Henüz kayıtlı webhook bağlantınız yok. Otomasyon oluşturmak için yukarıdan en az bir Discord webhook ekleyin.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E293B] text-xs text-[#94A3B8] bg-[#07090E]/60">
                  <th className="py-3 px-4 font-medium">Bağlantı Adı</th>
                  <th className="py-3 px-4 font-medium">Sunucu / Kanal</th>
                  <th className="py-3 px-4 font-medium">Maskelenmiş Adres</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Durum</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Son Doğrulama</th>
                  <th className="py-3 px-4 font-medium text-right">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B] text-xs">
                {webhooks.map((w) => (
                  <tr key={w.id} className="hover:bg-[#10182B]/70">
                    <td className="py-3 px-4 font-medium text-[#F1F5F9]">
                      {w.label}
                    </td>
                    <td className="py-3 px-4 text-[#CBD5E1]">
                      <div>{w.guildName}</div>
                      <div className="text-[#94A3B8] mt-0.5">#{w.channelName}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[#94A3B8] whitespace-nowrap">
                      {w.maskedUrl}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {w.isActive ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Aktif
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[#94A3B8]">
                          <PauseCircle className="w-3.5 h-3.5" />
                          Pasif
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                      {formatTurkishDateTime(w.lastVerifiedAt)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === w.id || !w.isActive}
                          onClick={() => void handleSendTest(w)}
                          className="inline-flex items-center gap-1 h-8 px-2.5 border border-[#D4AF37]/40 hover:border-[#D4AF37] text-[#F5DF96] rounded transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5 text-[#D4AF37]" />
                          Test Mesajı Gönder
                        </button>
                        <button
                          type="button"
                          disabled={busyId === w.id}
                          onClick={() => void handleVerify(w.id)}
                          className="inline-flex items-center gap-1 h-8 px-2.5 border border-[#1E293B] hover:border-[#D4AF37]/50 text-[#CBD5E1] rounded transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
                          Doğrula
                        </button>
                        <button
                          type="button"
                          disabled={busyId === w.id}
                          onClick={() => void handleToggleActive(w)}
                          className="h-8 px-2.5 border border-[#1E293B] hover:border-[#334155] text-[#CBD5E1] rounded transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {w.isActive ? 'Pasifleştir' : 'Etkinleştir'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === w.id}
                          onClick={() => void handleDelete(w.id)}
                          aria-label="Webhook Sil"
                          className="inline-flex items-center gap-1 h-8 px-2.5 border border-red-900/60 hover:bg-red-950/40 text-red-300 rounded transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Sil
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
