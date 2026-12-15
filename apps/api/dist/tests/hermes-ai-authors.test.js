/**
 * El cuestionario debe estar redactado por la IA de principio a fin.
 *
 * Cuando el modelo devuelve menos preguntas de las pedidas, Hermes no debe
 * rellenar el resto con las plantillas deterministas: eso producía exámenes
 * con preguntas del tipo «¿Qué rasgos permiten reconocer…?» mezcladas con las
 * del modelo. Aquí se simula un proveedor compatible con OpenAI que responde
 * solo dos preguntas de cinco y se comprueba que el resultado contiene
 * exactamente esas dos, sin añadidos locales.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eton-hermes-ai-'));
process.env.DATA_DIR = dataDir;
process.env.DATABASE_PATH = path.join(dataDir, 'prueba.db');
process.env.BACKUP_DIR = path.join(dataDir, 'backups');
process.env.AI_FALLBACK_PROVIDER = 'none';
process.env.AI_FALLBACK_MODEL = '';
process.env.AI_FALLBACK_BASE_URL = '';
process.env.AI_FALLBACK_API_KEY = '';
const answer = JSON.stringify([
    {
        kind: 'reasoning',
        prompt: '¿Por qué el engaño impide apreciar un consentimiento válido en la violación sexual?',
        options: [],
        correctIndex: null,
        expected: 'Porque la víctima consiente a partir de un error provocado por el agente.',
        explanation: 'El engaño vicia la voluntad de la víctima.',
        source: 1,
    },
    {
        kind: 'open',
        prompt: '¿Qué consecuencia jurídica produce el engaño en la violación sexual?',
        options: [],
        correctIndex: null,
        expected: 'La conducta se subsume en el artículo 175 del Código Penal.',
        explanation: 'El engaño es el medio comisivo previsto por la norma.',
        source: 1,
    },
]);
const fake = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url?.includes('/chat/completions')) {
        res.statusCode = 404;
        res.end('no encontrado');
        return;
    }
    res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
});
await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
const address = fake.address();
const port = typeof address === 'object' && address ? address.port : 0;
process.env.AI_PROVIDER = 'openai';
process.env.AI_MODEL = 'modelo-de-prueba';
process.env.AI_API_KEY = 'clave-de-prueba';
process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
const { generateQuestions } = await import('../modules/hermes/questions.js');
test('no mezcla preguntas de plantilla cuando la IA responde menos de lo pedido', async () => {
    const source = 'El que mediante engaño practica actos sexuales con una persona mayor de catorce años comete violación sexual. ' +
        'El engaño vicia la voluntad de la víctima y excluye el consentimiento válido. ' +
        'La pena será de cuatro a ocho años de privación de la libertad.';
    const generated = await generateQuestions({
        chunks: [
            {
                id: 'chunk-1',
                chunkIndex: 0,
                page: 2,
                section: 'Violación sexual mediante engaño',
                charOffset: 0,
                text: source,
                label: 'Violación sexual mediante engaño',
            },
        ],
        documentId: '00000000-0000-4000-8000-000000000001',
        documentName: 'Sesión 14',
        count: 5,
        difficulty: 'intermedio',
        mode: 'repaso',
        types: ['open', 'reasoning'],
    });
    assert.equal(generated.generatedBy, 'ai');
    assert.equal(generated.questions.length, 2, 'no se rellena con preguntas de plantilla');
    for (const question of generated.questions) {
        assert.match(question.prompt, /engaño/i);
        assert.doesNotMatch(question.prompt, /rasgos permiten reconocer|caso pondría en riesgo|El texto sostiene|Qué papel cumple/i);
    }
    assert.match(generated.note ?? '', /No se añadieron preguntas de plantilla/);
});
test.after(() => {
    fake.close();
});
//# sourceMappingURL=hermes-ai-authors.test.js.map