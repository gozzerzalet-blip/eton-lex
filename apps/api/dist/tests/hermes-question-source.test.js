/**
 * Hermes debe preguntar por la información del material, no por las preguntas,
 * cuestionarios o actividades que el propio documento ya trae.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
process.env.AI_PROVIDER = 'none';
process.env.AI_MODEL = '';
process.env.AI_FALLBACK_PROVIDER = 'none';
process.env.AI_FALLBACK_MODEL = '';
const { finalizeQuestions, informativeText } = await import('../modules/hermes/questions.js');
test('Hermes descarta el cuestionario del documento y pregunta solo por el contenido', () => {
    const text = [
        'El dolo es la intención deliberada de cometer un delito.',
        '¿Qué es el dolo?',
        '1. ¿Cuál es la diferencia entre dolo y culpa?',
        'La culpa es la falta de diligencia debida y produce responsabilidad.',
        'Actividad: responde las siguientes preguntas.',
    ].join('\n');
    const content = informativeText(text);
    assert.match(content, /El dolo es la intención deliberada/);
    assert.match(content, /La culpa es la falta de diligencia/);
    assert.doesNotMatch(content, /¿Qué es el dolo\?/);
    assert.doesNotMatch(content, /Actividad:/);
    const questions = finalizeQuestions(text, [
        '¿Qué es el dolo?',
        '¿Por qué la culpa produce responsabilidad según el documento?',
        '¿Qué pregunta del cuestionario te resultó más difícil?',
    ]);
    assert.ok(questions.length >= 1);
    assert.ok(!questions.some((question) => /^¿Qué es el dolo\?$/.test(question)));
    assert.ok(!questions.some((question) => /pregunta|cuestionario|actividad/i.test(question)));
    assert.ok(questions.some((question) => /culpa/i.test(question)));
});
//# sourceMappingURL=hermes-question-source.test.js.map