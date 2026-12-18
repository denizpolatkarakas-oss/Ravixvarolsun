export function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function formatTurkishDateTime(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

export function formatRelativeRemaining(isoString: string | null | undefined): string | null {
  if (!isoString) return null;
  const target = Date.parse(isoString);
  if (Number.isNaN(target)) return null;
  const diffSec = Math.round((target - Date.now()) / 1000);
  if (diffSec <= 0) return 'Az sonra';
  if (diffSec < 60) return `${diffSec} sn içinde`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} dk içinde`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours} sa ${remMins} dk içinde` : `${hours} sa içinde`;
}
