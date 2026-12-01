import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Download, LogOut, Moon, Palette, ShieldCheck, Smartphone, Sun, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../lib/store';
import { SectionHeader } from '../components/ui';
import { cn } from '../lib/utils';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

const THEME_KEY = 'hermes-theme';

export default function HermesSettings() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const applyTheme = (next: 'light' | 'dark') => {
    const isDark = next === 'dark';
    setDark(isDark);
    localStorage.setItem(THEME_KEY, next);
    document.documentElement.classList.toggle('dark', isDark);
  };

  const install = async () => {
    if (!installPrompt) {
      toast.info('En iPhone usa Compartir → Añadir a pantalla de inicio. En Android o escritorio, el navegador mostrará la opción de instalar.');
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') setInstalled(true);
    setInstallPrompt(null);
  };

  return (
    <div className="mx-auto w-full max-w-3xl">
      <SectionHeader
        title="Configuración"
        description="Tu cuenta, la apariencia de Hermes y la instalación en tu dispositivo."
      />

      <section className="card mt-4 p-5">
        <h2 className="flex items-center gap-2 font-display text-lg text-fg">
          <ShieldCheck size={17} /> Mi cuenta
        </h2>
        <div className="mt-3 grid gap-2 text-[13px] sm:grid-cols-2">
          <div className="rounded-xl border border-line/60 px-3 py-2.5">
            <p className="text-[10px] uppercase tracking-[0.16em] text-fg/35">Nombre</p>
            <p className="mt-1 truncate text-fg/85">{user?.name ?? '—'}</p>
          </div>
          <div className="rounded-xl border border-line/60 px-3 py-2.5">
            <p className="text-[10px] uppercase tracking-[0.16em] text-fg/35">Correo</p>
            <p className="mt-1 truncate text-fg/85">{user?.email ?? '—'}</p>
          </div>
        </div>
      </section>

      <section className="card mt-4 p-5">
        <h2 className="flex items-center gap-2 font-display text-lg text-fg">
          <Palette size={17} /> Apariencia
        </h2>
        <p className="mt-1 text-[12px] text-fg/45">Hermes usa blanco, negro y gris claro, con letra Arial.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {([
            { value: 'light', label: 'Claro', Icon: Sun },
            { value: 'dark', label: 'Oscuro', Icon: Moon },
          ] as const).map(({ value, label, Icon }) => (
            <button
              key={value}
              onClick={() => applyTheme(value)}
              className={cn(
                'flex items-center gap-2 rounded-xl border px-3 py-3 text-[12.5px] transition-colors',
                (value === 'dark') === dark
                  ? 'border-fg/25 bg-fg/[.06] font-medium text-fg'
                  : 'border-line text-fg/50 hover:bg-fg/[.03]',
              )}
            >
              <Icon size={15} /> {label}
              {(value === 'dark') === dark && <Check size={13} className="ml-auto text-fg/60" />}
            </button>
          ))}
        </div>
      </section>

      <section className="card mt-4 p-5">
        <h2 className="flex items-center gap-2 font-display text-lg text-fg">
          <Volume2 size={17} /> Voz de Hermes
        </h2>
        <p className="mt-1 text-[12px] leading-relaxed text-fg/45">
          Elige la voz, la velocidad y el tono con los que Hermes te habla. También puedes probarla antes de
          guardar.
        </p>
        <button onClick={() => navigate('/hermes/personalizar')} className="btn btn-sm mt-3">
          <Volume2 size={14} /> Abrir personalización de voz
        </button>
      </section>

      <section className="card mt-4 p-5">
        <h2 className="flex items-center gap-2 font-display text-lg text-fg">
          <Smartphone size={17} /> Instalar Hermes
        </h2>
        <p className="mt-1 text-[12px] leading-relaxed text-fg/45">
          Hermes se puede instalar como aplicación en tu celular o computadora, sin tiendas de aplicaciones.
        </p>
        {installed ? (
          <p className="mt-3 flex items-center gap-2 text-[12px] font-medium text-fg/70">
            <Check size={14} /> Hermes ya está instalado en este dispositivo.
          </p>
        ) : (
          <button onClick={() => void install()} className="btn btn-sm mt-3">
            <Download size={14} /> Instalar Hermes
          </button>
        )}
      </section>

      <section className="card mt-4 p-5">
        <h2 className="flex items-center gap-2 font-display text-lg text-fg">
          <LogOut size={17} /> Sesión
        </h2>
        <p className="mt-1 text-[12px] text-fg/45">Cierra tu sesión en este dispositivo.</p>
        <button
          onClick={() => {
            logout();
            navigate('/hermes/entrar', { replace: true });
          }}
          className="btn btn-sm mt-3"
        >
          <LogOut size={14} /> Cerrar sesión
        </button>
      </section>
    </div>
  );
}
