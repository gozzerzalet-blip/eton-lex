import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/http.js';
import { ensureReminder, getPublicKey, pushDeviceCount, removePushSubscription, savePushSubscription, sendTestReminder, updateReminder, } from './reminders.js';
/** Recordatorio diario de Hermes: preferencia, Web Push y prueba real. */
export const remindersRouter = Router();
function status(userId) {
    return {
        reminder: ensureReminder(userId),
        push: {
            devices: pushDeviceCount(userId),
            available: true,
        },
        publicKey: getPublicKey(),
    };
}
remindersRouter.get('/', asyncHandler(async (req, res) => {
    res.json(status(req.user.id));
}));
const reminderInput = z.object({
    enabled: z.boolean().optional(),
    hour: z.number().int().min(0).max(23).optional(),
    minute: z.number().int().min(0).max(59).optional(),
    timezone: z.string().trim().min(1).max(80).optional(),
});
remindersRouter.put('/', asyncHandler(async (req, res) => {
    const input = reminderInput.parse(req.body);
    updateReminder(req.user.id, input);
    res.json(status(req.user.id));
}));
const subscriptionInput = z.object({
    endpoint: z.string().trim().url().max(2_000),
    keys: z.object({
        p256dh: z.string().trim().min(1).max(500),
        auth: z.string().trim().min(1).max(500),
    }),
    expirationTime: z.number().nullable().optional(),
});
remindersRouter.post('/subscribe', asyncHandler(async (req, res) => {
    const input = subscriptionInput.parse(req.body);
    const devices = savePushSubscription(req.user.id, input);
    res.status(201).json({ ok: true, devices });
}));
remindersRouter.post('/unsubscribe', asyncHandler(async (req, res) => {
    const input = z.object({ endpoint: z.string().trim().max(2_000).optional() }).parse(req.body);
    const devices = removePushSubscription(req.user.id, input.endpoint);
    res.json({ ok: true, devices });
}));
remindersRouter.post('/test', asyncHandler(async (req, res) => {
    const result = await sendTestReminder(req.user.id);
    res.json({
        ok: true,
        pushSent: result.push.sent,
        pushFailed: result.push.failed,
        content: result.content,
    });
}));
//# sourceMappingURL=reminders.routes.js.map