/**
 * Última respuesta del proveedor de IA.
 *
 * Cuando OpenAI rechaza la clave, no queda saldo o el modelo no existe, Hermes
 * debe poder decir por qué en lugar de mostrar preguntas de plantilla sin
 * explicación. Este registro vive en memoria: no guarda claves ni datos del
 * estudiante y se reinicia con el contenedor.
 */
export type AiFailure = {
  at: string;
  provider: string;
  status: number | null;
  code: string;
  message: string;
};

export type AiHealth = {
  lastSuccessAt: string | null;
  lastSuccessProvider: string | null;
  lastError: AiFailure | null;
};

let lastSuccessAt: string | null = null;
let lastSuccessProvider: string | null = null;
let lastError: AiFailure | null = null;

/** Borra claves y tokens que algunos proveedores devuelven dentro del error. */
export function redactSecret(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_\-]{6,}/g, 'sk-***')
    .replace(/gsk_[A-Za-z0-9_\-]{6,}/g, 'gsk_***')
    .replace(/(?:Bearer|token)\s+[A-Za-z0-9._\-]{6,}/gi, 'Bearer ***')
    .slice(0, 240);
}

export function recordAiSuccess(provider: string): void {
  lastSuccessAt = new Date().toISOString();
  lastSuccessProvider = provider || null;
}

export function recordAiFailure(input: {
  provider: string;
  status?: number | null;
  code: string;
  message: string;
}): void {
  lastError = {
    at: new Date().toISOString(),
    provider: input.provider,
    status: input.status ?? null,
    code: input.code,
    message: redactSecret(input.message || 'sin detalle'),
  };
}

export function aiHealth(): AiHealth {
  return { lastSuccessAt, lastSuccessProvider, lastError };
}

/**
 * ¿El proveedor principal rechazó la última llamada por falta de saldo?
 *
 * Sirve para no gastar el turno del respaldo gratuito (una respuesta cada 45 s)
 * precalentando bancos de preguntas en segundo plano: en ese caso el turno se
 * reserva para lo que el estudiante pide en pantalla. Caduca a los 10 minutos
 * para que, al recargar saldo, el precalentado vuelva solo.
 */
export function aiCreditsExhausted(now = Date.now()): boolean {
  if (!lastError) return false;
  const at = Date.parse(lastError.at);
  if (!Number.isFinite(at) || now - at > 10 * 60_000) return false;
  return lastError.status === 429 && /credit|quota|billing|saldo/i.test(lastError.message);
}
