import { useEffect, useState } from 'react';
import { AlertTriangle, Bell, BellRing, Check, Clock3, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { hermes, type HermesPushSubscriptionJSON, type HermesReminderStatus } from '../lib/hermes';
import { cn } from '../lib/utils';
import { Badge } from './ui';

/**
 * Activa el recordatorio diario de Hermes.
 *
 * El aviso interno funciona siempre (aparece en la campana). Web Push es
 * opcional y requiere permiso del navegador; se pide solo cuando la persona
 * pulsa el botón, nunca de forma automática.
 */

const TIME_OPTIONS = [
  [7, 0],
  [8, 0],
  [12, 0],
  [18, 0],
  [19, 0],
  [20, 0],
  [21, 0],
] as const;

function timeLabel(hour: number, minute: number) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function timeZoneLabel(timeZone: string) {
  if (timeZone === 'America/Lima') return 'hora de Perú';
  return timeZone.replace(/_/g, ' ');
}

function urlBase64ToArrayBuffer(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let index = 0; index < rawData.length; index += 1) output[index] = rawData.charCodeAt(index);
  return output.buffer;
}

function hasPushSupport() {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

async function serviceWorkerRegistration(timeoutMs = 3_000) {
  if (!('serviceWorker' in navigator)) return null;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

export function HermesReminderCard() {
  const [status, setStatus] = useState<HermesReminderStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'save' | 'push' | 'test' | null>(null);
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const supported = hasPushSupport();
  const permission = supported ? Notification.permission : 'unsupported';

  const refreshDevice = async () => {
    if (!supported) return;
    const registration = await serviceWorkerRegistration();
    if (!registration) return;
    const subscription = await registration.pushManager.getSubscription();
    setDeviceSubscribed(Boolean(subscription));
  };

  const load = async () => {
    try {
      const data = await hermes.reminder();
      setStatus(data);
      await refreshDevice();
    } catch (err) {
      toast.error((err as Error).message || 'No se pudo cargar el recordatorio.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // La suscripción también puede cambiar desde los ajustes del navegador.
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refreshDevice();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (patch: { enabled?: boolean; hour?: number; minute?: number }) => {
    if (!status || busy) return;
    setBusy('save');
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || status.reminder.timezone;
      const data = await hermes.saveReminder({ ...patch, timezone });
      setStatus(data);
      if (patch.enabled === true) {
        toast.success('Recordatorio diario activado.');
      } else if (patch.enabled === false) {
        toast('Recordatorio diario desactivado.', { description: 'Puedes volver a activarlo cuando quieras.' });
      }
    } catch (err) {
      toast.error((err as Error).message || 'No se pudo guardar el recordatorio.');
    } finally {
      setBusy(null);
    }
  };

  const subscribeDevice = async () => {
    if (!status || busy) return;
    if (!supported) {
      toast.error('Este navegador no admite notificaciones push. El aviso seguirá apareciendo en la campana.');
      return;
    }
    setBusy('push');
    try {
      const permissionResult =
        Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permissionResult !== 'granted') {
        toast.error('El navegador no dio permiso para mostrar avisos.', {
          description: 'El recordatorio seguirá apareciendo en la campana de la app.',
        });
        return;
      }

      const registration = await serviceWorkerRegistration();
      if (!registration) {
        toast.error('El service worker todavía no está listo.', {
          description: 'Abre Hermes desde el enlace publicado e inténtalo otra vez.',
        });
        return;
      }

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToArrayBuffer(status.publicKey),
        });
      }

      const json = subscription.toJSON() as Partial<HermesPushSubscriptionJSON>;
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('El navegador no devolvió una suscripción válida.');
      }
      await hermes.subscribeReminder({
        endpoint: json.endpoint,
        expirationTime: json.expirationTime ?? null,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
      setDeviceSubscribed(true);
      setStatus((current) =>
        current ? { ...current, push: { ...current.push, devices: Math.max(1, current.push.devices) } } : current,
      );
      toast.success('Avisos activados en este dispositivo.', {
        description: 'Hermes podrá recordarte estudiar aunque la app esté cerrada.',
      });
    } catch (err) {
      toast.error((err as Error).message || 'No se pudieron activar los avisos en este dispositivo.');
    } finally {
      setBusy(null);
    }
  };

  const unsubscribeDevice = async () => {
    if (busy) return;
    setBusy('push');
    try {
      const registration = await serviceWorkerRegistration();
      const subscription = registration ? await registration.pushManager.getSubscription() : null;
      if (subscription) {
        await hermes.unsubscribeReminder(subscription.endpoint);
        await subscription.unsubscribe();
      }
      setDeviceSubscribed(false);
      setStatus((current) =>
        current ? { ...current, push: { ...current.push, devices: Math.max(0, current.push.devices - 1) } } : current,
      );
      toast('Avisos desactivados en este dispositivo.', {
        description: 'El recordatorio seguirá apareciendo en la campana de la app.',
      });
    } catch (err) {
      toast.error((err as Error).message || 'No se pudieron desactivar los avisos en este dispositivo.');
    } finally {
      setBusy(null);
    }
  };

  const sendTest = async () => {
    if (busy) return;
    setBusy('test');
    try {
      const result = await hermes.testReminder();
      if (result.pushFailed > 0) {
        toast.warning('Prueba enviada dentro de la app.', {
          description: 'El aviso push no llegó a este dispositivo. Revisa el permiso del navegador.',
        });
      } else if (result.pushSent > 0) {
        toast.success('Prueba enviada.', {
          description: 'Debería aparecer ahora en este dispositivo y en la campana.',
        });
      } else {
        toast.success('Prueba enviada a la campana de la app.', {
          description: 'Para recibirla con la app cerrada, activa los avisos en este dispositivo.',
        });
      }
    } catch (err) {
      toast.error((err as Error).message || 'No se pudo enviar la prueba.');
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <section className="card mt-4 flex items-center gap-3 p-5 text-[12px] text-fg/45">
        <Loader2 size={16} className="animate-spin" /> Preparando tu recordatorio diario…
      </section>
    );
  }

  if (!status) return null;

  const { reminder } = status;
  const currentTime = timeLabel(reminder.hour, reminder.minute);
  const knownTime = TIME_OPTIONS.some(([hour, minute]) => hour === reminder.hour && minute === reminder.minute);

  return (
    <section className="card mt-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
            {reminder.enabled ? <BellRing size={18} /> : <Bell size={18} />}
          </span>
          <div>
            <h2 className="font-display text-lg text-fg">Recordatorio diario de estudio</h2>
            <p className="mt-0.5 text-[12px] leading-relaxed text-fg/45">
              Hermes te avisa todos los días para que no pierdas el ritmo. El aviso se arma con tu propio material,
              sin gastar IA.
            </p>
          </div>
        </div>
        <Badge tone={reminder.enabled ? 'success' : 'warn'}>{reminder.enabled ? 'Activo' : 'Desactivado'}</Badge>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={reminder.enabled}
          aria-label={reminder.enabled ? 'Desactivar recordatorio diario' : 'Activar recordatorio diario'}
          onClick={() => void save({ enabled: !reminder.enabled })}
          disabled={busy !== null}
          className={cn(
            'relative h-6 w-11 rounded-full transition-colors',
            reminder.enabled ? 'bg-fg' : 'bg-fg/15',
            busy && 'opacity-60',
          )}
        >
          <span
            className={cn(
              'absolute top-0.5 h-5 w-5 rounded-full bg-paper shadow-sm transition-transform',
              reminder.enabled ? 'translate-x-[22px]' : 'translate-x-0.5',
            )}
          />
        </button>

        <label className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-[12px] text-fg/60">
          <Clock3 size={13} />
          <span className="text-fg/40">Todos los días a las</span>
          <select
            value={knownTime ? currentTime : '__custom__'}
            onChange={(event) => {
              if (event.target.value === '__custom__') return;
              const [hour, minute] = event.target.value.split(':').map(Number);
              void save({ hour, minute });
            }}
            disabled={busy !== null}
            className="bg-transparent font-medium text-fg outline-none"
            aria-label="Hora del recordatorio diario"
          >
            {!knownTime && <option value="__custom__">{currentTime}</option>}
            {TIME_OPTIONS.map(([hour, minute]) => (
              <option key={timeLabel(hour, minute)} value={timeLabel(hour, minute)}>
                {timeLabel(hour, minute)}
              </option>
            ))}
          </select>
          <span className="text-fg/40">({timeZoneLabel(reminder.timezone)})</span>
        </label>

        {reminder.enabled && (
          <button type="button" onClick={() => void sendTest()} disabled={busy !== null} className="btn btn-sm">
            {busy === 'test' ? <Loader2 size={13} className="animate-spin" /> : <Bell size={13} />}
            Enviar prueba
          </button>
        )}
      </div>

      <div className="mt-3 rounded-xl border border-line/70 bg-fg/[.02] px-3 py-2.5 text-[12px] leading-relaxed text-fg/55">
        {!reminder.enabled ? (
          <span className="flex gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-fg/30" />
            El recordatorio está desactivado: no se enviará ningún aviso hasta que lo vuelvas a activar.
          </span>
        ) : deviceSubscribed ? (
          <span className="flex gap-2">
            <Check size={14} className="mt-0.5 shrink-0 text-ok/80" />
            Activo en este dispositivo. También queda en la campana de la app para que no lo pierdas.
          </span>
        ) : permission === 'denied' ? (
          <span className="flex gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warn/80" />
            El navegador bloqueó los avisos. El recordatorio seguirá apareciendo en la campana de la app. Para
            recibirlo con Hermes cerrado, habilita las notificaciones de este sitio en los ajustes del navegador.
          </span>
        ) : (
          <span className="flex gap-2">
            <Bell size={14} className="mt-0.5 shrink-0 text-fg/35" />
            Activo dentro de la app. Para recibirlo con Hermes cerrado, actívalo en este dispositivo.
            {/iPhone|iPad|iPod/i.test(navigator.userAgent) && ' En iPhone, primero agrega Hermes a la pantalla de inicio.'}
          </span>
        )}
      </div>

      {reminder.enabled && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {deviceSubscribed ? (
            <button
              type="button"
              onClick={() => void unsubscribeDevice()}
              disabled={busy !== null}
              className="btn btn-sm"
            >
              {busy === 'push' ? <Loader2 size={13} className="animate-spin" /> : null}
              Desactivar avisos en este dispositivo
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void subscribeDevice()}
              disabled={busy !== null || permission === 'denied'}
              className="btn btn-primary btn-sm"
            >
              {busy === 'push' ? <Loader2 size={13} className="animate-spin" /> : <BellRing size={13} />}
              Activar avisos en este dispositivo
            </button>
          )}
          {status.push.devices > 0 && (
            <span className="text-[11px] text-fg/35">
              {status.push.devices} dispositivo(s) con avisos push
            </span>
          )}
        </div>
      )}
    </section>
  );
}
