# HERMES — Progreso del proyecto

Actualizado: 2026-12-06

## Estado general

Hermes vive dentro del proyecto existente (`eton-lex`), en `/hermes`, con su
propio armazón, iconos y manifiesto. El enlace público y la base de datos no
cambian. Cada etapa se publica solo después de compilar, probar y verificar.

- URL fija: https://a7yp4cd07ujg-production-zay69hs2.us-central1.suga.run/hermes
- Repo: `gozzerzalet-blip/eton-lex` (flujo `develop` → CI → `main` → Suga)
- IA: proveedor configurado en el servidor (pollinations/ollama); sin claves nuevas
- Voz: una sola configuración compartida por chat, tutoría, exámenes y grupos;
  respaldo neuronal opcional y aviso honesto cuando la muestra no está clonada

## ETAPA 1 — Diagnóstico (completada)

Arquitectura encontrada:

- **Web**: React + Vite. Páginas `Hermes*.tsx`; armazón `HermesLayout.tsx`;
  rutas en `App.tsx` (`/hermes`, `/hermes/documentos`, `/hermes/hablar`,
  `/hermes/cuestionarios`, `/hermes/progreso`, `/hermes/comunidad`,
  `/hermes/personalizar`, `/hermes/configuracion`).
- **API**: Express + SQLite. Módulo `apps/api/src/modules/hermes/`:
  `hermes.routes.ts`, `questions.ts` (generación/evaluación con IA),
  `grounding.ts` (citas, recorte, evaluación léxica), `tts.ts` (voz opcional).
- **Documentos**: `ai_documents` + `document_chunks` (texto extraído, página,
  sección, índice de fragmento). Es la base real para la tutoría.
- **Datos Hermes**: `hermes_profiles`, `hermes_exams`, `hermes_exam_questions`,
  `hermes_answers`, `hermes_chat_messages`.
- **Avatar**: `HermesAvatar.tsx` (imagen exacta del usuario + animaciones) y
  `HermesTutorAvatar.tsx` (añade accesorios guardados).
- **Voz**: `useHermesVoice.ts` (TTS del navegador o audio del servidor, pausa,
  reanudar, repetir, micrófono) y `tts.ts` (ElevenLabs/OpenAI opcionales).
- **Exámenes**: escritos y orales, 1–20 preguntas, corrección con el documento.
- **Comunidad**: el armazón ya no muestra la marca heredada; perfiles, chat y
  llamadas se abren dentro de `/hermes`.

Riesgos detectados: el componente de comunidad introduce marca ajena; la
tutoría no existía; el avatar no tenía ojos animados; los exámenes no permitían
saltar preguntas.

## ETAPA 2 — Avatar (completada en esta iteración)

- [x] Personaje = icono exacto del usuario (`hermes-character-512.png`).
- [x] Animaciones de cuerpo (flotar, pensar, hablar, escuchar).
- [x] Ojos animados sobre el icono: parpadeo natural, mirada, párpados y
  expresiones (esperando, hablando, escuchando, pensando, acierto, fallo,
  duda, sorpresa, felicitación).
- [x] Avatar centrado y grande en tutoría y examen oral (también en móvil).
- [x] Vista previa de reacciones en `/hermes/personalizar`.
- Referencia visual del usuario: `Hermes_demo.html` (misma lógica de poses,
  aplicada al icono real sin sustituirlo).

## ETAPA 3 — Voz

- [x] Motor con pausas, normalización de siglas/números, pausa/reanudar/repetir.
- [x] Micrófono con respaldo escrito.
- [x] Una sola voz para todos los modos: `lib/hermesVoice.ts` elige y recuerda la
  voz natural del dispositivo; chat, tutoría, exámenes y grupos la comparten.
- [x] Muestra oficial actualizada con la grabación exacta del usuario
  (`hermes-voice-sample.mp3`, 267 054 bytes, SHA-256 `d183a6dd…8baa8`).
- [x] La identidad vocal se guarda en el backend junto a la huella SHA-256 de la
  muestra; si el audio cambia, el clon anterior se invalida y se recrea.
- [x] `/api/hermes/tts/status` informa `exactVoice`, `cloned`, `referenceHash`,
  `referenceBytes`, `reason` y la muestra disponible;
  `/api/hermes/tts/sample` permite escuchar el MP3 original.
- [x] La interfaz ya no afirma que la muestra está activa si no hay clonación.
- [x] Si hay una voz oficial clonada y el proveedor falla, se muestra el error:
  no se sustituye en silencio por la voz del navegador.
- [x] Modo estricto por defecto: sin clon, Hermes no usa ninguna otra voz; lee
  en pantalla y permite escuchar la muestra. La voz del dispositivo solo se
  habilita con una casilla expresa en Personalizar → Voz.
- [x] Tono alegre y cercano: estilo expresivo en ElevenLabs y prompts cálidos,
  sin muletillas de asistente automático.
- [x] Pruebas automáticas de integridad de la muestra, estado honesto y uso del
  mismo hook de voz en todas las pantallas de Hermes.
- [ ] Clonación exacta de la muestra: requiere proveedor autorizado con clave
  (`ELEVENLABS_API_KEY`); sin ella se usa la mejor voz del dispositivo.
- [ ] Pulir pronunciación jurídica y sincronía fina con el avatar.

## ETAPA 4 — Tutoría de estudio por etapas (funcional)

- [x] Secciones persistentes a partir de `document_chunks` (sin resumir).
- [x] Orden obligatorio por apartado: entender → lenguaje jurídico → comprobar →
  memorizar, guardado en `hermes_tutor_sections.stage`.
- [x] Explicación desde cero con ejemplo cotidiano y explicación jurídica
  separadas, sin mezclar niveles.
- [x] Preguntas de comprensión una por una (2 por apartado), con avance solo si
  se expresa la idea principal; respuesta parcial o errónea vuelve a explicar
  con otro ejemplo y repite la misma pregunta.
- [x] Fijación final: definición breve, palabras clave y frase modelo de examen.
- [x] Saltar apartado y “recordarme lo que falta”.
- [x] Rutas `/api/hermes/tutor/:documentId` (estado, explicar por `step`,
  responder, completar, saltar) y página `/hermes/tutoria`.
- [x] La corrección con IA tiene límite de 22 s; si falla o se corta, se mide el
  respaldo real de la respuesta en el texto del apartado antes de castigarla.
- [x] Clase en vivo sin botones por respuesta: Hermes explica, pregunta, abre el
  micrófono solo, envía la respuesta dictada, corrige y decide si repite,
  explica de otra forma o avanza. Solo queda «Detener» durante la clase.
- [x] «Comenzar clase» reinicia la explicación sencilla del apartado actual y
  «Continuar clase» retoma la etapa guardada; ambos hablan con la misma voz
  clonada que las preguntas de examen, sin elegir otra voz.
- [x] Órdenes habladas en frases cortas: «más sencillo», «otro ejemplo»,
  «repite», «siguiente» y «detente»; una respuesta larga no se confunde con
  una orden. Cancelar el micrófono al detener ya no se trata como error.

### Ronda de fluidez de voz (2026-12-06)

- [x] Medición real con `apps/api/src/scripts/tts-latency-probe.ts`: XTTS cuesta
  ~9 s fijos + ~0,13 s por carácter, en serie (19 caracteres → 3,3 s en caliente;
  300 caracteres → ~45–50 s). No hay atajo gratuito.
- [x] Caché en disco (`data/tts-cache`, 400 archivos) y deduplicación de
  peticiones simultáneas: una frase repetida suena en milisegundos y sobrevive a
  reinicios. Verificado: primera síntesis 29 s, segunda 30 ms.
- [x] `POST /hermes/tts/prefetch` y `prefetch()` en el frontend para preparar el
  audio de lo que Hermes dirá, sin reproducirlo.
- [x] `warmVoice()` presintetiza «Empecemos la clase», «Continuamos donde lo
  dejamos» y «Te escucho» al arrancar el servidor.
- [x] La tutoría adelanta la explicación y su audio al abrirse; «Comenzar clase»
  reutiliza esa explicación en vez de pedirla otra vez.
- [x] El turno completo se prepara antes de sonar: se eliminó el corte prematuro
  del watchdog y ya no hay pausas a mitad de una explicación.
- [x] `normalizeForSpeech` elimina emojis, markdown, citas `[F1]`, viñetas,
  `jaja`/`mmm`, puntuación repetida y cualquier símbolo fuera de letras,
  números y `. , ; : ! ? ¿ ¡`.
- [x] Prompts acortados a 40–65 palabras (simple/legal), 30–50 (memoria) y 35–55
  (otro ejemplo) para reducir el tiempo de generación.
- [x] XTTS con `temperature: 0.75` y `speed: 0.95`: voz más cálida y pausada.
- [ ] Reproducción instantánea de frases largas con clon exacto: solo es posible
  con un proveedor de pago (ElevenLabs). Con XTTS gratuito la espera se paga una
  vez por frase y después queda en caché.
- [x] Publicado en `develop` y `main` (commit `5a8601d`, CI `47739042682`):
  producción sirve `assets/index-DXHrn1WW.js` y service worker `eton-lex-v25`.
- [x] Corrección: abrir la tutoría ya **no** genera ni reinicia la explicación;
  solo calienta el audio de lo que ya está guardado. Así «Continuar clase»
  retoma de verdad la etapa y no vuelve a «simple».
- [x] Corrección del texto hablado: «Requisitos:.» ya no se pronuncia así, las
  listas no dejan comas sueltas al inicio, las flechas se leen como «implica» y
  los correos no se deletrean. Cubierto por una prueba funcional de
  `normalizeForSpeech` (12/12 en la suite de voz).

## ETAPA 5 — Biblioteca y memoria (funcional)

- [x] Progreso por documento, reanudar donde se quedó.
- [x] Informe final y refuerzo de puntos débiles.

## ETAPA 6–7 — Exámenes

- [x] Escritos y orales con corrección anclada al documento.
- [x] Permitir 1–20 preguntas y saltar preguntas (queda como “sin responder”
  en el informe).
- [x] Reacciones del avatar al corregir (acierto, parcial, fallo).

## ETAPA 8 — PWA

- [x] Manifiesto e iconos de Hermes; instalable desde el navegador.
- [ ] Verificar instalación en Android/iPhone/escritorio.

## ETAPA 9 — Comunidad y tutoría en grupo (funcional)

- [x] Perfil propio con foto, portada, universidad, IQ opcional y privacidad por
  campo (el IQ solo se muestra a quien el estudiante autoriza).
- [x] Buscar personas, enviar/aceptar solicitudes y abrir conversaciones.
- [x] Mensajes dentro de Hermes (`/hermes/mensajes`) con burbujas tipo iMessage,
  adjuntos, notas de voz, colores y llamadas WebRTC de audio/video.
- [x] Perfil dentro de Hermes (`/hermes/perfil/:id`) sin marca heredada.
- [x] Tutoría en grupo (`/hermes/grupos`): se elige un documento, Hermes genera
  preguntas verificables, comparte un código de 6 caracteres y cada miembro
  responde por separado. El anfitrión ve el avance y puede cerrar la sesión.
- [x] Corrección de la tutoría en grupo con el mismo límite de 22 s y respaldo
  léxico que la tutoría individual.

## ETAPA 10 — Pruebas

- [x] `npm run typecheck`, pruebas de la API y compilaciones de producción.
- [x] Regresión de documentos, biblioteca, exámenes, grupos, progreso y voz.
- [x] Tutoría verificada en el navegador: entender → jurídico → comprobar (2
  preguntas) → memorizar → completar, con avance real de progreso (33 % → 50 %).
- [x] Una respuesta correcta con sinónimos ya no se marca como parcial: si el
  modelo exige palabras literales, se mide el respaldo léxico en el texto y el
  ajuste de la respuesta a la pregunta.
- [x] Chat por streaming verificado en el navegador: la respuesta aparece por
  partes (35 fragmentos SSE en la prueba de API) y las citas llegan al final,
  sin errores de consola.
- [x] Respuestas repetidas aceleradas con caché de 10 minutos y contexto más
  corto: la misma pregunta pasó de 3,34 s a 0,33 s en la prueba local.
- [x] Estado de voz verificado en `/hermes/personalizar`: muestra la huella y el
  tamaño reales, permite escuchar el MP3 oficial y explica qué clon está activo.
  Por defecto no se usa otra voz; la voz del dispositivo solo se habilita con una
  casilla expresa.
- [x] Clon gratuito activo por defecto: XTTS v2 recibe la muestra WAV oficial
  (`hermes-voice-sample.wav`, PCM mono 24 kHz), recortada sin los 3 s de silencio
  inicial y normalizada a −16 LUFS, la sube una vez a un espacio público de
  Hugging Face y sintetiza con el timbre del estudiante. No usa voz genérica ni
  necesita clave. Si el espacio con GPU agota su cuota anónima, Hermes pasa solo
  a un respaldo de CPU: verificado de punta a punta en local (18,9 s para una
  frase corta; con GPU son ~4 s). La interfaz distingue `cloned: true` de
  `exactVoice: true` y avisa que XTTS es aproximado.
- [x] Chat, tutoría, exámenes y grupos muestran el aviso `voice.error`: si la voz
  oficial no está activa, el estudiante ve por qué no suena en vez de quedarse
  con una respuesta muda.
- [x] Muestra medida: 15,6 s, 597 tramas, ~137 kbps, 44,1 kHz. Suficiente para
  clonación instantánea; se documenta que 1–2 minutos dan más estabilidad.
- [x] CI en verde; `main` y producción actualizados
  (`assets/index-C3renFQt.js`, service worker `eton-lex-v24`).
- [x] App de Android: contenedor nativo en `android/` y flujo
  `.github/workflows/apk.yml`; el APK queda en la release `apk-latest` y como
  artefacto `hermes-apk`. Documentado en `docs/APP.md`.
- [x] Errores de consola corregidos: los dos scripts inline de `index.html` se
  movieron a `/boot.js` para cumplir `script-src 'self'`; el botón de la página
  sin conexión ya no usa `onclick` inline. Service worker `eton-lex-v23`.

## Siguiente tarea

**La voz ya suena con tu timbre sin pagar nada**, mediante XTTS. Es un clon
aproximado: conserva el timbre, no la copia exacta, y la velocidad depende de la
cuota gratuita (GPU ~4 s por frase; respaldo CPU ~19 s).

Para la reproducción **exacta y rápida**, crear una clave de ElevenLabs y
cargarla en Suga → servicio `eton-lex` → **Env Vars**:

```bash
HERMES_TTS_PROVIDER=elevenlabs
ELEVENLABS_API_KEY=<clave>
```

Al reiniciar, la primera síntesis clona la muestra y `GET /api/hermes/tts/status`
debe devolver `exactVoice: true`. Después hay que probar el mismo texto en chat,
tutoría, exámenes y grupos.

Para mejorar la velocidad sin pagar, un token gratuito de Hugging Face en
`HERMES_HF_TOKEN` sube la cuota de GPU de ZeroGPU. Sin token, el respaldo de CPU
funciona pero es lento; nunca se sustituye por otra voz.

Falta también verificar la instalación PWA en iPhone/Android/escritorio y probar
la reproducción en un teléfono real.

### Archivos tocados en esta iteración

- `apps/api/src/data/hermes-voice-sample.mp3` (grabación oficial del usuario)
- `apps/api/src/data/hermes-voice-sample.wav` (PCM mono 24 kHz para XTTS)
- `apps/api/src/modules/hermes/tts.ts` (XTTS con GPU y respaldo CPU, ElevenLabs,
  identidad ligada a la muestra y caché)
- `apps/api/src/config.ts` (XTTS por defecto, espacios y token opcional)
- `apps/web/src/lib/hermesVoice.ts` (voz única y recordada en el equipo)
- `apps/web/src/lib/useHermesVoice.ts` (espera el estado antes de decidir motor;
  nunca sustituye una voz clonada)
- `apps/web/src/pages/HermesChat.tsx` (respuesta por streaming, sin esperar el
  texto completo)
- `apps/web/src/pages/HermesTutor.tsx` (tutoría por cuatro etapas)
- `apps/web/src/pages/HermesCustomize.tsx` (estado honesto del clon)
- `apps/web/src/lib/hermes.ts` (tipos de etapas y estado de voz)
- `apps/api/src/modules/hermes/tutor.ts` (máquina de etapas y corrección robusta)
- `apps/api/src/modules/hermes/tutor.routes.ts` (`step`, `complete`)
- `apps/api/src/modules/hermes/questions.ts` (evaluación semántica, preguntas
  variadas y respuesta por partes)
- `apps/api/src/modules/hermes/hermes.routes.ts` (`/chat/stream`, `/tts/sample`)
- `apps/api/src/tests/voice-identity.test.ts` (integridad y honestidad de la voz)
- `apps/api/src/db/schema.sql` y `db/index.ts` (columnas de etapa y migración)
- `docs/HERMES.md`, `docs/APP.md`, `HERMES_PROGRESS.md`
- `apps/web/public/sw.js` (caché v23)

### Archivos de la iteración anterior

- `apps/web/src/components/HermesAvatar.tsx` (ojos, párpados, expresiones)
- `apps/web/src/pages/HermesExams.tsx` (avatar oral centrado, 1–20, saltar)
- `apps/web/src/pages/HermesChat.tsx` (estado “sorprendido”)
- `apps/web/src/App.tsx`, `HermesLayout.tsx` (ruta y navegación)
- `apps/api/src/lib/auth.ts`, `modules/auth/auth.routes.ts` (IQ y privacidad)
- `apps/api/src/modules/users/users.routes.ts` (IQ en búsquedas y contactos)
- `apps/api/src/lib/http.ts` (validación Zod → 400, sin caídas del servidor)
- `apps/web/src/pages/HermesGroups.tsx` (tutoría en grupo)
- `apps/web/src/pages/Community.tsx`, `Messages.tsx`, `Profile.tsx`
  (rutas y marca dentro de Hermes, IQ, portada y privacidad)
- `apps/web/src/components/HermesLayout.tsx` (Mensajes, Mi perfil, Grupos)

## 2026-12-06 — Voz sin trabas y sin «punto dos»

- La tutoría ya no antepone «Apartado N» al hablar: se oía como «punto dos».
  Ahora la explicación empieza directamente por el contenido.
- `cleanTutorText` limpia tanto las explicaciones nuevas como las ya guardadas:
  quita «punto dos», «2.1», «como vimos en el apartado 2» y cambia al profesor,
  la universidad o el curso por «el texto», «la institución» y «el documento».
- XTTS deja de recortar silencios (`REMOVE_SILENCE = false`). El recorte
  agresivo (300 ms → 100 ms) era lo que hacía sonar la voz entrecortada.
- La clave de caché incluye `VOICE_RECIPE` (`xtts-natural-v2`): el audio viejo,
  grabado con la receta anterior, no se reutiliza.
- Al abrir la tutoría se prepara también el audio de la explicación sencilla,
  aunque la etapa guardada sea otra, para que «Comenzar clase» no deje silencio.
- Suite de voz: 13/13. Typecheck y build correctos.
