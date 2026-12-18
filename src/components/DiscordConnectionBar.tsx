import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Link2, Unlink } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatTurkishDateTime, isTrustedOAuthOrigin } from '../lib/format.ts';
import type { DiscordConnectionInfo } from '../../shared/types.ts';

interface DiscordConnectionBarProps {
  connection: DiscordConnectionInfo | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
}

export function DiscordConnectionBar({
  connection,
  loading,
  onRefresh,
}: DiscordConnectionBarProps) {
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        void onRefresh();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(event.data.error || 'Discord bağlantısı tamamlanamadı.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [onRefresh]);

  const handleConnect = async () => {
    setError(null);
    setConnecting(true);
    try {
      const { url } = await apiRequest<{ url: string }>('/api/discord/auth/url');
      const popup = window.open(url, 'ravix_discord_oauth', 'width=600,height=720');
      if (!popup) {
        setConnecting(false);
        setError('Açılır pencere (popup) tarayıcı tarafından engellendi. Lütfen izin verip tekrar deneyin.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await onRefresh();
      }, 500);
    } catch (err) {
      setConnecting(false);
      setError(err instanceof Error ? err.message : 'Discord bağlantısı başlatılamadı.');
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    setDisconnecting(true);
    try {
      await apiRequest<{ ok: boolean }>('/api/discord/disconnect', { method: 'POST' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discord bağlantısı kesilemedi.');
    } finally {
      setDisconnecting(false);
    }
  };

  const callbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '';

  return (
    <section
      aria-label="Discord Bağlantı Durumu"
      className="bg-[#0C1220] border border-[#1E293B] rounded-lg p-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-xs font-medium text-[#94A3B8]">Discord Hesap Bağlantısı</span>
            <span aria-hidden="true" className="text-[#334155]">·</span>
            {loading ? (
              <span className="text-sm text-[#94A3B8]">Kontrol ediliyor...</span>
            ) : connection?.connected ? (
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Bağlı ({connection.discordUsername})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-400">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Bağlı Değil
              </span>
            )}
          </div>

          <p className="text-xs text-[#94A3B8] font-mono tabular-nums">
            {connection?.connected && connection.connectedAt
              ? `Bağlantı zamanı: ${formatTurkishDateTime(connection.connectedAt)} · Kimlik: ${connection.discordUserId}`
              : 'Sunucularınızı doğrulamak için Discord hesabınızı bağlayın. Otomatik mesajlar yalnızca tanımladığınız webhook bağlantıları üzerinden gönderilir.'}
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap shrink-0">
          {connection?.connected ? (
            <>
              <button
                type="button"
                onClick={handleConnect}
                disabled={connecting || !connection.oauthConfigured}
                className="inline-flex items-center gap-2 h-10 px-4 border border-[#D4AF37]/40 hover:border-[#D4AF37] bg-[#10182B] text-xs font-medium text-[#F5DF96] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Link2 className="w-3.5 h-3.5" />
                {connecting ? 'Yenileniyor...' : 'Hesabı Yenile'}
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={disconnecting}
                className="inline-flex items-center gap-2 h-10 px-4 border border-red-900/60 hover:bg-red-950/40 text-xs font-medium text-red-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Unlink className="w-3.5 h-3.5" />
                {disconnecting ? 'Kesiliyor...' : 'Bağlantıyı Kes'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting || !connection?.oauthConfigured}
              className="inline-flex items-center gap-2 h-10 px-5 bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-50 text-[#07090E] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              {connecting ? 'Bağlanıyor...' : 'Discord Hesabını Bağla'}
            </button>
          )}
        </div>
      </div>

      {connection && !connection.oauthConfigured && (
        <div className="mt-4 p-3 rounded-md bg-[#07090E] border border-[#D4AF37]/25 text-xs text-[#CBD5E1] space-y-1">
          <p className="font-medium text-[#D4AF37]">
            Discord OAuth2 Sunucu Ayarları Eksik
          </p>
          <p className="text-[#94A3B8]">
            Sunucu tarafında DISCORD_CLIENT_ID ve DISCORD_CLIENT_SECRET tanımlanmamış. Discord Developer Portal OAuth2 yönlendirme adresi:
          </p>
          <p className="font-mono text-[#F5DF96] break-all select-all">{callbackUrl}</p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 p-3 rounded-md bg-red-950/50 border border-red-800/60 text-xs text-red-200"
        >
          {error}
        </div>
      )}
    </section>
  );
}
