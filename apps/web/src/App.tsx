import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import HermesLayout from './components/HermesLayout';
import { TempleMark } from './components/TempleMark';
import { useAuth } from './lib/store';
import Login from './pages/Login';
import Register from './pages/Register';
import HermesAuth from './pages/HermesAuth';
import HermesSettings from './pages/HermesSettings';
import HermesNotFound from './pages/HermesNotFound';
import Dashboard from './pages/Dashboard';
import AiChat from './pages/AiChat';
import Tutor from './pages/Tutor';
import Hermes from './pages/Hermes';
import HermesDocuments from './pages/HermesDocuments';
import HermesCourses from './pages/HermesCourses';
import HermesChat from './pages/HermesChat';
import HermesTutor from './pages/HermesTutor';
import HermesGroups from './pages/HermesGroups';
import HermesExams from './pages/HermesExams';
import HermesProgress from './pages/HermesProgress';
import HermesCustomize from './pages/HermesCustomize';
import HermesGames from './pages/HermesGames';
import HermesOutline from './pages/HermesOutline';
import HermesProfile from './pages/HermesProfile';
import LibraryPage from './pages/Library';
import NormDetail from './pages/NormDetail';
import NewsPage from './pages/News';
import NewsDetail from './pages/NewsDetail';
import UpdatesPage from './pages/Updates';
import Community from './pages/Community';
import Messages from './pages/Messages';
import Rooms from './pages/Rooms';
import Room from './pages/Room';
import Profile from './pages/Profile';
import SettingsPage from './pages/Settings';
import Admin from './pages/Admin';
import NotFound from './pages/NotFound';
import { AboutPage, PrivacyPage, TermsPage } from './pages/Legal';

const PUBLIC_PATHS = new Set(['/login', '/registro', '/acerca', '/privacidad', '/terminos']);

const HERMES_TITLES: Record<string, string> = {
  '/hermes': 'Hermes — Tu tutor de estudio',
  '/hermes/documentos': 'Mis documentos — Hermes',
  '/hermes/cursos': 'Mis cursos — Hermes',
  '/hermes/hablar': 'Hablar con Hermes',
  '/hermes/tutoria': 'Tutoría de estudio — Hermes',
  '/hermes/grupos': 'Tutoría en grupo — Hermes',
  '/hermes/cuestionarios': 'Cuestionarios — Hermes',
  '/hermes/progreso': 'Mi progreso — Hermes',
  '/hermes/juegos': 'Jugando con Hermes',
  '/hermes/esquema': 'Esquema jerárquico — Hermes',
  '/hermes/comunidad': 'Comunidad — Hermes',
  '/hermes/mensajes': 'Mensajes — Hermes',
  '/hermes/perfil': 'Mi perfil — Hermes',
  '/hermes/personalizar': 'Personaliza a Hermes',
  '/hermes/configuracion': 'Configuración — Hermes',
  '/hermes/entrar': 'Entrar — Hermes',
};

const HERMES_DESCRIPTION =
  'Hermes es tu tutor de estudio: lee tus documentos, te pregunta, escucha tus respuestas y te corrige solo con lo que está escrito en tu material.';


const TITLES: Record<string, string> = {
  '/login': 'Acceso — ETON LEX',
  '/registro': 'Crear cuenta — ETON LEX',
  '/acerca': 'Acerca de ETON LEX — Creada por Zalet Gozzer',
  '/privacidad': 'Política de privacidad — ETON LEX',
  '/terminos': 'Términos de uso — ETON LEX',
};

const DESCRIPTIONS: Record<string, string> = {
  '/login':
    'Ingresa a ETON LEX, la plataforma jurídica para estudiantes de Derecho del Perú: legislación con enlace a la fuente oficial, ETON AI que cita fuentes y comunidad académica privada.',
  '/registro':
    'Crea tu cuenta en ETON LEX: biblioteca normativa peruana, ETON AI con fuentes, comunidad de estudio y app instalable. Plataforma creada por Zalet Gozzer.',
  '/acerca':
    'Conoce ETON LEX, la plataforma jurídica peruana creada por Zalet Gozzer para estudiantes de Derecho, con compromiso de información verificable y privacidad.',
  '/privacidad':
    'Política de privacidad de ETON LEX: qué datos tratamos, con qué finalidad y cómo ejercer tus derechos conforme a la Ley N.º 29733 del Perú.',
  '/terminos':
    'Términos de uso de ETON LEX: condiciones de acceso, uso aceptable, contenido del usuario, información jurídica y responsabilidad.',
};

function Splash({ hermes }: { hermes: boolean }) {
  if (hermes) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-5">
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-3xl border border-line/70 bg-[#f5f5f7] p-2 shadow-[0_18px_38px_-24px_rgba(0,0,0,.9)]">
            <img src="/hermes-icon-192.png" alt="Hermes" className="h-full w-full object-contain" />
          </div>
          <div className="text-center">
            <p className="font-display text-lg tracking-[0.18em] text-fg/80">HERMES</p>
            <p className="mt-1 text-[10px] uppercase tracking-[0.24em] text-fg/30">Tu tutor de estudio</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="flex flex-col items-center gap-5">
        <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-line/80 bg-paper text-fg shadow-[0_18px_38px_-24px_rgba(0,0,0,.9)]">
          <TempleMark className="h-9 w-9" />
          <span className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/60 dark:ring-white/10" />
        </div>
        <div className="text-center">
          <p className="font-display text-lg tracking-[0.18em] text-fg/80">ETON LEX</p>
          <p className="mt-1 text-[10px] uppercase tracking-[0.24em] text-fg/30">El Derecho, siempre a tu alcance</p>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const { user, ready, bootstrap } = useAuth();
  const location = useLocation();

  useEffect(() => {
    bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.lang = 'es-PE';
  }, []);

  useEffect(() => {
    const isHermesPath = location.pathname === '/hermes' || location.pathname.startsWith('/hermes/');
    const key = isHermesPath ? 'hermes-theme' : 'eton-theme';
    const theme = isHermesPath ? null : (user as { theme?: string } | null)?.theme;
    const stored = localStorage.getItem(key);
    const dark = (theme ?? stored ?? 'light') === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    if (theme) localStorage.setItem(key, dark ? 'dark' : 'light');
  }, [user, location.pathname]);

  // SEO: solo las páginas públicas se indexan. Las rutas con sesión
  // (panel, mensajes, perfiles, conversaciones, administración) quedan
  // fuera de los buscadores, además de estar bloqueadas en robots.txt.
  useEffect(() => {
    const isHermes = location.pathname === '/hermes' || location.pathname.startsWith('/hermes/');
    const isPublic = PUBLIC_PATHS.has(location.pathname);

    let robots = document.head.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.setAttribute('name', 'robots');
      document.head.appendChild(robots);
    }
    robots.setAttribute('content', isPublic ? 'index,follow,max-image-preview:large' : 'noindex,nofollow');

    const canonical = document.head.querySelector('link[rel="canonical"]');
    if (canonical) {
      canonical.setAttribute(
        'href',
        isHermes
          ? `${window.location.origin}${location.pathname}`
          : `${window.location.origin}${isPublic ? location.pathname : '/login'}`,
      );
    }

    let description = document.head.querySelector('meta[name="description"]');
    if (!description) {
      description = document.createElement('meta');
      description.setAttribute('name', 'description');
      document.head.appendChild(description);
    }

    // Hermes tiene identidad propia: título, descripción, icono y manifiesto
    // no deben mostrar la marca de ETON LEX en la pestaña ni al instalarlo.
    const icon = document.head.querySelector<HTMLLinkElement>('#app-icon-svg');
    const icon32 = document.head.querySelector<HTMLLinkElement>('#app-icon-32');
    const icon16 = document.head.querySelector<HTMLLinkElement>('#app-icon-16');
    const appleIcon = document.head.querySelector<HTMLLinkElement>('#app-apple-icon');
    const manifest = document.head.querySelector<HTMLLinkElement>('#app-manifest');
    const appName = document.head.querySelector<HTMLMetaElement>('meta[name="application-name"]');
    const appleName = document.head.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');

    if (isHermes) {
      document.title = HERMES_TITLES[location.pathname] ?? 'Hermes — Tu tutor de estudio';
      description.setAttribute('content', HERMES_DESCRIPTION);
      icon?.setAttribute('href', '/hermes-favicon.svg?v=1');
      icon32?.setAttribute('href', '/hermes-favicon-32.png?v=1');
      icon16?.setAttribute('href', '/hermes-favicon-16.png?v=1');
      appleIcon?.setAttribute('href', '/hermes-apple-touch-icon.png?v=1');
      manifest?.setAttribute('href', '/hermes.webmanifest');
      appName?.setAttribute('content', 'Hermes');
      appleName?.setAttribute('content', 'Hermes');
      return;
    }

    document.title = TITLES[location.pathname] ?? 'ETON LEX — El Derecho, siempre a tu alcance';
    description.setAttribute(
      'content',
      DESCRIPTIONS[location.pathname] ?? 'ETON LEX, plataforma jurídica para estudiantes de Derecho del Perú. Creada por Zalet Gozzer.',
    );
    icon?.setAttribute('href', '/favicon.svg');
    icon32?.setAttribute('href', '/favicon-32.png');
    icon16?.setAttribute('href', '/favicon-16.png');
    appleIcon?.setAttribute('href', '/apple-touch-icon.png');
    manifest?.setAttribute('href', '/manifest.webmanifest');
    appName?.setAttribute('content', 'ETON LEX');
    appleName?.setAttribute('content', 'ETON LEX');
  }, [location.pathname]);

  if (!ready) return <Splash hermes={location.pathname === '/hermes' || location.pathname.startsWith('/hermes/')} />;

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/registro" element={user ? <Navigate to="/" replace /> : <Register />} />
      <Route path="/hermes/entrar" element={user ? <Navigate to="/hermes" replace /> : <HermesAuth />} />
      <Route path="/acerca" element={<AboutPage />} />
      <Route path="/privacidad" element={<PrivacyPage />} />
      <Route path="/terminos" element={<TermsPage />} />
      <Route
        element={
          user ? <HermesLayout /> : <Navigate to="/hermes/entrar" replace state={{ from: location.pathname }} />
        }
      >
        <Route path="/hermes" element={<Hermes />} />
        <Route path="/hermes/documentos" element={<HermesDocuments />} />
        <Route path="/hermes/cursos" element={<HermesCourses />} />
        <Route path="/hermes/hablar" element={<HermesChat />} />
        <Route path="/hermes/tutoria" element={<HermesTutor />} />
        <Route path="/hermes/grupos" element={<HermesGroups />} />
        <Route path="/hermes/cuestionarios" element={<HermesExams />} />
        <Route path="/hermes/progreso" element={<HermesProgress />} />
        <Route path="/hermes/juegos" element={<HermesGames />} />
        <Route path="/hermes/esquema" element={<HermesOutline />} />
        <Route path="/hermes/comunidad" element={<Community />} />
        <Route path="/hermes/mensajes" element={<Messages />} />
        <Route path="/hermes/mensajes/:id" element={<Messages />} />
        <Route path="/hermes/perfil" element={<HermesProfile />} />
        <Route path="/hermes/perfil/:id" element={<Profile />} />
        <Route path="/hermes/personalizar" element={<HermesCustomize />} />
        <Route path="/hermes/configuracion" element={<HermesSettings />} />
        <Route path="/hermes/*" element={<HermesNotFound />} />
      </Route>
      <Route
        element={
          user ? <Layout /> : <Navigate to="/login" replace state={{ from: location.pathname }} />
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="/ai" element={<AiChat />} />
        <Route path="/tutor" element={<Tutor />} />
        <Route path="/biblioteca" element={<LibraryPage />} />
        <Route path="/biblioteca/:slug" element={<NormDetail />} />
        <Route path="/noticias" element={<NewsPage />} />
        <Route path="/noticias/:id" element={<NewsDetail />} />
        <Route path="/actualizaciones" element={<UpdatesPage />} />
        <Route path="/comunidad" element={<Community />} />
        <Route path="/mensajes" element={<Messages />} />
        <Route path="/mensajes/:id" element={<Messages />} />
        <Route path="/salas" element={<Rooms />} />
        <Route path="/sala/:id" element={<Room />} />
        <Route path="/perfil" element={<Profile />} />
        <Route path="/perfil/:id" element={<Profile />} />
        <Route path="/configuracion" element={<SettingsPage />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
