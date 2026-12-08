import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  FileText, FolderOpen, Gamepad2, GraduationCap, Home, LineChart, LogOut, Menu, MessageSquare, Moon, Network, Palette, Settings, Sun, UserRound, Users, UsersRound, X, BookOpen,
} from 'lucide-react';
import { useAuth } from '../lib/store';
import { cn } from '../lib/utils';
import { Avatar } from './ui';

const NAV = [
  { to: '/hermes', label: 'Inicio', icon: Home, end: true },
  { to: '/hermes/cursos', label: 'Mis cursos', icon: FolderOpen },
  { to: '/hermes/documentos', label: 'Mis documentos', icon: FileText },
  { to: '/hermes/tutoria', label: 'Tutoría de estudio', icon: BookOpen },
  { to: '/hermes/grupos', label: 'Tutoría en grupo', icon: UsersRound },
  { to: '/hermes/hablar', label: 'Conversar con Hermes', icon: MessageSquare },
  { to: '/hermes/juegos', label: 'Jugando con Hermes', icon: Gamepad2 },
  { to: '/hermes/esquema', label: 'Esquema jerárquico', icon: Network },
  { to: '/hermes/cuestionarios', label: 'Cuestionarios', icon: GraduationCap },
  { to: '/hermes/progreso', label: 'Mi progreso', icon: LineChart },
  { to: '/hermes/comunidad', label: 'Comunidad', icon: Users },
  { to: '/hermes/mensajes', label: 'Mensajes', icon: MessageSquare },
  { to: '/hermes/perfil', label: 'Mi perfil', icon: UserRound },
  { to: '/hermes/personalizar', label: 'Personaliza a Hermes', icon: Palette },
  { to: '/hermes/configuracion', label: 'Configuración', icon: Settings },
];

const MOBILE_NAV = [
  { to: '/hermes', label: 'Inicio', icon: Home, end: true },
  { to: '/hermes/cursos', label: 'Cursos', icon: FolderOpen },
  { to: '/hermes/tutoria', label: 'Tutoría', icon: BookOpen },
  { to: '/hermes/hablar', label: 'Conversar', icon: MessageSquare },
  { to: '/hermes/cuestionarios', label: 'Exámenes', icon: GraduationCap },
  { to: '/hermes/personalizar', label: 'Hermes', icon: Palette },
];

const TITLES: Record<string, { title: string; subtitle: string }> = {
  '/hermes': { title: 'Inicio', subtitle: 'Tu tutor de estudio' },
  '/hermes/documentos': { title: 'Mis documentos', subtitle: 'Estudiar con archivos' },
  '/hermes/cursos': { title: 'Mis cursos', subtitle: 'Tus materias y archivos' },
  '/hermes/tutoria': { title: 'Tutoría de estudio', subtitle: 'Aprende todo el documento' },
  '/hermes/grupos': { title: 'Tutoría en grupo', subtitle: 'Hermes pregunta a varios' },
  '/hermes/hablar': { title: 'Conversar con Hermes', subtitle: 'Conversación por texto' },
  '/hermes/cuestionarios': { title: 'Cuestionarios', subtitle: 'Exámenes escritos' },
  '/hermes/progreso': { title: 'Mi progreso', subtitle: 'Lo que ya dominas' },
  '/hermes/juegos': { title: 'Jugando con Hermes', subtitle: 'Aprende jugando' },
  '/hermes/esquema': { title: 'Esquema jerárquico', subtitle: 'Temas y subtemas del archivo' },
  '/hermes/comunidad': { title: 'Comunidad', subtitle: 'Estudia con otras personas' },
  '/hermes/mensajes': { title: 'Mensajes', subtitle: 'Conversaciones privadas' },
  '/hermes/perfil': { title: 'Mi perfil', subtitle: 'Tu identidad académica' },
  '/hermes/personalizar': { title: 'Personaliza a Hermes', subtitle: 'Accesorios' },
  '/hermes/configuracion': { title: 'Configuración', subtitle: 'Tu cuenta y la app' },
};

const THEME_KEY = 'hermes-theme';

export default function HermesLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));

  const current = useMemo(
    () => TITLES[location.pathname] ?? { title: 'Hermes', subtitle: 'Tu tutor de estudio' },
    [location.pathname],
  );

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  // El tema de Hermes se guarda aparte para no mezclarlo con ETON LEX.
  useEffect(() => {
    const stored = localStorage.getItem(THEME_KEY);
    const next = stored ? stored === 'dark' : dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', next);
  };

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="px-4 pb-4 pt-5">
        <NavLink to="/hermes" className="flex items-center gap-3 rounded-2xl px-2 py-1.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line/70 bg-[#f5f5f7] p-1 shadow-soft">
            <img src="/hermes-icon-192.png" alt="Hermes" className="h-full w-full object-contain" />
          </span>
          <span className="min-w-0">
            <span className="block font-display text-[17px] leading-none tracking-[0.16em] text-fg">HERMES</span>
            <span className="mt-1 block text-[9.5px] font-medium uppercase leading-none tracking-[0.2em] text-fg/35">
              Tutor de estudio
            </span>
          </span>
        </NavLink>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4 no-scrollbar">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'group flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] leading-none transition-colors',
                isActive
                  ? 'bg-fg/[.06] font-medium text-fg shadow-[inset_0_0_0_1px_rgba(10,10,10,.045)] dark:bg-white/[.08]'
                  : 'text-fg/55 hover:bg-fg/[.035] hover:text-fg',
              )
            }
          >
            {({ isActive }) => (
              <>
                <item.icon
                  size={16}
                  strokeWidth={isActive ? 2 : 1.7}
                  className={cn('shrink-0 transition-colors', isActive ? 'text-fg' : 'text-fg/40 group-hover:text-fg/70')}
                />
                <span className="truncate">{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-line/70 p-3">
        <NavLink
          to="/hermes/configuracion"
          className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-fg/[.04]"
        >
          <Avatar name={user?.name} url={user?.avatarUrl} size={34} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight text-fg/90">{user?.name}</span>
            <span className="mt-0.5 block truncate text-[11px] leading-tight text-fg/35">Mi cuenta</span>
          </span>
        </NavLink>
        <button
          onClick={() => {
            logout();
            navigate('/hermes/entrar', { replace: true });
          }}
          className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] text-fg/35 hover:text-fg/70"
        >
          <LogOut size={13} /> Cerrar sesión
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative z-10 flex min-h-screen">
      <aside className="sidebar-glass sticky top-0 hidden h-screen w-[264px] shrink-0 lg:block">{sidebar}</aside>

      {menuOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm lg:hidden"
            onClick={() => setMenuOpen(false)}
          />
          <aside className="sidebar-glass fixed inset-y-0 left-0 z-50 w-[280px] shadow-lift lg:hidden">
            <button
              className="absolute right-3 top-4 rounded-lg p-2 text-fg/50"
              onClick={() => setMenuOpen(false)}
              aria-label="Cerrar menú"
            >
              <X size={18} />
            </button>
            {sidebar}
          </aside>
        </>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-bar sticky top-0 z-30 flex h-16 items-center gap-2 px-4 sm:px-6 lg:px-8">
          <button
            className="btn btn-ghost btn-sm -ml-1 lg:hidden"
            onClick={() => setMenuOpen(true)}
            aria-label="Abrir menú"
          >
            <Menu size={18} />
          </button>

          <NavLink
            to="/hermes"
            className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line/70 bg-[#f5f5f7] p-1 lg:hidden"
            aria-label="Inicio de Hermes"
          >
            <img src="/hermes-icon-192.png" alt="" className="h-full w-full object-contain" />
          </NavLink>

          <div className="min-w-0">
            <p className="truncate font-display text-[15px] leading-tight text-fg sm:text-base">{current.title}</p>
            <p className="mt-0.5 hidden truncate text-[11px] leading-tight text-fg/35 sm:block">{current.subtitle}</p>
          </div>

          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-fg/55 transition-colors hover:bg-fg/[.05] hover:text-fg"
              aria-label={dark ? 'Activar modo claro' : 'Activar modo oscuro'}
              title={dark ? 'Modo claro' : 'Modo oscuro'}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button onClick={() => navigate('/hermes/configuracion')} aria-label="Mi cuenta" className="ml-1">
              <Avatar name={user?.name} url={user?.avatarUrl} size={32} />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-8">
          <Outlet />
        </main>

        <nav className="glass-bar fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around border-t px-2 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 lg:hidden">
          {MOBILE_NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-[9.5px] transition-colors',
                  isActive ? 'text-fg' : 'text-fg/40',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      'flex h-7 w-9 items-center justify-center rounded-lg transition-colors',
                      isActive && 'bg-fg/[.07]',
                    )}
                  >
                    <item.icon size={18} strokeWidth={isActive ? 2.1 : 1.7} />
                  </span>
                  <span>{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
