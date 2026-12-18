import { useCallback, useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { apiRequest } from './lib/api.ts';
import type { PublicUser } from '../shared/types.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AutomationWorkspace } from './components/AutomationWorkspace.tsx';
import { AdminPanel } from './components/AdminPanel.tsx';

export default function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [needsInitialAdmin, setNeedsInitialAdmin] = useState(false);
  const [bootLoading, setBootLoading] = useState(true);
  const [view, setView] = useState<'automations' | 'admin'>('automations');

  const loadSession = useCallback(async () => {
    try {
      const data = await apiRequest<{ user: PublicUser | null; needsInitialAdmin: boolean }>(
        '/api/auth/me',
      );
      setUser(data.user);
      setNeedsInitialAdmin(data.needsInitialAdmin);
    } catch {
      setUser(null);
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleLogout = async () => {
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      setView('automations');
    }
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-[#07090E] text-[#F1F5F9] flex items-center justify-center">
        <div className="text-sm text-[#94A3B8]">RAVİX VAROLSUN ! yükleniyor...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsInitialAdmin={needsInitialAdmin}
        onAuthenticated={(loggedUser) => {
          setUser(loggedUser);
          setView('automations');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#07090E] text-[#F1F5F9] flex flex-col">
      <header className="border-b border-[#1E293B] bg-[#0B0F19]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-[#D4AF37] whitespace-nowrap shrink-0">
            RAVİX VAROLSUN !
          </span>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setView('automations')}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'automations'
                  ? 'text-[#D4AF37] underline underline-offset-8 decoration-[#D4AF37]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Otomasyon Paneli
            </button>
            {user.role === 'admin' && (
              <button
                type="button"
                onClick={() => setView('admin')}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  view === 'admin'
                    ? 'text-[#D4AF37] underline underline-offset-8 decoration-[#D4AF37]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Yönetim
              </button>
            )}
          </nav>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden md:inline text-xs text-[#94A3B8] truncate max-w-[200px]">
              {user.email}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 h-9 px-4 border border-[#1E293B] hover:border-[#D4AF37]/50 bg-[#07090E] text-xs font-medium text-[#F1F5F9] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 text-[#D4AF37]" />
              Çıkış Yap
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {view === 'admin' && user.role === 'admin' ? (
          <AdminPanel currentUserId={user.id} />
        ) : (
          <AutomationWorkspace />
        )}
      </main>
    </div>
  );
}
