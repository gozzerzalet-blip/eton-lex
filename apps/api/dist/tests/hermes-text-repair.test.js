/**
 * El texto extraído de un PDF puede llegar sin espacios
 * («Silavíctimatiene…») o con huecos de completar. Hermes debe repararlo y
 * preguntar solo por la información, nunca sobre el cuestionario.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
process.env.AI_PROVIDER = 'none';
process.env.AI_MODEL = '';
process.env.AI_FALLBACK_PROVIDER = 'none';
process.env.AI_FALLBACK_MODEL = '';
const { buildVocabulary, repairText } = await import('../lib/text.js');
const { analyticalQuestions, finalizeQuestions, informativeText } = await import('../modules/hermes/questions.js');
test('repara palabras pegadas y elimina los huecos de completar', () => {
    const raw = 'Silavíctimatieneentrecatorceymenosdedieciochoañosde edad,________,físicaosensorial,y elagenteseaprovechadedichacondición.»';
    const vocabulary = buildVocabulary('La víctima tiene entre catorce y menos de dieciocho años de edad. ' +
        'La integridad física o sensorial de la persona. El agente se aprovecha de dicha condición.');
    const fixed = repairText(raw, vocabulary);
    assert.match(fixed, /Si la víctima tiene entre catorce y menos de dieciocho años de edad/);
    assert.match(fixed, /física o sensorial/);
    assert.match(fixed, /el agente se aprovecha de dicha condición/);
    assert.doesNotMatch(fixed, /_{2,}/);
    assert.doesNotMatch(fixed, /Silavíctima/);
});
test('las preguntas de respaldo son analíticas y no hablan del cuestionario', () => {
    const text = 'La libertad sexual es el derecho personalísimo que reconoce a toda persona la facultad de decidir libremente sobre su propia sexualidad. ' +
        'Se fundamenta en la dignidad de la persona humana y en el libre desarrollo de la personalidad. ' +
        'Se vulnera cuando existe violencia, amenaza, abuso de poder o aprovechamiento de una situación de indefensión. ' +
        'No admite consentimiento válido cuando la persona no puede comprender el acto o no tiene capacidad para expresarlo.';
    const questions = analyticalQuestions('Libertad sexual', text);
    assert.ok(questions.length >= 3);
    assert.ok(questions.every((question) => question.includes('?')));
    assert.ok(!questions.some((question) => /cuestionario|actividad|________/i.test(question)));
    assert.ok(questions.some((question) => /libertad sexual|consentimiento|vulnera/i.test(question)));
    const informative = informativeText(`${text}\n¿Qué es la libertad sexual?\nActividad: responde las preguntas.`);
    assert.doesNotMatch(informative, /¿Qué es la libertad sexual\?/);
    assert.doesNotMatch(informative, /Actividad:/);
});
test('no convierte una frase con negación en una definición rara', () => {
    const text = 'Este cambio de ubicación no es un simple detalle de orden: refleja que lo que el delito ataca es la dignidad de la persona. ' +
        'La trata de personas es un delito que afecta la dignidad humana. ' +
        'La explotación es la finalidad que persigue el agente.';
    const questions = analyticalQuestions('Cambio de ubicación', text);
    assert.ok(!questions.some((question) => /«Este cambio de ubicación no»/i.test(question)));
    assert.ok(questions.some((question) => /trata de personas|explotación|dignidad/i.test(question)));
});
test('descarta preguntas guardadas con texto pegado de un PDF viejo', () => {
    const text = 'La libertad sexual es el derecho personalísimo que reconoce a toda persona la facultad de decidir libremente.';
    const kept = finalizeQuestions(text, [
        '¿Qué es «libertad sexual» y cómo lo explica el documento?',
        '¿Qué significa «Silavíctimatieneentrecatorceymenosdedieciochoañosdeedad»?',
        'Explica qué implica «físicaosensorialy elagenteaprovecha».',
    ]);
    assert.deepEqual(kept, ['¿Qué es «libertad sexual» y cómo lo explica el documento?']);
});
//# sourceMappingURL=hermes-text-repair.test.js.map