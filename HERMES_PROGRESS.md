# HERMES — Progreso del proyecto

Actualizado: 2026-12-03

## Estado general

Hermes vive dentro del proyecto existente (`eton-lex`), en `/hermes`, con su
propio armazón, iconos y manifiesto. El enlace público y la base de datos no
cambian. Cada etapa se publica solo después de compilar, probar y verificar.

- URL fija: https://a7yp4cd07ujg-production-zay69hs2.us-central1.suga.run/hermes
- Repo: `gozzerzalet-blip/eton-lex` (flujo `develop` → CI → `main` → Suga)
- IA: proveedor configurado en el servidor (pollinations/ollama); sin claves nuevas
- Voz: navegador (Web Speech) con respaldo neuronal opcional ya existente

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
- [ ] Ajustes de pronunciación jurídica y sincronía fina con el avatar.

## ETAPA 4 — Tutoría de estudio (funcional)

- [x] Secciones persistentes a partir de `document_chunks` (sin resumir).
- [x] Explicación sencilla + ejemplo + definición + comprobación.
- [x] Estados por sección y avance solo con comprensión.
- [x] Saltar pregunta y “recordarme lo que me falta”.
- [x] Rutas `/api/hermes/tutor/:documentId` (estado, explicar, responder,
  saltar) y página `/hermes/tutoria`.
- [x] La corrección con IA tiene límite de 22 s; si tarda, se evalúa contra el
  texto para no dejar la clase colgada.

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

- [ ] Regresión completa antes de cada publicación.

## Siguiente tarea

Páginas nuevas verificadas en el navegador (escritorio y ancho móvil):
`/hermes/grupos` (crear, unirse, responder), `/hermes/mensajes` y
`/hermes/perfil` (IQ, portada, privacidad). Las respuestas ajenas de la tutoría
en grupo solo se revelan cuando la persona ya respondió su pregunta o cuando la
sesión se cerró; el botón «Cerrar» aparece solo para el anfitrión.

Falta pulir la pronunciación jurídica de la voz (artículos, acrónimos, cifras y
fechas) y verificar la instalación PWA en iPhone/Android/escritorio.

### Archivos tocados en esta iteración

- `apps/web/src/components/HermesAvatar.tsx` (ojos, párpados, expresiones)
- `apps/web/src/pages/HermesTutor.tsx` (nueva tutoría)
- `apps/web/src/pages/HermesCustomize.tsx` (vista previa de reacciones)
- `apps/web/src/pages/HermesExams.tsx` (avatar oral centrado, 1–20, saltar)
- `apps/web/src/pages/HermesChat.tsx` (estado “sorprendido”)
- `apps/web/src/lib/hermes.ts` (tipos y llamadas de tutoría/saltar)
- `apps/web/src/App.tsx`, `HermesLayout.tsx` (ruta y navegación)
- `apps/api/src/modules/hermes/tutor.ts`, `tutor.routes.ts` (nuevo)
- `apps/api/src/modules/hermes/questions.ts` (`explainSection`)
- `apps/api/src/modules/hermes/hermes.routes.ts` (skip, mínimo 1)
- `apps/api/src/db/schema.sql` (tablas de tutoría y de grupo)
- `apps/api/src/lib/auth.ts`, `modules/auth/auth.routes.ts` (IQ y privacidad)
- `apps/api/src/modules/users/users.routes.ts` (IQ en búsquedas y contactos)
- `apps/api/src/lib/http.ts` (validación Zod → 400, sin caídas del servidor)
- `apps/web/src/pages/HermesGroups.tsx` (tutoría en grupo)
- `apps/web/src/pages/Community.tsx`, `Messages.tsx`, `Profile.tsx`
  (rutas y marca dentro de Hermes, IQ, portada y privacidad)
- `apps/web/src/components/HermesLayout.tsx` (Mensajes, Mi perfil, Grupos)
- `apps/web/public/sw.js` (caché v17)
