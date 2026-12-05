/**
 * La web se sirve con `Content-Security-Policy: script-src 'self'`.
 *
 * Un `<script>` inline (o un `onclick=`) no se ejecuta en producción y deja
 * errores en la consola, además de romper el tema y la marca de Hermes antes de
 * que cargue React. Estas pruebas fallan si vuelve a colarse uno.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..', '..');
const webRoot = path.resolve(repoRoot, 'apps', 'web');
const indexHtml = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(webRoot, 'public', 'sw.js'), 'utf8');
test('index.html no tiene scripts inline ejecutables', () => {
    const inline = [
        ...indexHtml.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/g),
    ];
    assert.equal(inline.length, 0, 'mueve el código a /boot.js: la CSP solo permite script-src self');
    assert.match(indexHtml, /<script src="\/boot\.js"><\/script>/, 'index.html debe cargar /boot.js');
    assert.ok(fs.existsSync(path.join(webRoot, 'public', 'boot.js')), 'falta public/boot.js');
});
test('la página sin conexión no depende de manejadores inline', () => {
    assert.doesNotMatch(sw, /onclick\s*=/, 'la CSP bloquea onclick inline');
    assert.match(sw, /<a class="retry" href="\/">/, 'el reintento debe ser un enlace');
});
test('el service worker precachea el arranque', () => {
    assert.match(sw, /'\/boot\.js'/, 'boot.js debe estar en SHELL_ASSETS para funcionar sin red');
});
//# sourceMappingURL=web-csp.test.js.map