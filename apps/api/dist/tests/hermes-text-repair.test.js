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
const { isQuestionAcceptable, normalizeQuestionText, questionSimilarity } = await import('../modules/hermes/question-quality.js');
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
test('no parte palabras legítimas al reconstruir texto pegado', () => {
    // El vocabulario del documento contiene «fundamental», «es», «a» y «mental».
    // Antes, la reconstrucción de tiras largas elegía «fundamental es» o
    // «fund a mental» y el estudiante veía preguntas con palabras partidas.
    const vocabulary = buildVocabulary('El derecho fundamental es importante. El principio fundamental tambien. ' +
        'La garantia constitucional protege el nucleo fundamental de la libertad sexual.');
    const fixed = repairText('Los derechos fundamentales son importantes y el principio fundamental tambien.', vocabulary);
    assert.match(fixed, /derechos fundamentales/);
    assert.doesNotMatch(fixed, /fundamental es|fund a mental/);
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
test('no repite el mismo concepto ni pega el título del artículo en las preguntas', () => {
    // Caso real: el PDF trae el rótulo «Bien jurídico protegido también» unido a
    // la oración siguiente y un título de sección con número de artículo.
    const text = [
        'Bien jurídico protegido también',
        'El bien jurídico protegido es la libertad sexual.',
        'La libertad sexual es el derecho de toda persona a decidir sobre su propio cuerpo.',
        'Artículo 175°. Violación sexual mediante engaño',
        'El que mediante engaño practica actos sexuales con una persona mayor de catorce años.',
        'La pena será de cuatro a ocho años de privación de la libertad.',
    ].join('\n');
    const exam = buildExtractiveQuestions({
        chunks: [{
                id: 'chunk-1',
                chunkIndex: 0,
                page: 1,
                section: 'Artículo 175°. Violación sexual mediante engaño',
                label: 'Sesión 14',
                text,
                charOffset: 0,
            }],
        documentId: 'doc-1',
        documentName: 'Sesión 14',
        count: 8,
        difficulty: 'intermedio',
        requestedKinds: ['open', 'reasoning', 'multiple', 'truefalse'],
    });
    const examPrompts = exam.map((question) => question.prompt);
    const tutorPrompts = analyticalQuestions('Artículo 175°. Violación sexual mediante engaño', text, 8);
    const prompts = [...examPrompts, ...tutorPrompts];
    assert.ok(prompts.length > 0);
    for (const prompt of prompts) {
        assert.doesNotMatch(prompt, /art[ií]culo\s*175/i, `título incrustado: ${prompt}`);
        assert.doesNotMatch(prompt, /bien jur[ií]dico protegido tambi[eé]n/i, `rótulo pegado: ${prompt}`);
        assert.doesNotMatch(prompt, /tambi[eé]n\s+El\s+bien/i, `rótulo pegado: ${prompt}`);
        assert.doesNotMatch(prompt, /(?:El Libertad|La Bien)\b/i, `artículo mal concordado: ${prompt}`);
    }
    // Dentro de cada pantalla no puede haber dos preguntas equivalentes.
    for (const list of [examPrompts, tutorPrompts]) {
        for (let i = 0; i < list.length; i += 1) {
            for (let j = i + 1; j < list.length; j += 1) {
                assert.ok(questionSimilarity(list[i], list[j]) < 0.7, `preguntas repetidas:\n- ${list[i]}\n- ${list[j]}`);
            }
        }
    }
});
test('la revisión final descarta las cuatro preguntas repetidas del caso real', () => {
    const text = 'El bien jurídico protegido es la libertad sexual. ' +
        'La libertad sexual es el derecho de toda persona a decidir sobre su propio cuerpo.';
    const malas = [
        '¿Cómo se vulnera el bien jurídico protegido también en el artículo 175°. Violación Sexual mediante Engaño?',
        '¿Qué caso pondría en riesgo el bien jurídico protegido también en el artículo 175°. Violación Sexual mediante Engaño?',
        '¿Qué diferencia hay entre el bien jurídico protegido y el bien jurídico protegido también? Explica al menos un criterio.',
        'Un compañero afirma: «Bien jurídico protegido también El bien jurídico protegido es la libertad sexual.»\n\n¿Es correcta esa afirmación?',
    ];
    assert.deepEqual(finalizeQuestions(text, malas), []);
});
//# sourceMappingURL=hermes-text-repair.test.js.map