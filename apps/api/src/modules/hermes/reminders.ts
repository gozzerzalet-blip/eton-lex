/**
 * Recordatorios diarios de Hermes.
 *
 * No usan IA ni consumen tokens: el texto se arma con datos reales del
 * estudiante (su documento y sus subtemas pendientes). El aviso queda en la
 * bandeja de notificaciones de la app y, si la persona activó Web Push en su
 * dispositivo, también llega con la aplicación cerrada.
 */
import webpush from 'web-push';
import { db, uuid } from '../../db/index.js';
import { notify } from '../../lib/notify.js';

export type HermesReminder = {
  enabled: boolean;
  hour: number;
  minute: number;
  timezone: string;
  lastSentOn: string | null;
};

type VapidKeys = { publicKey: string; privateKey: string; subject: string };

const DEFAULT_HOUR = 20;
const DEFAULT_MINUTE = 0;
const DEFAULT_TIMEZONE = 'America/Lima';
const MAX_PUSH_DEVICES = 12;
const VAPID_PUBLIC_META = 'hermes_push_vapid_public';
const VAPID_PRIVATE_META = 'hermes_push_vapid_private';

let vapid: VapidKeys | null = null;

function metaValue(key: string): string | null {
  const row = db.prepare('SELECT value FROM schema_meta WHERE key = ?').get(key) as { value?: string } | undefined;
  return row?.value?.trim() || null;
}

function setMeta(key: string, value: string) {
  db.prepare('INSERT OR IGNORE INTO schema_meta (key, value) VALUES (?, ?)').run(key, value);
  db.prepare('UPDATE schema_meta SET value = ? WHERE key = ?').run(value, key);
}

/**
 * Las claves VAPID deben ser estables: si cambian, los navegadores que ya
 * aceptaron avisos dejan de poder descifrarlos. Primero se usan las variables
 * de entorno (útiles en un VPS) y, si no existen, se generan una vez y se
 * guardan en la base persistente.
 */
export function ensureVapid(): VapidKeys {
  if (vapid) return vapid;

  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
  let publicKey = envPublic || metaValue(VAPID_PUBLIC_META) || '';
  let privateKey = envPrivate || metaValue(VAPID_PRIVATE_META) || '';

  if (!publicKey || !privateKey) {
    const generated = webpush.generateVAPIDKeys();
    publicKey = generated.publicKey;
    privateKey = generated.privateKey;
    setMeta(VAPID_PUBLIC_META, publicKey);
    setMeta(VAPID_PRIVATE_META, privateKey);
  }

  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:soporte@etonlex.pe';

  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapid = { publicKey, privateKey, subject };
  return vapid;
}

export function getPublicKey(): string {
  return ensureVapid().publicKey;
}

function rowFor(userId: string): HermesReminder | null {
  const row = db
    .prepare(
      `SELECT enabled, hour, minute, timezone, last_sent_on AS lastSentOn
         FROM hermes_reminders WHERE user_id = ?`,
    )
    .get(userId) as (Omit<HermesReminder, 'enabled'> & { enabled: number }) | undefined;
  if (!row) return null;
  return {
    enabled: Boolean(row.enabled),
    hour: Number(row.hour),
    minute: Number(row.minute),
    timezone: String(row.timezone),
    lastSentOn: row.lastSentOn ?? null,
  };
}

/** Crea la preferencia la primera vez que la persona usa Hermes. */
export function ensureReminder(userId: string): HermesReminder {
  const existing = rowFor(userId);
  if (existing) return existing;
  db.prepare(
    `INSERT OR IGNORE INTO hermes_reminders (user_id, enabled, hour, minute, timezone)
     VALUES (?, 1, ?, ?, ?)`,
  ).run(userId, DEFAULT_HOUR, DEFAULT_MINUTE, DEFAULT_TIMEZONE);
  return rowFor(userId)!;
}

function validTimezone(value: string): string {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value }).format(new Date());
    return value;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function updateReminder(
  userId: string,
  patch: { enabled?: boolean; hour?: number; minute?: number; timezone?: string },
): HermesReminder {
  const current = ensureReminder(userId);
  const hour = Number.isInteger(patch.hour) ? Math.max(0, Math.min(23, patch.hour!)) : current.hour;
  const minute = Number.isInteger(patch.minute) ? Math.max(0, Math.min(59, patch.minute!)) : current.minute;
  const timezone = patch.timezone ? validTimezone(patch.timezone) : current.timezone;
  const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled;

  db.prepare(
    `UPDATE hermes_reminders
        SET enabled = ?, hour = ?, minute = ?, timezone = ?, updated_at = datetime('now')
      WHERE user_id = ?`,
  ).run(enabled ? 1 : 0, hour, minute, timezone, userId);
  return rowFor(userId)!;
}

export function pushDeviceCount(userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?')
    .get(userId) as { c: number };
  return Number(row.c);
}

type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  expirationTime?: number | null;
};

export function savePushSubscription(userId: string, input: PushSubscriptionInput): number {
  const endpoint = input.endpoint.trim();
  if (!/^https:\/\//i.test(endpoint)) throw new Error('El endpoint de notificaciones no es válido.');

  // Un mismo navegador puede volver a suscribirse con el mismo endpoint. En ese
  // caso se actualiza la clave y el propietario, sin duplicar el dispositivo.
  db.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       updated_at = datetime('now'),
       last_error = NULL`,
  ).run(uuid(), userId, endpoint, input.keys.p256dh.trim(), input.keys.auth.trim());

  const extras = db
    .prepare(
      `SELECT id FROM push_subscriptions WHERE user_id = ?
       ORDER BY created_at DESC LIMIT -1 OFFSET ?`,
    )
    .all(userId, MAX_PUSH_DEVICES) as Array<{ id: string }>;
  for (const extra of extras) {
    db.prepare('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?').run(extra.id, userId);
  }
  return pushDeviceCount(userId);
}

export function removePushSubscription(userId: string, endpoint?: string): number {
  if (endpoint) {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(userId, endpoint);
  } else {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
  }
  return pushDeviceCount(userId);
}

export type PushResult = { sent: number; failed: number; removed: number };

type PushPayload = {
  title: string;
  body: string;
  url: string;
  icon?: string;
  badge?: string;
  tag?: string;
};

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('El servicio push no respondió a tiempo.')), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function sendPushToUser(userId: string, payload: PushPayload): Promise<PushResult> {
  const subscriptions = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?')
    .all(userId) as Array<{ id: string; endpoint: string; p256dh: string; auth: string }>;
  if (subscriptions.length === 0) return { sent: 0, failed: 0, removed: 0 };

  ensureVapid();
  const body = JSON.stringify({
    ...payload,
    icon: payload.icon ?? '/hermes-icon-192.png',
    badge: payload.badge ?? '/hermes-favicon-32.png',
    tag: payload.tag ?? 'hermes-diario',
  });

  let sent = 0;
  let failed = 0;
  let removed = 0;

  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await withTimeout(
          webpush.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            body,
            { TTL: 60 * 60 * 18, urgency: 'normal', topic: 'hermes-diario' },
          ),
          10_000,
        );
        sent += 1;
        db.prepare("UPDATE push_subscriptions SET last_success_at = datetime('now'), last_error = NULL WHERE id = ?")
          .run(subscription.id);
      } catch (err) {
        failed += 1;
        const statusCode = Number((err as { statusCode?: number }).statusCode ?? 0);
        const message = (err as Error).message.slice(0, 500);
        // 404/410 significa que el navegador ya no existe: se retira para no
        // reintentar en cada aviso. Otros errores se conservan y se registran.
        if (statusCode === 404 || statusCode === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(subscription.id);
          removed += 1;
        } else {
          db.prepare("UPDATE push_subscriptions SET last_error = ? WHERE id = ?")
            .run(`${statusCode || 'sin-código'}: ${message}`, subscription.id);
        }
      }
    }),
  );

  return { sent, failed, removed };
}

type ReminderContent = { title: string; body: string; url: string; tag: string };

export function buildReminderContent(userId: string): ReminderContent {
  const doc = db
    .prepare(
      `SELECT name FROM ai_documents
        WHERE user_id = ? AND extracted IS NOT NULL AND LENGTH(TRIM(extracted)) > 0
        ORDER BY created_at DESC LIMIT 1`,
    )
    .get(userId) as { name: string } | undefined;

  const pending = db
    .prepare(
      `SELECT COUNT(*) AS c FROM hermes_tutor_sections
        WHERE user_id = ? AND status IN ('pending','needs_review','skipped')`,
    )
    .get(userId) as { c: number };

  const titles = [
    'Hermes te espera para estudiar',
    'Tu sesión diaria de estudio',
    '¿Repasamos un rato hoy?',
    'Quince minutos con Hermes',
  ];
  const seed = `${userId}:${new Date().toISOString().slice(0, 10)}`;
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const title = titles[hash % titles.length];

  const docName = doc?.name ? `«${doc.name.length > 90 ? `${doc.name.slice(0, 89)}…` : doc.name}»` : '';
  const pendingCount = Number(pending.c);
  let body: string;
  if (docName && pendingCount > 0) {
    body = `Hoy toca repasar ${docName}. Tienes ${pendingCount} subtema(s) pendientes: Hermes te hará preguntas y te dirá qué reforzar.`;
  } else if (docName) {
    body = `Hoy toca repasar ${docName}. Dedica 15 minutos: Hermes te hará preguntas y comprobará qué recuerdas.`;
  } else {
    body = 'Dedica 15 minutos a tu material. Hermes te hará preguntas y te dirá exactamente qué repasar.';
  }

  return { title, body, url: '/hermes', tag: 'hermes-diario' };
}

export async function sendTestReminder(userId: string): Promise<{ push: PushResult; content: ReminderContent }> {
  const content = buildReminderContent(userId);
  const testContent: ReminderContent = {
    ...content,
    title: 'Así se verá tu recordatorio de Hermes',
    body: content.body,
    tag: 'hermes-prueba',
  };
  notify(userId, 'hermes_reminder_test', testContent.title, testContent.body, testContent.url, 'high');
  const push = await sendPushToUser(userId, testContent);
  return { push, content: testContent };
}

function localNow(date: Date, timeZone: string): { day: string; minutes: number } {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const hour = Number(parts.hour) % 24;
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + Number(parts.minute),
  };
}

type DueReminderRow = {
  user_id: string;
  hour: number;
  minute: number;
  timezone: string;
  last_sent_on: string | null;
};

/**
 * Se ejecuta cada pocos minutos desde el servidor. Cada persona recibe como
 * máximo un recordatorio por día en su zona horaria, aunque el contenedor se
 * reinicie o la hora exacta caiga mientras el servicio estaba desplegándose.
 */
export async function runDueHermesReminders(now = new Date()): Promise<{
  checked: number;
  sent: number;
  pushSent: number;
  pushFailed: number;
}> {
  const rows = db
    .prepare(
      `SELECT user_id, hour, minute, timezone, last_sent_on
         FROM hermes_reminders WHERE enabled = 1`,
    )
    .all() as DueReminderRow[];

  let sent = 0;
  let pushSent = 0;
  let pushFailed = 0;

  for (const row of rows) {
    try {
      const local = localNow(now, row.timezone || DEFAULT_TIMEZONE);
      const target = Number(row.hour) * 60 + Number(row.minute);
      if (local.minutes < target) continue;
      if (row.last_sent_on === local.day) continue;

      // Se marca antes de enviar para que un reinicio a mitad del recorrido no
      // duplique el aviso. La notificación interna es la fuente de verdad.
      const changed = db
        .prepare(
          `UPDATE hermes_reminders
              SET last_sent_on = ?, updated_at = datetime('now')
            WHERE user_id = ? AND (last_sent_on IS NULL OR last_sent_on != ?)`,
        )
        .run(local.day, row.user_id, local.day);
      if (Number(changed.changes ?? 0) === 0) continue;

      const content = buildReminderContent(row.user_id);
      notify(row.user_id, 'hermes_reminder', content.title, content.body, content.url, 'normal');
      const push = await sendPushToUser(row.user_id, content);
      sent += 1;
      pushSent += push.sent;
      pushFailed += push.failed;
    } catch (err) {
      console.error(`[hermes] no se pudo enviar el recordatorio a ${row.user_id}:`, (err as Error).message);
    }
  }

  return { checked: rows.length, sent, pushSent, pushFailed };
}
