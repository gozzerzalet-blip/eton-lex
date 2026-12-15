import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(apiRoot, '..', '..');
// Carga .env del monorepo y, si existe, el local de la API.
for (const file of [path.join(repoRoot, '.env'), path.join(apiRoot, '.env')]) {
    if (fs.existsSync(file))
        dotenv.config({ path: file, override: false });
}
const bool = (v, fallback = false) => v === undefined ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
const int = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
};
// Proveedores que funcionan sin clave de API: un servidor local (Ollama) o un
// punto de acceso comunitario sin registro (Pollinations).
const NO_KEY_PROVIDERS = new Set(['ollama', 'pollinations']);
const cleanProvider = (value) => (value ?? '').trim().toLowerCase();
const envText = (value) => (value ?? '').trim();
/**
 * Integración oficial con OpenAI. Si el operador define `OPENAI_API_KEY` (o
 * `AI_PROVIDER=openai`), Hermes usa la API oficial y sus nombres de variable
 * habituales. `AI_*` siempre manda cuando está definido.
 */
const requestedProvider = cleanProvider(process.env.AI_PROVIDER);
const openAiAlias = requestedProvider === '' && Boolean(envText(process.env.OPENAI_API_KEY));
const primaryProvider = requestedProvider || (openAiAlias ? 'openai' : '');
/** La URL oficial (o vacía, que el proveedor resuelve a OpenAI). */
const isOfficialOpenAi = (baseUrl) => baseUrl === '' || /(^|\.)api\.openai\.com/i.test(baseUrl);
const providerBaseUrl = (provider) => {
    const explicit = envText(process.env.AI_BASE_URL);
    if (explicit)
        return explicit;
    return provider === 'openai' ? envText(process.env.OPENAI_BASE_URL) : '';
};
const providerModel = (provider, baseUrl) => {
    const explicit = envText(process.env.AI_MODEL);
    if (explicit)
        return explicit;
    if (provider !== 'openai' || !isOfficialOpenAi(baseUrl))
        return '';
    return envText(process.env.OPENAI_MODEL) || 'gpt-4o-mini';
};
/**
 * La clave `OPENAI_API_KEY` solo se envía a la API oficial. Si `AI_BASE_URL`
 * apunta a Groq u otro servicio compatible, se exige su propia `AI_API_KEY`:
 * así una clave de OpenAI nunca viaja a un servidor de terceros.
 */
const providerApiKey = (provider, baseUrl) => {
    const explicit = envText(process.env.AI_API_KEY);
    if (explicit)
        return explicit;
    if (provider !== 'openai' || !isOfficialOpenAi(baseUrl))
        return '';
    return envText(process.env.OPENAI_API_KEY);
};
/**
 * Nombre de la variable de la que salió la clave, nunca su valor. Permite
 * detectar desde fuera si Suga sigue usando una `AI_API_KEY` vieja aunque se
 * haya configurado una `OPENAI_API_KEY` nueva: `AI_*` tiene prioridad.
 */
const providerKeySource = (provider, baseUrl) => {
    if (envText(process.env.AI_API_KEY))
        return 'AI_API_KEY';
    if (provider === 'openai' && isOfficialOpenAi(baseUrl) && envText(process.env.OPENAI_API_KEY)) {
        return 'OPENAI_API_KEY';
    }
    return NO_KEY_PROVIDERS.has(provider) ? 'none' : 'missing';
};
/**
 * Pollinations cambió sus modelos gratuitos: `openai` ya no resuelve y la API
 * responde 400 («Invalid model or alias»). El modelo vigente sin clave es
 * `openai-fast` (alias `gpt-oss`, entre otros). Si una instalación antigua
 * conserva `openai` o `mistral`, se traduce al modelo que sí responde para no
 * caer siempre al generador local.
 */
const workingModel = (provider, model) => {
    if (provider !== 'pollinations')
        return model;
    const normalized = model.trim().toLowerCase();
    if (!normalized)
        return '';
    if (['openai', 'mistral', 'gpt-oss', 'gpt-oss-20b', 'ovh-reasoning'].includes(normalized)) {
        return 'openai-fast';
    }
    return model.trim();
};
/** Un proveedor solo está listo si tiene nombre, modelo y credencial cuando toca. */
const providerReady = ({ provider, model, apiKey }) => provider !== '' && provider !== 'none' && Boolean(model)
    && (NO_KEY_PROVIDERS.has(provider) || Boolean(apiKey));
const primaryBaseUrl = providerBaseUrl(primaryProvider);
const primarySeed = {
    provider: primaryProvider,
    model: workingModel(primaryProvider, providerModel(primaryProvider, primaryBaseUrl)),
    baseUrl: primaryBaseUrl,
    apiKey: providerApiKey(primaryProvider, primaryBaseUrl),
};
const fallbackProvider = cleanProvider(process.env.AI_FALLBACK_PROVIDER);
const fallbackBaseUrl = envText(process.env.AI_FALLBACK_BASE_URL);
const fallbackSeed = {
    provider: fallbackProvider,
    model: workingModel(fallbackProvider, envText(process.env.AI_FALLBACK_MODEL)),
    baseUrl: fallbackBaseUrl,
    apiKey: envText(process.env.AI_FALLBACK_API_KEY) || providerApiKey(fallbackProvider, fallbackBaseUrl),
};
/**
 * En Suga se documentó `AI_PROVIDER=none` con un respaldo gratuito. Antes ese
 * respaldo nunca se usaba en el chat: `providerInfo().configured` era falso y
 * la conversación caía directo en «Modo biblioteca». Si no hay principal pero
 * sí un respaldo listo, ese respaldo pasa a ser el proveedor principal.
 */
const useFallbackAsPrimary = primarySeed.provider === 'none' && providerReady(fallbackSeed);
const activePrimary = useFallbackAsPrimary ? fallbackSeed : primarySeed;
const activeFallback = useFallbackAsPrimary
    ? { provider: '', model: '', baseUrl: '', apiKey: '' }
    : fallbackSeed;
/**
 * Voz neuronal: ElevenLabs permite clonar la muestra que envió el usuario;
 * OpenAI ofrece una voz masculina natural sin clonación; XTTS clona la muestra
 * al instante en un espacio público de Hugging Face, sin clave ni pago.
 *
 * Si no hay ninguna clave, XTTS es el motor por defecto: Hermes habla con un
 * clon de la muestra oficial, nunca con una voz genérica. `HERMES_TTS_PROVIDER`
 * sigue mandando: `none` deja el motor apagado y `elevenlabs`/`openai` usan su
 * clave cuando existe.
 */
const requestedTtsProvider = cleanProvider(process.env.HERMES_TTS_PROVIDER);
const resolvedTtsProvider = requestedTtsProvider === 'elevenlabs'
    ? (process.env.ELEVENLABS_API_KEY ? 'elevenlabs' : 'none')
    : requestedTtsProvider === 'openai'
        ? (process.env.OPENAI_TTS_API_KEY || process.env.OPENAI_API_KEY ? 'openai' : 'none')
        : requestedTtsProvider === 'xtts'
            ? 'xtts'
            : requestedTtsProvider === 'none'
                ? 'none'
                : process.env.ELEVENLABS_API_KEY
                    ? 'elevenlabs'
                    : process.env.OPENAI_TTS_API_KEY || process.env.OPENAI_API_KEY
                        ? 'openai'
                        : 'xtts';
/**
 * Un rol de modelo puede apuntar a un proveedor distinto del principal. Si no
 * se configura, el rol usa el modelo principal: nunca se anuncia un modelo que
 * no está realmente conectado.
 */
const roleConfig = (prefix) => ({
    provider: cleanProvider(process.env[`${prefix}_PROVIDER`]),
    model: workingModel(cleanProvider(process.env[`${prefix}_PROVIDER`]), process.env[`${prefix}_MODEL`] ?? ''),
    baseUrl: process.env[`${prefix}_BASE_URL`] ?? '',
    apiKey: process.env[`${prefix}_API_KEY`] ?? '',
    get configured() {
        return this.provider !== '' && this.provider !== 'none' && Boolean(this.model)
            && (NO_KEY_PROVIDERS.has(this.provider) || Boolean(this.apiKey));
    },
});
/**
 * Fuentes públicas predeterminadas de ETON NEWS, todas en español. No requieren
 * clave ni pago y cubren cambios legales, derechos humanos y actualidad mundial.
 * `NEWS_FEEDS` las reemplaza por completo cuando se define.
 */
const DEFAULT_NEWS_FEEDS = [
    'https://iuslatin.pe/feed/|nacional|Actualidad jurídica|IUSLatin.pe',
    'https://feeds.bbci.co.uk/mundo/rss.xml|internacional|Actualidad mundial|BBC Mundo',
    'https://news.un.org/feed/subscribe/es/news/all/rss.xml|internacional|Derecho internacional|Noticias ONU',
    'https://www.hrw.org/es/rss.xml|internacional|Derechos humanos|Human Rights Watch',
    'https://eur-lex.europa.eu/ES/display-feed.rss?rssId=165|internacional|Nuevas leyes y derogaciones|EUR-Lex DO L',
    'https://eur-lex.europa.eu/ES/display-feed.rss?rssId=162|internacional|Legislación UE|EUR-Lex Legislación',
];
const dataDir = process.env.DATA_DIR ?? path.join(apiRoot, 'data');
// Enlaces públicos usados antes de un dominio propio. Se redirigen a
// PUBLIC_WEB_URL conservando ruta y parámetros, sin generar versiones nuevas.
const DEFAULT_LEGACY_PUBLIC_URLS = 'https://a7yp4cd07ujg-production-zay69hs2.us-central1.suga.run';
export const config = {
    env: process.env.NODE_ENV ?? 'development',
    isProd: process.env.NODE_ENV === 'production',
    port: int(process.env.PORT, 4000),
    // URL pública oficial: se usa en canonical, Open Graph, robots.txt y sitemap.xml.
    // En producción debe ser el dominio con HTTPS (p. ej. https://etonlex.pe).
    publicWebUrl: (process.env.PUBLIC_WEB_URL ?? `http://localhost:${int(process.env.PORT, 4000)}`).replace(/\/+$/, ''),
    webOrigin: (process.env.WEB_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
    legacyPublicUrls: (process.env.LEGACY_PUBLIC_URLS ?? DEFAULT_LEGACY_PUBLIC_URLS)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    jwtSecret: process.env.JWT_SECRET ?? 'dev-only-insecure-secret-change-me',
    accessTtl: process.env.ACCESS_TOKEN_TTL ?? '15m',
    refreshTtlDays: int(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
    paths: {
        apiRoot,
        repoRoot,
        data: dataDir,
        uploads: path.join(dataDir, 'uploads'),
        aiUploads: path.join(dataDir, 'uploads', 'ai'),
        generated: path.join(dataDir, 'uploads', 'generated'),
        db: process.env.DATABASE_PATH ?? path.join(dataDir, 'eton-lex.db'),
    },
    // Respaldos locales dentro del volumen persistente. En VPS se puede montar
    // otro volumen en BACKUP_DIR para copiar fuera del contenedor de la API.
    backup: {
        dir: process.env.BACKUP_DIR ?? path.join(dataDir, 'backups'),
        retentionDays: int(process.env.BACKUP_RETENTION_DAYS, 14),
    },
    ai: {
        provider: activePrimary.provider,
        apiKey: activePrimary.apiKey,
        model: activePrimary.model,
        baseUrl: activePrimary.baseUrl,
        keySource: providerKeySource(activePrimary.provider, activePrimary.baseUrl),
        embeddingModel: process.env.EMBEDDING_MODEL ?? '',
        // Proveedor de respaldo: si el principal falla antes de emitir texto
        // (límite de uso, caída o timeout), la respuesta continúa con este otro
        // modelo en lugar de mostrar un error al usuario. Cuando el respaldo se
        // promueve a principal no se deja un segundo intento al mismo destino.
        fallback: {
            ...activeFallback,
            get configured() {
                return providerReady(activeFallback);
            },
        },
        // Temperatura baja: el asistente jurídico debe ser estable y no inventar.
        temperature: (() => {
            const n = Number(process.env.AI_TEMPERATURE ?? 0.2);
            return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.2;
        })(),
        maxTokens: int(process.env.AI_MAX_TOKENS, 900),
        historyMessages: int(process.env.AI_HISTORY, 12),
        // Un modelo local en CPU necesita contexto corto; uno en la nube puede
        // recibir más fuentes sin penalizar la velocidad.
        contextChars: int(process.env.AI_CONTEXT_CHARS, activePrimary.provider === 'ollama' ? 12_000 : 20_000),
        libraryBlocks: int(process.env.AI_LIBRARY_BLOCKS, 8),
        get configured() {
            return providerReady(activePrimary);
        },
        // Router por capacidad. Con solo opciones gratis, el valor por defecto es
        // el modelo principal; se pueden separar razonamiento y claridad con
        // variables de entorno cuando exista un proveedor gratuito distinto.
        roles: {
            reasoning: roleConfig('AI_REASONING'),
            clarity: roleConfig('AI_CLARITY'),
            vision: roleConfig('AI_VISION'),
        },
    },
    // Voz neuronal de Hermes. ElevenLabs y XTTS clonan la muestra oficial;
    // OpenAI solo aporta una voz natural. Sin claves, XTTS es el motor gratuito.
    voice: {
        provider: resolvedTtsProvider,
        elevenLabsKey: process.env.ELEVENLABS_API_KEY ?? '',
        voiceId: process.env.HERMES_VOICE_ID ?? '',
        model: process.env.HERMES_TTS_MODEL ?? 'eleven_multilingual_v2',
        openaiKey: process.env.OPENAI_TTS_API_KEY || process.env.OPENAI_API_KEY || '',
        openaiModel: process.env.OPENAI_TTS_MODEL ?? 'gpt-4o-mini-tts',
        openaiVoice: process.env.OPENAI_TTS_VOICE ?? 'onyx',
        xttsSpace: process.env.HERMES_XTTS_SPACE?.trim() ||
            'https://hasanbasbunar-voice-cloning-xtts-v2.hf.space',
        xttsFallbackSpace: process.env.HERMES_XTTS_FALLBACK_SPACE?.trim() ||
            'https://jymnils-voice-cloning-xtts-v2.hf.space',
        hfToken: process.env.HERMES_HF_TOKEN?.trim() || '',
        get configured() {
            if (resolvedTtsProvider === 'elevenlabs')
                return Boolean(process.env.ELEVENLABS_API_KEY);
            if (resolvedTtsProvider === 'openai') {
                return Boolean(process.env.OPENAI_TTS_API_KEY || process.env.OPENAI_API_KEY);
            }
            if (resolvedTtsProvider === 'xtts')
                return true;
            return false;
        },
    },
    // Investigación web sin API key: búsqueda en DuckDuckGo y lectura de la
    // página, con prioridad para dominios oficiales del Estado peruano.
    webResearch: {
        enabled: bool(process.env.AI_WEB_RESEARCH, true),
        maxSources: int(process.env.AI_WEB_SOURCES, 3),
        timeoutMs: int(process.env.AI_WEB_TIMEOUT_MS, 15_000),
        maxPageChars: int(process.env.AI_WEB_PAGE_CHARS, 2500),
    },
    news: {
        feeds: (() => {
            const raw = process.env.NEWS_FEEDS;
            if (raw === undefined || raw.trim() === '')
                return DEFAULT_NEWS_FEEDS;
            return raw.split(',').map((s) => s.trim()).filter(Boolean);
        })(),
        newsApiKey: process.env.NEWSAPI_KEY ?? '',
    },
    webrtc: {
        stun: (process.env.WEBRTC_STUN ?? 'stun:stun.l.google.com:19302').split(',').map((s) => s.trim()).filter(Boolean),
        turnUrl: process.env.WEBRTC_TURN_URL ?? '',
        turnUser: process.env.WEBRTC_TURN_USER ?? '',
        turnPass: process.env.WEBRTC_TURN_PASS ?? '',
    },
    smtp: {
        host: process.env.SMTP_HOST ?? '',
        port: int(process.env.SMTP_PORT, 465),
        user: process.env.SMTP_USER ?? '',
        pass: process.env.SMTP_PASS ?? '',
        // Gmail rechaza remitentes que no sean la cuenta autenticada. Si no se
        // define SMTP_FROM, se usa el propio SMTP_USER como remitente visible.
        get from() {
            return process.env.SMTP_FROM ?? (process.env.SMTP_USER ? `ETON LEX <${process.env.SMTP_USER}>` : 'ETON LEX <no-reply@etonlex.pe>');
        },
        get secure() {
            return this.port === 465;
        },
        get configured() {
            return Boolean(this.host && this.user && this.pass);
        },
    },
    maxUploadMb: int(process.env.MAX_UPLOAD_MB, 25),
    seedAdmin: {
        email: process.env.SEED_ADMIN_EMAIL ?? '',
        password: process.env.SEED_ADMIN_PASSWORD ?? '',
        name: process.env.SEED_ADMIN_NAME ?? 'Administrador ETON LEX',
    },
    demoMode: bool(process.env.DEMO_MODE, false),
};
for (const dir of [config.paths.data, config.paths.uploads, config.paths.aiUploads, config.paths.generated, config.backup.dir]) {
    fs.mkdirSync(dir, { recursive: true });
}
if (config.isProd && config.jwtSecret.startsWith('dev-only')) {
    throw new Error('JWT_SECRET debe configurarse en producción.');
}
//# sourceMappingURL=config.js.map