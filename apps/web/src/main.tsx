import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import App from './App';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <Toaster position="top-center" theme="dark" richColors closeButton />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);

// PWA: en producción se registra el service worker que da soporte offline
// y permite instalar ETON LEX como aplicación. En desarrollo se omite para
// no interferir con el HMR de Vite.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Cuando el service worker nuevo toma el control, se recarga una sola vez
  // para que el estudiante vea de inmediato la versión publicada.
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        // Si hay una versión nueva esperando, se activa sin bloquear la sesión.
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              worker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });

        // Cada publicación tiene un service worker nuevo. Se busca al volver a
        // la pestaña, al recuperar la conexión y cada minuto, para que el
        // estudiante reciba la versión publicada sin quedarse con archivos
        // viejos si dejó la aplicación abierta mucho tiempo.
        const checkForUpdate = () => {
          if (document.visibilityState !== 'visible') return;
          registration.update().catch(() => undefined);
        };
        window.setInterval(checkForUpdate, 60_000);
        document.addEventListener('visibilitychange', checkForUpdate);
        window.addEventListener('online', checkForUpdate);
      })
      .catch(() => {
        /* el registro del service worker es opcional: la app funciona sin él */
      });
  });
}
