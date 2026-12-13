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
const { buildVocabulary, normalizeSpanishText, repairText } = await import('../lib/text.js');
const { analyticalQuestions, finalizeQuestions, informativeText } = await import('../modules/hermes/questions.js');
const { buildExtractiveQuestions } = await import('../modules/hermes/grounding.js');
const { isQuestionAcceptable, normalizeQuestionText } = await import('../modules/hermes/question-quality.js');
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
test('no deja rótulos de PDF en mayúsculas ni viñetas dentro de la pregunta', () => {
    const text = 'El bien jurídico protegido es la libertad sexual de la persona. ' +
        'La conducta típica consiste en acceder carnalmente sin consentimiento. ' +
        'La pena será mayor cuando la víctima es menor de edad.';
    const label = 'BIEN JURIDICO PROTEGIDO • El bien jurídico protegido';
    const questions = analyticalQuestions(label, text, 12);
    assert.ok(questions.length >= 3);
    assert.ok(!questions.some((question) => /BIEN JURIDICO|•/i.test(question)));
    assert.ok(!questions.some((question) => /¿Qué es «|cómo le explicarías/i.test(question)));
    assert.ok(questions.some((question) => /bien jurídico protegido/i.test(question)));
    const cached = finalizeQuestions(text, [
        '¿Cómo le explicarías a un compañero qué es «BIEN JURIDICO PROTEGIDO • El bien jurídico protegido»?',
        '¿Por qué el texto considera relevante el bien jurídico protegido?',
    ]);
    assert.deepEqual(cached, ['¿Por qué el texto considera relevante el bien jurídico protegido?']);
});
test('descarta definiciones obvias guardadas y preguntas con texto pegado de un PDF viejo', () => {
    const text = 'La libertad sexual es el derecho personalísimo que reconoce a toda persona la facultad de decidir libremente.';
    const kept = finalizeQuestions(text, [
        '¿Qué es «libertad sexual» y cómo lo explica el documento?',
        '¿Qué significa «Silavíctimatieneentrecatorceymenosdedieciochoañosdeedad»?',
        'Explica qué implica «físicaosensorialy elagenteaprovecha».',
    ]);
    assert.deepEqual(kept, []);
});
test('separa la viñeta pegada al concepto y no deja etiquetas rotas', () => {
    const vocabulary = buildVocabulary('El delito base de violación sexual se regula en el artículo 170. La víctima es la persona afectada. ' +
        'El delito base de violación sexual exige acceso carnal.');
    const fixed = repairText('•Eldelitobasede violación sexual', vocabulary);
    assert.match(fixed, /El delito base de violación sexual/i);
    assert.doesNotMatch(fixed, /Eldelitobasede/);
});
test('las preguntas del examen empiezan por comprensión y no usan moldes ni viñetas', () => {
    const text = 'El delito base de violación sexual es la conducta que vulnera la libertad sexual mediante acceso carnal. ' +
        'La víctima es la persona sobre la que recae la conducta. ' +
        'La pena será mayor cuando la víctima tiene entre catorce y menos de dieciocho años. ' +
        'El consentimiento no se presume cuando existe violencia o amenaza. ' +
        'La finalidad de la norma es proteger la dignidad y la indemnidad sexual.';
    const questions = buildExtractiveQuestions({
        chunks: [
            {
                id: 'chunk-1',
                chunkIndex: 0,
                page: 1,
                section: 'Delito base de violación sexual',
                label: 'Sesión 14',
                text,
                charOffset: 0,
            },
        ],
        documentId: 'doc-1',
        documentName: 'Sesión 14',
        count: 6,
        difficulty: 'intermedio',
        requestedKinds: ['open', 'reasoning', 'multiple', 'truefalse'],
    });
    assert.ok(questions.length >= 4);
    assert.ok(!questions.some((question) => /[•▪◦‣·]/.test(question.prompt)));
    assert.ok(!questions.some((question) => /se indica sobre|c[oó]mo se define o qu[eé]/i.test(question.prompt)));
    assert.ok(!questions.some((question) => /Eldelitobasede|Silavíctima/i.test(question.prompt)));
    assert.ok(['reasoning', 'open', 'definition'].includes(questions[0].kind));
});
test('normaliza mayúsculas mezcladas y quita el rótulo pegado al contenido', () => {
    const fixed = normalizeSpanishText('bIEN JURIDICO PROTEGIDO • El bien jurídico protegido es la Libertad Sexual.');
    assert.equal(fixed, 'El bien jurídico protegido es la libertad sexual.');
    assert.doesNotMatch(fixed, /bIEN|JURIDICO|•|Libertad Sexual/);
});
test('no muestra preguntas con mayúsculas mezcladas, rótulos ni fórmulas artificiales', () => {
    const malas = [
        'El texto sostiene que bIEN JURIDICO PROTEGIDO • El bien jurídico protegido es la Libertad Sexual. ¿Qué consecuencia se sigue de esa afirmación?',
        '¿Qué es «BIEN JURIDICO PROTEGIDO»?',
        'Considerando lo desarrollado en el apartado de la tipicidad objetiva, ¿qué implicancia se desprende de la configuración de la conducta?',
    ];
    for (const mala of malas) {
        const fixed = normalizeQuestionText(mala);
        assert.ok(!isQuestionAcceptable(fixed), `debió rechazarse (${isQuestionAcceptable(fixed) ? 'aceptada' : 'rechazada'}): ${fixed}`);
    }
    assert.ok(isQuestionAcceptable('¿Qué bien jurídico protege el delito de violación sexual?'));
});
test('la tutoría formula preguntas naturales y sin rótulos del PDF', () => {
    const text = 'bIEN JURIDICO PROTEGIDO • El bien jurídico protegido es la Libertad Sexual. ' +
        'La conducta típica consiste en acceder carnalmente sin consentimiento. ' +
        'La pena será mayor cuando la víctima es menor de edad. ' +
        'La finalidad de la norma es proteger la indemnidad sexual.';
    const questions = analyticalQuestions('Delito de violación sexual', text, 8);
    assert.ok(questions.length >= 4);
    for (const question of questions) {
        assert.doesNotMatch(question, /bIEN|JURIDICO|•/);
        assert.doesNotMatch(question, /El texto sostiene que|El texto afirma que/);
        assert.doesNotMatch(question, /¿Qué es «/);
        assert.match(question, /^¿[A-ZÁÉÍÓÚÑ]/);
    }
    assert.ok(questions.some((question) => /¿Qué bien jurídico protege el delito de violación sexual\?/.test(question)));
});
//# sourceMappingURL=hermes-text-repair.test.js.map