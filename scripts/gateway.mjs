/**
 * Puerta de entrada estable para el desarrollo de Hermes.
 *
 * Escucha siempre en el puerto público (4000) y reenvía al proceso de la API
 * (4101). Si la API se está reiniciando —porque `tsx watch` recargó un archivo
 * o porque el proceso murió— la puerta reintenta la petición durante unos
 * segundos en vez de devolver un error. Así la aplicación sigue usable
 * mientras se edita el código.
 *
 * Uso:
 *   node scripts/gateway.mjs            # API en modo desarrollo (tsx watch)
 *   node scripts/gateway.mjs --dist     # API compilada (dist/server.js)
 *
 * Sin dependencias: solo Node.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const publicPort = Number(process.env.GATEWAY_PORT || 4000);
const upstreamPort = Number(process.env.UPSTREAM_PORT || 4101);
const mode = process.argv.includes('--dist') || process.env.UPSTREAM_MODE === 'dist' ? 'dist' : 'dev';
const logDir = process.env.GATEWAY_LOG_DIR || path.join(root, 'apps', 'api', 'data', 'logs');
fs.mkdirSync(logDir, { recursive: true });

const state = {
  startedAt: new Date().toISOString(),
  mode,
  upstreamPort,
  apiPid: null,
  restarts: 0,
  lastStartAt: null,
  lastExitAt: null,
};

let child = null;
let shuttingDown = false;
let restartTimer = null;
let watcher = null;
let watchTimer = null;
let childStartedAt = 0;
let lastUptimeMs = null;
let intentionalRestart = false;
let lastRestartAt = 0;
let lastSourceStamp = '';

/** Huella del árbol de código: evita recargar dos veces por el mismo guardado. */
function sourceStamp() {
  const parts = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|json)$/.test(entry.name)) {
        const stat = fs.statSync(full);
        parts.push(`${full}:${stat.mtimeMs}:${stat.size}`);
      }
    }
  };
  try {
    walk(path.join(root, 'apps', 'api', 'src'));
  } catch {
    // Si el árbol está a medio guardar, se usa la marca de tiempo general.
    return String(Date.now());
  }
  return crypto.createHash('sha1').update(parts.sort().join('|')).digest('hex');
}

function log(message) {
  console.log(`[gateway ${new Date().toLocaleTimeString('es-PE')}] ${message}`);
}

function startApi() {
  if (shuttingDown) return;
  const out = fs.openSync(path.join(logDir, 'api.out.log'), 'a');
  const err = fs.openSync(path.join(logDir, 'api.err.log'), 'a');
  const env = { ...process.env, PORT: String(upstreamPort), NODE_ENV: process.env.NODE_ENV || 'development' };
  const args =
    mode === 'dev'
      ? [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'apps/api/src/server.ts']
      : ['apps/api/dist/server.js'];
  log(`iniciando API (${mode}) en el puerto ${upstreamPort}`);
  child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', out, err] });
  childStartedAt = Date.now();
  state.apiPid = child.pid ?? null;
  state.lastStartAt = new Date().toISOString();
  state.watching = Boolean(watcher);

  child.on('exit', (code, signal) => {
    lastUptimeMs = Date.now() - childStartedAt;
    state.lastExitAt = new Date().toISOString();
    state.apiPid = null;
    if (shuttingDown) return;
    state.restarts += 1;
    // Una recarga pedida por un cambio de archivo vuelve enseguida; una caída
    // real espera algo más para no reiniciar en bucle mientras se corrige.
    const deliberate = intentionalRestart;
    intentionalRestart = false;
    const delay = deliberate ? 100 : lastUptimeMs < 5000 ? 1500 : 350;
    log(`la API terminó (código ${code ?? '?'}${signal ? `, señal ${signal}` : ''}); reinicio en ${delay} ms`);
    restartTimer = setTimeout(startApi, delay);
  });
  child.on('error', (error) => log(`no se pudo iniciar la API: ${error.message}`));
}

function restartApi(reason) {
  if (shuttingDown) return;
  // Varios eventos del mismo guardado no deben encadenar varias recargas.
  if (Date.now() - lastRestartAt < 1500) return;
  const stamp = sourceStamp();
  if (stamp === lastSourceStamp) return;
  lastSourceStamp = stamp;
  lastRestartAt = Date.now();
  intentionalRestart = true;
  log(`recargando API: ${reason}`);
  if (child) child.kill();
  else startApi();
}

/**
 * En modo desarrollo la puerta vigila `apps/api/src` y reinicia la API cuando
 * cambia un archivo. A diferencia de `tsx watch`, si el proceso muere por un
 * error la puerta también lo levanta otra vez.
 */
function watchSources() {
  if (mode !== 'dev') return;
  try {
    watcher = fs.watch(path.join(root, 'apps', 'api', 'src'), { recursive: true }, (_event, file) => {
      if (file && !/\.(ts|tsx|js|json)$/.test(String(file))) return;
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => restartApi(`cambió ${file ?? 'un archivo'}`), 300);
    });
    log('vigilando apps/api/src (recarga automática)');
  } catch (error) {
    log(`no se pudo vigilar el código: ${error.message}`);
  }
}

function upstreamHeaders(req) {
  const headers = { ...req.headers };
  delete headers['proxy-connection'];
  headers['x-forwarded-for'] = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '');
  headers['x-forwarded-proto'] = String(req.headers['x-forwarded-proto'] || 'http');
  headers['x-forwarded-host'] = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  return headers;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function collectBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let overflow = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) overflow = true;
      if (!overflow) chunks.push(chunk);
    });
    req.on('end', () => resolve(overflow ? null : Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}

function sendOnce(req, res, body) {
  return new Promise((resolve, reject) => {
    const headers = upstreamHeaders(req);
    if (body !== null) {
      delete headers['transfer-encoding'];
      headers['content-length'] = String(body.length);
    }
    const upstream = http.request(
      { host: '127.0.0.1', port: upstreamPort, method: req.method, path: req.url, headers },
      (answer) => {
        res.writeHead(answer.statusCode || 502, answer.headers);
        answer.pipe(res);
        answer.on('end', resolve);
        answer.on('error', reject);
        res.on('close', () => answer.destroy());
      },
    );
    upstream.on('error', reject);
    if (body !== null) upstream.end(body);
    else {
      req.pipe(upstream);
      req.on('error', reject);
    }
  });
}

async function proxy(req, res) {
  const declared = Number(req.headers['content-length'] || 0);
  const hasBody =
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    (declared > 0 || Boolean(req.headers['transfer-encoding']));
  let body = null;
  if (!hasBody) body = Buffer.alloc(0);
  else if (declared > 0 && declared <= 1024 * 1024) body = await collectBody(req, 1024 * 1024);
  const canRetry = body !== null;
  const attempts = canRetry ? 25 : 1;

  // Hasta 25 intentos × 200 ms = 5 s esperando a que la API vuelva.
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await sendOnce(req, res, body);
      return;
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (attempt === attempts - 1) break;
      await sleep(200);
    }
  }
  if (!res.headersSent) {
    res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'retry-after': '2' });
    res.end(
      JSON.stringify({
        error: {
          code: 'SERVER_RESTARTING',
          message: 'Hermes se está actualizando. Vuelve a intentarlo en un par de segundos.',
        },
      }),
    );
  } else {
    res.destroy();
  }
}

const server = http.createServer((req, res) => {
  if (req.url === '/__gateway') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, ...state }, null, 2));
    return;
  }
  // El cuerpo se leyó antes de llamar a proxy; si no, proxy lo hace.
  void proxy(req, res);
});

server.on('upgrade', (req, socket, head) => {
  const upstream = net.connect(upstreamPort, '127.0.0.1', () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (const [key, value] of Object.entries(upstreamHeaders(req))) {
      if (value === undefined) continue;
      lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value}`);
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

server.on('error', (error) => {
  log(`no se pudo abrir el puerto ${publicPort}: ${error.message}`);
  process.exit(1);
});

function shutdown() {
  shuttingDown = true;
  if (restartTimer) clearTimeout(restartTimer);
  if (watchTimer) clearTimeout(watchTimer);
  watcher?.close();
  log('cerrando…');
  server.close(() => process.exit(0));
  child?.kill();
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

watchSources();
lastSourceStamp = watcher ? sourceStamp() : '';
startApi();
server.listen(publicPort, () => {
  log(`Hermes disponible en http://localhost:${publicPort} → API ${mode} en ${upstreamPort}`);
});
