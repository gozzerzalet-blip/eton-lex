/** Prueba HTTP del paso «Aplicación práctica» de la tutoría de Hermes. */
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../app.js';
import { db, uuid } from '../db/index.js';
import { signAccess } from '../lib/auth.js';
const userId = uuid();
db.prepare('INSERT INTO users (id, email, password_hash, name, role) VALUES (?, ?, ?, ?, ?)')
    .run(userId, 'practica@prueba.local', 'hash-de-prueba', 'Prueba práctica', 'student');
const documentId = uuid();
const texto = 'La omisión a la asistencia familiar se produce cuando se incumple la obligación alimentaria. ' +
    'El pago parcial de la deuda no está contemplado: debe pagarse el monto total. ' +
    'Si se incumple, se procede con la acción penal por omisión a la asistencia familiar. ' +
    'También se sanciona la simulación de obligación de alimentos y el abandono malicioso del trabajo. ' +
    'Puede intervenir una persona cómplice y se consideran agravantes la lesión grave previsible y la muerte previsible.';
db.prepare(`INSERT INTO ai_documents (id, user_id, name, mime, size, path, extracted, pages)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(documentId, userId, 'Apunte de omisión a la asistencia familiar.txt', 'text/plain', texto.length, '/tmp/apunte.txt', texto, 1);
db.prepare(`INSERT INTO document_chunks
     (id, document_id, user_id, chunk_index, page, char_offset, section, label, text, chars)
   VALUES (?, ?, ?, 0, 1, 0, 'Artículo 149°', 'Artículo 149°', ?, ?)`).run(uuid(), documentId, userId, texto, texto.length);
const token = signAccess({ id: userId, email: 'practica@prueba.local', name: 'Prueba práctica', role: 'student' });
const app = createApp();
const server = http.createServer(app);
await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
});
const address = server.address();
const port = typeof address === 'object' && address ? address.port : 0;
const base = `http://127.0.0.1:${port}`;
const auth = { authorization: `Bearer ${token}` };
const jsonHeaders = { ...auth, 'content-type': 'application/json' };
try {
    const stateRes = await fetch(`${base}/api/hermes/tutor/${documentId}`, { headers: auth });
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json());
    const sectionId = state.current?.id;
    assert.ok(sectionId, 'debe existir un apartado actual');
    const practiceRes = await fetch(`${base}/api/hermes/tutor/${documentId}/explain`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ sectionId, step: 'practice' }),
    });
    const practiceText = await practiceRes.text();
    assert.equal(practiceRes.status, 200, `el paso practice no debe fallar: ${practiceText}`);
    const practice = JSON.parse(practiceText);
    assert.equal(practice.stage, 'practice');
    assert.ok(typeof practice.practice === 'string' && practice.practice.length > 40);
    const checkRes = await fetch(`${base}/api/hermes/tutor/${documentId}/explain`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ sectionId, step: 'check' }),
    });
    assert.equal(checkRes.status, 200);
    const check = (await checkRes.json());
    assert.equal(check.stage, 'check');
    assert.ok(typeof check.question === 'string' && check.question.length > 5);
    const invalidRes = await fetch(`${base}/api/hermes/tutor/${documentId}/explain`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ sectionId, step: 'no-existe' }),
    });
    assert.equal(invalidRes.status, 400);
    const questionsRes = await fetch(`${base}/api/hermes/tutor/${documentId}/questions`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ sectionId }),
    });
    const questionsText = await questionsRes.text();
    assert.equal(questionsRes.status, 200, `la renovación de preguntas falló: ${questionsText}`);
    const renewed = JSON.parse(questionsText);
    assert.ok(Array.isArray(renewed.questions) && renewed.questions.length > 0);
    assert.equal(renewed.state.current.stage, 'check');
    assert.equal(renewed.state.current.checkIndex, 0);
    // Regresión: un apartado antiguo puede quedar con el índice adelantado y sin
    // preguntas guardadas. La pantalla debe recuperarse sola, sin quedarse en
    // blanco ni mostrar «6 de 3».
    db.prepare(`UPDATE hermes_tutor_sections
        SET check_questions_json = '[]', check_index = 5, stage = 'check', last_question = NULL
      WHERE id = ? AND user_id = ?`).run(sectionId, userId);
    const recoveredRes = await fetch(`${base}/api/hermes/tutor/${documentId}`, { headers: auth });
    assert.equal(recoveredRes.status, 200);
    const recovered = (await recoveredRes.json());
    assert.ok(recovered.current.checkTotal >= 3, 'debe reconstruir las preguntas del apartado');
    assert.ok(recovered.current.checkIndex < recovered.current.checkTotal, 'el índice debe quedar dentro del total');
    assert.ok(typeof recovered.current.question === 'string' && recovered.current.question.length > 5, 'la pregunta visible no puede quedar vacía');
    const retryRes = await fetch(`${base}/api/hermes/tutor/${documentId}/explain`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ sectionId, step: 'check' }),
    });
    const retry = (await retryRes.json());
    assert.equal(retryRes.status, 200);
    assert.ok(typeof retry.question === 'string' && retry.question.length > 5);
    assert.equal(retry.checkTotal, retry.state.current.checkTotal);
    // Regresión: un apartado viejo puede quedar «en curso» antes que el actual.
    // La respuesta debe referirse al apartado que se está explicando, no al
    // primero que encuentre la base de datos.
    db.prepare(`INSERT INTO hermes_tutor_sections
       (id, user_id, document_id, position, title, page, start_chunk, end_chunk, source_text, chars, status, stage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'evaluating', 'simple')`).run(uuid(), userId, documentId, -1, 'Apartado señuelo', 1, 0, 0, texto, texto.length);
    const focusedRes = await fetch(`${base}/api/hermes/tutor/${documentId}/explain`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ sectionId, step: 'practice' }),
    });
    const focused = (await focusedRes.json());
    assert.equal(focusedRes.status, 200);
    assert.equal(focused.state.current.id, sectionId, 'el estado debe seguir el apartado explicado');
    assert.ok(typeof focused.state.current.practice === 'string' && focused.state.current.practice.length > 40, 'la aplicación práctica debe quedar guardada y visible en el estado');
    const afterRes = await fetch(`${base}/api/hermes/tutor/${documentId}`, { headers: auth });
    const after = (await afterRes.json());
    assert.equal(after.current.id, sectionId, 'la recarga no debe saltar a otro apartado abierto');
    console.log(JSON.stringify({ ok: true, stages: ['practice', 'check'], invalidRejected: true, renewed: renewed.questions.length }));
}
finally {
    await new Promise((resolve) => server.close(() => resolve()));
}
//# sourceMappingURL=hermes-tutor-practice-probe.js.map