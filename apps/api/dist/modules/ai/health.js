let lastSuccessAt = null;
let lastSuccessProvider = null;
let lastError = null;
/** Borra claves y tokens que algunos proveedores devuelven dentro del error. */
export function redactSecret(value) {
    return value
        .replace(/sk-[A-Za-z0-9_\-]{6,}/g, 'sk-***')
        .replace(/gsk_[A-Za-z0-9_\-]{6,}/g, 'gsk_***')
        .replace(/(?:Bearer|token)\s+[A-Za-z0-9._\-]{6,}/gi, 'Bearer ***')
        .slice(0, 240);
}
export function recordAiSuccess(provider) {
    lastSuccessAt = new Date().toISOString();
    lastSuccessProvider = provider || null;
}
export function recordAiFailure(input) {
    lastError = {
        at: new Date().toISOString(),
        provider: input.provider,
        status: input.status ?? null,
        code: input.code,
        message: redactSecret(input.message || 'sin detalle'),
    };
}
export function aiHealth() {
    return { lastSuccessAt, lastSuccessProvider, lastError };
}
//# sourceMappingURL=health.js.map