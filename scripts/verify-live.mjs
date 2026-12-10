#!/usr/bin/env node
/**
 * Comprueba que el servicio público esté sirviendo exactamente el commit que
 * se acaba de publicar. Se usa en CI después de empujar `main`: Suga reconstruye
 * la imagen y el nuevo contenedor expone `commit` en /api/system/health.
 *
 * Uso:
 *   node scripts/verify-live.mjs --commit <sha> [--url <url>] [--timeout-minutes 25]
 *
 * Sin `--commit` usa GITHUB_SHA o COMMIT_SHA. Si no hay SHA, omite esa
 * comprobación (útil en local) y solo valida salud + frontend.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const base = (arg('url', process.env.PUBLIC_WEB_URL) || 'https://a7yp4cd07ujg-production-zay69hs2.us-central1.suga.run').replace(/\/+$/, '');
const expectedCommit = arg('commit', process.env.GITHUB_SHA || process.env.COMMIT_SHA || '');
const timeoutMinutes = Number(arg('timeout-minutes', process.env.DEPLOY_TIMEOUT_MINUTES || '25'));
const intervalMs = Number(arg('interval-seconds', '15')) * 1000;
const deadline = Date.now() + timeoutMinutes * 60_000;

const repoRoot = path.resolve(import.meta.dirname, '..');
const webDist = path.join(repoRoot, 'apps', 'web', 'dist');
let expectedAsset = '';
try {
  const html = fs.readFileSync(path.join(webDist, 'index.html'), 'utf8');
  expectedAsset = (html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/) || [])[0] || '';
} catch {
  // En un checkout sin build no se puede comparar el asset; el commit basta.
}

const get = async (pathname) => {
  const url = `${base}${pathname}${pathname.includes('?') ? '&' : '?'}verify=${Date.now()}`;
  const response = await fetch(url, {
    cache: 'no-store',
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(20_000),
  });
  return { response, text: await response.text() };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let lastReason = '';
let attempt = 0;

while (Date.now() < deadline) {
  attempt += 1;
  const problems = [];
  try {
    const health = await get('/api/system/health');
    if (health.response.status !== 200) {
      problems.push(`health HTTP ${health.response.status}`);
    } else {
      const json = JSON.parse(health.text);
      if (!json.ok) problems.push('health ok=false');
      if (json.database !== 'ok') problems.push(`database=${json.database}`);
      if (expectedCommit && json.commit !== expectedCommit) {
        problems.push(`commit=${json.commit || 'sin dato'} (esperado ${expectedCommit.slice(0, 12)})`);
      }
    }

    const home = await get('/');
    if (home.response.status !== 200) {
      problems.push(`frontend HTTP ${home.response.status}`);
    } else if (expectedAsset && !home.text.includes(expectedAsset)) {
      problems.push(`frontend aún no incluye ${expectedAsset}`);
    }

    const sw = await get('/sw.js');
    const cache = sw.response.headers.get('cache-control') || '';
    if (sw.response.status !== 200) problems.push(`sw.js HTTP ${sw.response.status}`);
    if (!cache.includes('no-store')) problems.push(`sw.js cache-control=${cache || 'ausente'}`);
  } catch (error) {
    problems.push(error.message);
  }

  if (problems.length === 0) {
    console.log(`OK: ${base} sirve el commit ${expectedCommit ? expectedCommit.slice(0, 12) : '(sin SHA)'} y el frontend esperado.`);
    process.exit(0);
  }

  const reason = problems.join('; ');
  if (reason !== lastReason) {
    console.log(`[${new Date().toISOString()}] esperando despliegue (intento ${attempt}): ${reason}`);
    lastReason = reason;
  }
  await sleep(intervalMs);
}

console.error(`FALLO: ${base} no sirvió el commit esperado en ${timeoutMinutes} minutos.`);
if (lastReason) console.error(`Último estado: ${lastReason}`);
process.exit(1);
