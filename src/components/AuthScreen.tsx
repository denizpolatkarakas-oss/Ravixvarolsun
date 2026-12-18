import { useState, type FormEvent } from 'react';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { PublicUser } from '../../shared/types.ts';

interface AuthScreenProps {
  needsInitialAdmin: boolean;
  onAuthenticated: (user: PublicUser) => void;
}

export function AuthScreen({ needsInitialAdmin, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>(
    needsInitialAdmin ? 'register' : 'login',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register' && password !== passwordConfirm) {
      setError('Şifreler birbiriyle eşleşmiyor.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const data = await apiRequest<{ user: PublicUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kimlik doğrulama başarısız oldu.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#07090E] text-[#F1F5F9] flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-[440px]">
        <div className="mb-8 text-center">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#D4AF37]">
            RAVİX VAROLSUN !
          </h1>
          <p className="mt-2 text-sm text-[#94A3B8]">
            Discord Mesaj Otomasyon Yönetim Paneli
          </p>
        </div>

        <div className="bg-[#0C1220] border border-[#1E293B] rounded-lg p-6 sm:p-8">
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#07090E] border border-[#1E293B] rounded-md mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 px-3 text-sm font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'login'
                  ? 'bg-[#131C31] text-[#D4AF37] border border-[#D4AF37]/30'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Giriş Yap
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 px-3 text-sm font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'register'
                  ? 'bg-[#131C31] text-[#D4AF37] border border-[#D4AF37]/30'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Kayıt Ol
            </button>
          </div>

          {needsInitialAdmin && mode === 'register' && (
            <div className="mb-5 flex items-start gap-2.5 p-3 rounded-md bg-[#D4AF37]/10 border border-[#D4AF37]/30 text-xs text-[#F5DF96] leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
              <span>
                Sistemde henüz yönetici hesabı bulunmuyor. İlk kayıt olan hesap otomatik olarak yönetici yetkisi alacaktır.
              </span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
              >
                E-posta Adresi
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ornek@alanadi.com"
                  className="w-full h-11 pl-10 pr-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
              >
                Şifre
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="En az 8 karakter"
                  className="w-full h-11 pl-10 pr-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>

            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-password-confirm"
                  className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                >
                  Şifre Tekrar
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password-confirm"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    placeholder="Şifrenizi tekrar girin"
                    className="w-full h-11 pl-10 pr-3 bg-[#07090E] border border-[#1E293B] rounded-md text-sm text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 rounded-md bg-red-950/50 border border-red-800/60 text-xs text-red-200"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 px-4 bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-60 text-[#07090E] font-semibold text-sm rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting
                ? 'İşleniyor...'
                : mode === 'login'
                  ? 'Panele Giriş Yap'
                  : 'Hesap Oluştur ve Giriş Yap'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
