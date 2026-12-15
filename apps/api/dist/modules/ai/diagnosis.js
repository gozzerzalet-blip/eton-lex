import { config } from '../../config.js';
import { aiHealth } from './health.js';
const OPENAI_BILLING = 'https://platform.openai.com/settings/organization/billing';
/**
 * Explica en español por qué Hermes no pudo pedir preguntas a la IA.
 *
 * El estudiante veía «Ocurrió un error inesperado» o seguía recibiendo el lote
 * de plantilla sin saber que la cuenta de OpenAI se había quedado sin saldo.
 * Aquí se traduce la última respuesta del proveedor a una instrucción concreta
 * y accionable. Nunca se incluye la clave: solo proveedor, estado y causa.
 */
export function aiUnavailableMessage() {
    const info = config.ai;
    const provider = info.provider || 'proveedor de IA';
    const err = aiHealth().lastError;
    if (!err) {
        return `La IA (${provider}) no respondió a tiempo. Vuelve a intentarlo en unos segundos.`;
    }
    if (err.status === 429 && /credit|quota|billing|saldo/i.test(err.message)) {
        if (provider === 'openai') {
            return `OpenAI rechazó la llamada porque la cuenta no tiene saldo. Añade créditos en ${OPENAI_BILLING} y vuelve a intentarlo; hasta entonces Hermes no inventará preguntas de plantilla.`;
        }
        return `El proveedor ${provider} agotó su cuota o su saldo. Revisa el plan de esa cuenta y vuelve a intentarlo.`;
    }
    if (err.status === 401 || err.status === 403) {
        return `El proveedor ${provider} rechazó la clave (HTTP ${err.status}). Revisa el valor de ${info.keySource === 'missing' ? 'la clave de API' : info.keySource} en las variables de Suga.`;
    }
    const modelProblem = err.status === 404 || (/model/i.test(err.message) && /not found|does not exist|invalid|alias/i.test(err.message));
    if (modelProblem) {
        return `El modelo «${info.model ?? ''}» no está disponible en ${provider}. Corrige AI_MODEL en las variables de Suga.`;
    }
    return `La IA (${provider}) falló: ${err.message.slice(0, 160)}. Vuelve a intentarlo en unos segundos.`;
}
//# sourceMappingURL=diagnosis.js.map