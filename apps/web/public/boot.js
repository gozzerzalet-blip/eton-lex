/*
 * Arranque mínimo, servido como archivo externo para cumplir la CSP
 * (`script-src 'self'`). Se ejecuta antes de React para evitar destellos y para
 * que /hermes muestre su nombre e icono desde el primer instante.
 */
(function () {
  try {
    var earlyPath = window.location.pathname;
    var earlyHermes = earlyPath === '/hermes' || earlyPath.indexOf('/hermes/') === 0;
    if (localStorage.getItem(earlyHermes ? 'hermes-theme' : 'eton-theme') === 'dark') {
      document.documentElement.classList.add('dark');
    }
  } catch (e) {}

  try {
    var path = window.location.pathname;
    if (path !== '/hermes' && path.indexOf('/hermes/') !== 0) return;
    document.title = 'Hermes — Tu tutor de estudio';
    var titles = {
      '/hermes/documentos': 'Mis documentos — Hermes',
      '/hermes/hablar': 'Hablar con Hermes',
      '/hermes/cuestionarios': 'Cuestionarios — Hermes',
      '/hermes/progreso': 'Mi progreso — Hermes',
      '/hermes/comunidad': 'Comunidad — Hermes',
      '/hermes/personalizar': 'Personaliza a Hermes',
      '/hermes/configuracion': 'Configuración — Hermes',
      '/hermes/entrar': 'Entrar — Hermes'
    };
    if (titles[path]) document.title = titles[path];
    var set = function (selector, attr, value) {
      var el = document.querySelector(selector);
      if (el) el.setAttribute(attr, value);
    };
    set('#app-icon-svg', 'href', '/hermes-favicon.svg?v=1');
    set('#app-icon-32', 'href', '/hermes-favicon-32.png?v=1');
    set('#app-icon-16', 'href', '/hermes-favicon-16.png?v=1');
    set('#app-apple-icon', 'href', '/hermes-apple-touch-icon.png?v=1');
    set('#app-manifest', 'href', '/hermes.webmanifest');
    set('meta[name="application-name"]', 'content', 'Hermes');
    set('meta[name="apple-mobile-web-app-title"]', 'content', 'Hermes');
    set('meta[name="description"]', 'content', 'Hermes es tu tutor de estudio: lee tus documentos, te pregunta, escucha tus respuestas y te corrige solo con lo que está escrito en tu material.');
  } catch (e) {}
})();
