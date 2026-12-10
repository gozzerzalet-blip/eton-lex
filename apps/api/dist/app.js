import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { optionalAuth } from './lib/auth.js';
import { errorHandler, notFoundHandler } from './lib/http.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { libraryRouter } from './modules/library/library.routes.js';
import { newsRouter } from './modules/news/news.routes.js';
import { updatesRouter } from './modules/updates/updates.routes.js';
import { communityRouter } from './modules/community/community.routes.js';
import { messagingRouter } from './modules/messaging/messaging.routes.js';
import { stickersRouter } from './modules/messaging/stickers.routes.js';
import { roomsRouter } from './modules/rooms/rooms.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { documentsRouter } from './modules/documents/documents.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { aiRouter } from './modules/ai/ai.routes.js';
import { tutorRouter } from './modules/ai/tutor.routes.js';
import { hermesRouter } from './modules/hermes/hermes.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { systemRouter } from './modules/system/system.routes.js';
import { academicRouter } from './modules/system/academic.routes.js';
export function createApp() {
    const app = express();
    app.set('trust proxy', 1);
    // Un solo enlace público: los dominios de despliegues anteriores redirigen
    // al canonical con la misma ruta y los mismos parámetros. No crea versiones
    // nuevas ni depende de que la persona tenga el enlace más reciente.
    const canonicalHost = (() => {
        try {
            return new URL(config.publicWebUrl).host.toLowerCase();
        }
        catch {
            return '';
        }
    })();
    const legacyHosts = new Set(config.legacyPublicUrls
        .map((url) => { try {
        return new URL(url).host.toLowerCase();
    }
    catch {
        return '';
    } })
        .filter(Boolean));
    app.use((req, res, next) => {
        if (!config.isProd || !canonicalHost || legacyHosts.size === 0)
            return next();
        const forwarded = req.headers['x-forwarded-host'];
        const rawHost = Array.isArray(forwarded)
            ? (forwarded[0] ?? req.headers.host ?? '')
            : (forwarded ?? req.headers.host ?? '');
        const host = rawHost.split(',')[0].trim().toLowerCase();
        if (!host || host === canonicalHost || !legacyHosts.has(host))
            return next();
        res.redirect(308, new URL(req.originalUrl, config.publicWebUrl).toString());
    });
    app.use(helmet({
        contentSecurityPolicy: config.isProd ? {
            directives: {
                defaultSrc: ["'self'"],
                imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
                mediaSrc: ["'self'", 'blob:', 'https:'],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
                fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
                connectSrc: ["'self'", 'ws:', 'wss:', 'https:'],
                frameAncestors: ["'none'"],
            },
        } : false,
        crossOriginResourcePolicy: { policy: 'cross-origin' },
    }));
    app.use(cors({ origin: config.webOrigin, credentials: true }));
    app.use(compression());
    app.use(express.json({ limit: '2mb' }));
    app.use(express.urlencoded({ extended: true, limit: '2mb' }));
    app.use(cookieParser());
    app.use(optionalAuth);
    app.use('/api', rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 1200,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiadas solicitudes. Espera unos minutos.' } },
    }));
    app.use('/api/auth/login', rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 20,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiados intentos de acceso. Espera 15 minutos.' } },
    }));
    app.use('/api/auth/register', rateLimit({
        windowMs: 60 * 60 * 1000,
        limit: 10,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiados registros desde esta red. Intenta más tarde.' } },
    }));
    app.use('/api/auth/forgot-password', rateLimit({
        windowMs: 60 * 60 * 1000,
        limit: 5,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiadas solicitudes de recuperación. Espera una hora.' } },
    }));
    app.use('/api/auth/reset-password', rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 10,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiados intentos con el código. Espera 15 minutos.' } },
    }));
    app.use('/api/auth/verify-email', rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 10,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiados intentos con el código. Espera 15 minutos.' } },
    }));
    app.use('/api/auth/resend-verification', rateLimit({
        windowMs: 60 * 60 * 1000,
        limit: 5,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiadas solicitudes de verificación. Espera una hora.' } },
    }));
    app.use('/api/auth/request-login-code', rateLimit({
        windowMs: 60 * 60 * 1000,
        limit: 5,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiados códigos de ingreso. Espera una hora.' } },
    }));
    app.use('/api/auth/login-with-code', rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 10,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Demasiados intentos con el código. Espera 15 minutos.' } },
    }));
    app.use('/api/ai', rateLimit({
        windowMs: 60 * 1000,
        limit: 40,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Límite de consultas a ETON AI. Espera un momento.' } },
    }));
    app.use('/api/tutor', rateLimit({
        windowMs: 60 * 1000,
        limit: 30,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Límite de consultas al tutor. Espera un momento.' } },
    }));
    app.use('/api/hermes', rateLimit({
        windowMs: 60 * 1000,
        limit: 60,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMIT', message: 'Límite de consultas a Hermes. Espera un momento.' } },
    }));
    app.use('/api/academic', academicRouter);
    app.use('/api/auth', authRouter);
    app.use('/api/users', usersRouter);
    app.use('/api/library', libraryRouter);
    app.use('/api/news', newsRouter);
    app.use('/api/updates', updatesRouter);
    app.use('/api/community', communityRouter);
    app.use('/api/messaging', messagingRouter);
    app.use('/api/stickers', stickersRouter);
    app.use('/api/rooms', roomsRouter);
    app.use('/api/notifications', notificationsRouter);
    app.use('/api/ai', aiRouter);
    app.use('/api/tutor', tutorRouter);
    app.use('/api/hermes', hermesRouter);
    app.use('/api/dashboard', dashboardRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/system', systemRouter);
    app.use('/api', documentsRouter);
    // Frontend compilado (producción)
    const webDist = path.join(config.paths.repoRoot, 'apps', 'web', 'dist');
    if (fs.existsSync(webDist)) {
        const indexPath = path.join(webDist, 'index.html');
        // Rutas públicas indexables. El resto de la app requiere sesión y se
        // excluye explícitamente de los buscadores.
        const publicPaths = ['/login', '/registro', '/acerca', '/privacidad', '/terminos'];
        const HERMES_TITLE = 'Hermes — Tu tutor de estudio';
        const HERMES_DESCRIPTION = 'Hermes es tu tutor de estudio: lee tus documentos, te pregunta, escucha tus respuestas y te corrige solo con lo que está escrito en tu material.';
        // Hermes es una aplicación independiente dentro del mismo dominio. Su HTML
        // inicial no debe heredar la identidad de ETON LEX: título, descripción,
        // canonical, iconos, manifest y datos estructurados son propios.
        const applyHermesMetadata = (raw) => {
            const schema = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'SoftwareApplication',
                name: 'Hermes',
                applicationCategory: 'EducationalApplication',
                operatingSystem: 'Web, Android, iOS, Windows',
                url: `${config.publicWebUrl}/hermes`,
                description: HERMES_DESCRIPTION,
                inLanguage: 'es-PE',
                offers: { '@type': 'Offer', price: '0', priceCurrency: 'PEN' },
                creator: { '@type': 'Person', name: 'Zalet Gozzer' },
            });
            return raw
                .replace('<title>ETON LEX — Plataforma jurídica inteligente para estudiantes de Derecho del Perú</title>', `<title>${HERMES_TITLE}</title>`)
                .replace('<meta name="description" content="ETON LEX es la plataforma jurídica peruana para estudiantes de Derecho: legislación con enlace a la fuente oficial, ETON AI que cita fuentes y comunidad académica privada." />', `<meta name="description" content="${HERMES_DESCRIPTION}" />`)
                .replace('<meta name="keywords" content="ETON LEX, Derecho peruano, legislación peruana, estudiantes de Derecho, SPIJ, El Peruano, biblioteca jurídica, inteligencia artificial jurídica" />', '<meta name="keywords" content="Hermes, tutor de estudio, documentos, exámenes orales, exámenes escritos, voz, estudiantes" />')
                .replace('<meta name="publisher" content="ETON LEX" />', '<meta name="publisher" content="Hermes" />')
                .replace('<meta name="robots" content="index,follow,max-image-preview:large" />', '<meta name="robots" content="noindex,nofollow" />')
                .replace(`<link rel="canonical" href="${config.publicWebUrl}/login" />`, `<link rel="canonical" href="${config.publicWebUrl}/hermes" />`)
                .replace('<link rel="sitemap" type="application/xml" href="/sitemap.xml" />', '')
                .replace('<meta property="og:site_name" content="ETON LEX" />', '<meta property="og:site_name" content="Hermes" />')
                .replace('<meta property="og:title" content="ETON LEX — El Derecho, siempre a tu alcance" />', `<meta property="og:title" content="${HERMES_TITLE}" />`)
                .replace('<meta property="og:description" content="Plataforma jurídica peruana para estudiantes de Derecho: legislación verificable, ETON AI con fuentes y comunidad académica privada." />', `<meta property="og:description" content="${HERMES_DESCRIPTION}" />`)
                .replace(`<meta property="og:url" content="${config.publicWebUrl}/login" />`, `<meta property="og:url" content="${config.publicWebUrl}/hermes" />`)
                .replace(`<meta property="og:image" content="${config.publicWebUrl}/og-image.png" />`, `<meta property="og:image" content="${config.publicWebUrl}/hermes-character-512.png" />`)
                .replace('<meta property="og:image:width" content="1200" />', '<meta property="og:image:width" content="512" />')
                .replace('<meta property="og:image:height" content="630" />', '<meta property="og:image:height" content="512" />')
                .replace('<meta property="og:image:alt" content="ETON LEX — templo clásico con libro abierto" />', '<meta property="og:image:alt" content="Hermes — tutor de estudio" />')
                .replace('<meta name="twitter:title" content="ETON LEX — El Derecho, siempre a tu alcance" />', `<meta name="twitter:title" content="${HERMES_TITLE}" />`)
                .replace('<meta name="twitter:description" content="Plataforma jurídica peruana para estudiantes de Derecho: legislación verificable, ETON AI con fuentes y comunidad académica privada." />', `<meta name="twitter:description" content="${HERMES_DESCRIPTION}" />`)
                .replace(`<meta name="twitter:image" content="${config.publicWebUrl}/og-image.png" />`, `<meta name="twitter:image" content="${config.publicWebUrl}/hermes-character-512.png" />`)
                .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, `<script type="application/ld+json">${schema}</script>`)
                .replace('<link rel="manifest" href="/manifest.webmanifest" id="app-manifest" />', '<link rel="manifest" href="/hermes.webmanifest" id="app-manifest" />')
                .replace('<link rel="icon" type="image/svg+xml" href="/favicon.svg" id="app-icon-svg" />', '<link rel="icon" type="image/svg+xml" href="/hermes-favicon.svg" id="app-icon-svg" />')
                .replace('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" id="app-icon-32" />', '<link rel="icon" type="image/png" sizes="32x32" href="/hermes-favicon-32.png" id="app-icon-32" />')
                .replace('<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png" id="app-icon-16" />', '<link rel="icon" type="image/png" sizes="16x16" href="/hermes-favicon-16.png" id="app-icon-16" />')
                .replace('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" id="app-apple-icon" />', '<link rel="apple-touch-icon" sizes="180x180" href="/hermes-apple-touch-icon.png" id="app-apple-icon" />')
                .replace('<meta name="application-name" content="ETON LEX" />', '<meta name="application-name" content="Hermes" />')
                .replace('<meta name="apple-mobile-web-app-title" content="ETON LEX" />', '<meta name="apple-mobile-web-app-title" content="Hermes" />')
                .replace(/<noscript>[\s\S]*?<\/noscript>/, '<noscript><div style="max-width:640px;margin:48px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6;color:#0a0a0a;"><h1>Hermes</h1><p>Tu tutor de estudio: lee tus documentos, te pregunta, escucha tus respuestas y te corrige solo con lo que está escrito en tu material.</p><p>Creado por <strong>Zalet Gozzer</strong>.</p><p>Activa JavaScript para ingresar a Hermes.</p></div></noscript>');
        };
        const renderIndex = (req, res) => {
            res.setHeader('Cache-Control', 'no-cache');
            try {
                const isHermes = req.path === '/hermes' || req.path.startsWith('/hermes/');
                // Canonical y og:url correctos ya en el HTML servido (sin depender de
                // JavaScript). Las rutas privadas apuntan a /login porque no se indexan.
                let html = fs.readFileSync(indexPath, 'utf8').replaceAll('__PUBLIC_URL__', config.publicWebUrl);
                if (isHermes) {
                    html = applyHermesMetadata(html);
                }
                else {
                    const canonicalPath = publicPaths.includes(req.path) ? req.path : '/login';
                    html = html
                        .replaceAll(`<link rel="canonical" href="${config.publicWebUrl}/login" />`, `<link rel="canonical" href="${config.publicWebUrl}${canonicalPath}" />`)
                        .replaceAll(`<meta property="og:url" content="${config.publicWebUrl}/login" />`, `<meta property="og:url" content="${config.publicWebUrl}${canonicalPath}" />`);
                }
                res.type('html').send(html);
            }
            catch {
                res.sendFile(indexPath);
            }
        };
        app.get('/robots.txt', (_req, res) => {
            const body = [
                'User-agent: *',
                'Allow: /login',
                'Allow: /registro',
                'Allow: /acerca',
                'Allow: /privacidad',
                'Allow: /terminos',
                'Disallow: /',
                'Disallow: /api/',
                'Disallow: /socket.io/',
                'Disallow: /*?',
                '',
                `Sitemap: ${config.publicWebUrl}/sitemap.xml`,
                '',
            ].join('\n');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.type('text/plain').send(body);
        });
        app.get('/sitemap.xml', (_req, res) => {
            const lastmod = new Date().toISOString().slice(0, 10);
            const urls = publicPaths
                .map((p) => `  <url>\n    <loc>${config.publicWebUrl}${p}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>${p === '/login' ? '1.0' : '0.6'}</priority>\n  </url>`)
                .join('\n');
            const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.type('application/xml').send(xml);
        });
        app.use(express.static(webDist, {
            index: false,
            maxAge: '1h',
            setHeaders: (res, filePath) => {
                // El service worker y el manifest deben revalidarse siempre.
                // Cloudflare puede transformar `no-cache` en max-age; CDN-Cache-Control
                // y no-store evitan que el edge sirva una versión anterior del SW.
                if (/[\\/](sw\.js|manifest\.webmanifest|boot\.js)$/.test(filePath)) {
                    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
                    res.setHeader('CDN-Cache-Control', 'no-store');
                    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
                    res.setHeader('Pragma', 'no-cache');
                    res.setHeader('Expires', '0');
                }
            },
        }));
        app.get(/^(?!\/api).*/, renderIndex);
    }
    app.use('/api', notFoundHandler);
    app.use(errorHandler);
    return app;
}
//# sourceMappingURL=app.js.map