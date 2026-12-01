import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import { api, ApiClientError } from '../lib/api';
import { useAuth } from '../lib/store';
import { Spinner } from '../components/ui';
import type { User as UserType } from '../lib/types';

type Mode = 'login' | 'register';

/**
 * Entrada propia de Hermes: no reutiliza la pantalla de ETON LEX para que la
 * app se sienta independiente. Usa el mismo backend de cuentas del proyecto.
 */
export default function HermesAuth() {
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { setSession } = useAuth();
  const navigate = useNavigate();

  const switchMode = (next: Mode) => {
    setMode(next);
    setError('');
    setNotice('');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (mode === 'register') {
        if (password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
        const data = await api<{ accessToken: string; user: UserType; requiresEmailVerification?: boolean }>(
          '/auth/register',
          {
            method: 'POST',
            body: JSON.stringify({ name: name.trim(), email: email.trim(), password, country: 'Perú' }),
          },
        );
        setSession(data.user, data.accessToken);
        if (data.requiresEmailVerification) {
          setNotice('Tu cuenta está creada. Revisa tu correo para verificarla cuando puedas.');
        }
        navigate('/hermes', { replace: true });
        return;
      }
      const data = await api<{ accessToken: string; user: UserType }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      setSession(data.user, data.accessToken);
      navigate('/hermes', { replace: true });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : (err as Error).message || 'No se pudo completar el acceso.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[420px] w-[420px] -translate-x-1/2 rounded-full bg-fg/[.04] blur-3xl" />
      <div className="relative w-full max-w-[420px]">
        <div className="mb-7 flex flex-col items-center text-center">
          <span className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-3xl border border-line/70 bg-[#f5f5f7] p-2 shadow-lift">
            <img src="/hermes-icon-192.png" alt="Hermes" className="h-full w-full object-contain" />
          </span>
          <h1 className="mt-4 font-display text-[26px] tracking-[0.16em] text-fg">HERMES</h1>
          <p className="mt-1 text-[11px] uppercase tracking-[0.22em] text-fg/35">Tu tutor de estudio</p>
        </div>

        <div className="card p-6 sm:p-7">
          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-fg/[.04] p-1">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`rounded-lg px-3 py-2 text-[12.5px] transition-colors ${
                mode === 'login' ? 'bg-paper font-medium text-fg shadow-sm' : 'text-fg/50 hover:text-fg'
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`rounded-lg px-3 py-2 text-[12.5px] transition-colors ${
                mode === 'register' ? 'bg-paper font-medium text-fg shadow-sm' : 'text-fg/50 hover:text-fg'
              }`}
            >
              Crear cuenta
            </button>
          </div>

          <h2 className="font-display text-xl text-fg">
            {mode === 'login' ? 'Hola de nuevo' : 'Empecemos a estudiar'}
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-fg/45">
            {mode === 'login'
              ? 'Entra para continuar con tus documentos, exámenes y progreso.'
              : 'Crea tu cuenta para subir tus apuntes y estudiar con Hermes.'}
          </p>

          <form onSubmit={submit} className="mt-5 space-y-3">
            {mode === 'register' && (
              <label className="block">
                <span className="label">Nombre</span>
                <span className="relative mt-1 block">
                  <User size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg/30" />
                  <input
                    className="input pl-9"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Tu nombre"
                    autoComplete="name"
                    required
                    minLength={2}
                  />
                </span>
              </label>
            )}

            <label className="block">
              <span className="label">Correo</span>
              <span className="relative mt-1 block">
                <Mail size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg/30" />
                <input
                  className="input pl-9"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="tucorreo@ejemplo.com"
                  autoComplete="email"
                  required
                />
              </span>
            </label>

            <label className="block">
              <span className="label">Contraseña</span>
              <span className="relative mt-1 block">
                <Lock size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg/30" />
                <input
                  className="input pl-9 pr-10"
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === 'register' ? 'Mínimo 8 caracteres' : 'Tu contraseña'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                />
                <button
                  type="button"
                  onClick={() => setShow((value) => !value)}
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-fg/35 hover:text-fg"
                  aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {show ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </span>
            </label>

            {error && (
              <p className="rounded-xl border border-fg/10 bg-fg/[.04] px-3 py-2 text-[12px] text-fg/70">{error}</p>
            )}
            {notice && (
              <p className="rounded-xl border border-fg/10 bg-fg/[.04] px-3 py-2 text-[12px] text-fg/60">{notice}</p>
            )}

            <button type="submit" className="btn btn-primary w-full justify-center" disabled={loading}>
              {loading ? <Spinner className="h-4 w-4" /> : <ArrowRight size={15} />}
              {mode === 'login' ? 'Entrar a Hermes' : 'Crear mi cuenta'}
            </button>
          </form>

          <p className="mt-4 text-center text-[11px] leading-relaxed text-fg/35">
            Hermes estudia únicamente los documentos que subes. No inventa contenido ni responde con información
            que no esté en tu material.
          </p>
        </div>
      </div>
    </div>
  );
}
