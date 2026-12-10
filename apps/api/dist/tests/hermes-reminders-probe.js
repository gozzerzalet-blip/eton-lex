/** Prueba real del recordatorio diario de Hermes (sin llamar a la IA). */
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../app.js';
import { db, uuid } from '../db/index.js';
import { signAccess } from '../lib/auth.js';
import { runDueHermesReminders } from '../modules/hermes/reminders.js';
const userId = uuid();
db.prepare('INSERT INTO users (id, email, password_hash, name, role) VALUES (?, ?, ?, ?, ?)')
    .run(userId, 'recordatorios@prueba.local', 'hash-de-prueba', 'Prueba recordatorios', 'student');
db.prepare(`INSERT INTO ai_documents (id, user_id, name, mime, size, path, extracted, pages)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid(), userId, 'Apunte de posesión y restitución.txt', 'text/plain', 1200, '/tmp/apunte.txt', 'La posesión y la restitución se explican con ejemplos cotidianos del Perú. '.repeat(20), 3);
const token = signAccess({
    id: userId,
    email: 'recordatorios@prueba.local',
    name: 'Prueba recordatorios',
    role: 'student',
});
const app = createApp();
const server = http.createServer(app);
await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
});
const address = server.address();
const port = typeof address === 'object' && address ? address.port : 0;
const base = `http://127.0.0.1:${port}`;
const auth = { authorization: `Bearer ${token}` };
const jsonHeaders = { ...auth, 'content-type': 'application/json' };
try {
    const initial = await fetch(`${base}/api/hermes/reminders`, { headers: auth });
    assert.equal(initial.status, 200);
    const initialBody = (await initial.json());
    assert.equal(initialBody.reminder.enabled, true);
    assert.equal(initialBody.reminder.timezone, 'America/Lima');
    assert.ok(initialBody.publicKey.length > 40, 'debe existir una clave pública VAPID');
    const update = await fetch(`${base}/api/hermes/reminders`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ enabled: true, hour: 8, minute: 30, timezone: 'America/Lima' }),
    });
    assert.equal(update.status, 200);
    const updated = (await update.json());
    assert.equal(updated.reminder.hour, 8);
    assert.equal(updated.reminder.minute, 30);
    const test = await fetch(`${base}/api/hermes/reminders/test`, { method: 'POST', headers: auth });
    assert.equal(test.status, 200);
    const testBody = (await test.json());
    assert.equal(testBody.pushSent, 0);
    assert.equal(testBody.pushFailed, 0);
    const testNotifications = db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND type = 'hermes_reminder_test'").get(userId).c;
    assert.equal(testNotifications, 1);
    const subscribe = await fetch(`${base}/api/hermes/reminders/subscribe`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
            endpoint: 'https://push.example.invalid/recordatorio',
            expirationTime: null,
            keys: { p256dh: 'BExampleKey', auth: 'exampleAuth' },
        }),
    });
    assert.equal(subscribe.status, 201);
    assert.equal((await subscribe.json()).devices, 1);
    const subscribed = (await (await fetch(`${base}/api/hermes/reminders`, { headers: auth })).json());
    assert.equal(subscribed.push.devices, 1);
    const unsubscribe = await fetch(`${base}/api/hermes/reminders/unsubscribe`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ endpoint: 'https://push.example.invalid/recordatorio' }),
    });
    assert.equal(unsubscribe.status, 200);
    assert.equal((await unsubscribe.json()).devices, 0);
    // Se programa a las 00:00 UTC para que el envío sea determinista sin esperar.
    await fetch(`${base}/api/hermes/reminders`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ enabled: true, hour: 0, minute: 0, timezone: 'UTC' }),
    });
    const before = db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND type = 'hermes_reminder'").get(userId).c;
    const firstRun = await runDueHermesReminders(new Date());
    assert.equal(firstRun.sent, 1, 'debe enviar el recordatorio del día');
    const afterFirst = db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND type = 'hermes_reminder'").get(userId).c;
    assert.equal(afterFirst, before + 1);
    const secondRun = await runDueHermesReminders(new Date());
    assert.equal(secondRun.sent, 0, 'no debe duplicar el aviso el mismo día');
    const afterSecond = db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND type = 'hermes_reminder'").get(userId).c;
    assert.equal(afterSecond, afterFirst);
    console.log(JSON.stringify({ ok: true, devices: 1, reminderType: 'hermes_reminder', deduplicated: true }));
}
finally {
    await new Promise((resolve) => server.close(() => resolve()));
}
//# sourceMappingURL=hermes-reminders-probe.js.map