/** Inspecciona el estado real de la voz sin fingir que la muestra está clonada. */
import crypto from 'node:crypto';
import { ttsStatus, voiceSample } from '../modules/hermes/tts.js';
const sample = voiceSample();
const sha = sample ? crypto.createHash('sha256').update(sample.audio).digest('hex') : null;
console.log(JSON.stringify({
    status: ttsStatus(),
    sha,
    bytes: sample?.audio.length ?? 0,
    mime: sample?.mime ?? null,
}));
//# sourceMappingURL=voice-identity-probe.js.map