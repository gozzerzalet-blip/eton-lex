# Hermes — tutor académico con voz

Hermes es una **aplicación independiente** dentro del mismo dominio: sus rutas
viven bajo `/hermes`, con su propio armazón, menú, título de pestaña, icono y
manifiesto. No comparte el encabezado ni el pie de ETON LEX. Trabaja **solo con
los documentos que sube el estudiante**: no usa conocimiento externo, no inventa
páginas y no rellena preguntas cuando el archivo no tiene texto legible.

## Rutas de la aplicación

| Ruta | Contenido |
| --- | --- |
| `/hermes/entrar` | Acceso y creación de cuenta con identidad de Hermes |
| `/hermes` | Inicio, modos de estudio, resumen real de actividad |
| `/hermes/documentos` | Subir, previsualizar, reemplazar y eliminar PDF/DOCX/TXT |
| `/hermes/hablar` | Chat fundamentado, con voz y dictado |
| `/hermes/tutoria` | Tutoría por etapas: entender → jurídico → comprobar → memorizar |
| `/hermes/cuestionarios` | Exámenes escritos y orales, uno a uno o todos al final |
| `/hermes/progreso` | Puntajes, precisión por sección y temas por reforzar |
| `/hermes/comunidad` | Comunidad dentro del armazón de Hermes |
| `/hermes/personalizar` | Gafas, grosor, color, accesorios desbloqueables y voz |
| `/hermes/configuracion` | Cuenta, tema, instalación y sesión |

## API (`/api/hermes`)

Todas las rutas requieren sesión (`Authorization: Bearer …`).

- `GET/PUT /profile` — personalización del personaje y la voz.
- `GET /documents`, `POST /documents` (campo `files`), `GET /documents/:id/preview`, `DELETE /documents/:id`.
- `POST /exams` — crea un examen escrito u oral desde un documento.
- `GET /exams`, `GET /exams/:id`, `GET /exams/:id/questions`.
- `POST /exams/:id/answers` — registra y corrige una respuesta.
- `POST /exams/:id/finish`, `GET /exams/:id/result`.
- `POST /exams/:id/practice-failed` — refuerzo solo con lo fallado.
- `POST /chat` — respuesta fundamentada (RAG) sobre `document_chunks`.
- `POST /chat/stream` — la misma respuesta por SSE (`delta`, `done`, `error`)
  para que el estudiante empiece a leer mientras el modelo escribe.
- `GET /chat/history`, `GET /progress`.
- `GET /tts/status` — estado real de la voz: `exactVoice` solo es verdadero si
  el proveedor configurado ya clonó la muestra vigente; incluye `referenceHash`
  y `referenceBytes` para comprobar que la identidad vocal corresponde al audio
  oficial.
- `GET /tts/sample` — devuelve la muestra original para compararla.
- `POST /tts` — audio natural del texto; responde 503 si no hay proveedor. Por
  defecto el frontend no cambia a otra voz; la voz del dispositivo solo se usa
  si el estudiante la habilita expresamente.
- `GET /tutor/:documentId` — estado de la tutoría (secciones, etapa actual,
  preguntas, progreso y lo que falta).
- `POST /tutor/:documentId/explain` — `{ sectionId?, step }`, con `step` en
  `simple | legal | check | memory | simpler | example | reinforce`.
- `POST /tutor/:documentId/answer` — corrige la pregunta actual y avanza solo si
  la idea principal está comprendida.
- `POST /tutor/:documentId/complete` — cierra el apartado después de memorizar.
- `POST /tutor/:documentId/skip` — salta el apartado y lo deja en «Lo que falta».

## Método de tutoría (orden obligatorio)

Cada apartado se enseña siempre en este orden, y el avance se guarda en SQLite:

1. **Entender**: explicación desde cero, con palabras cotidianas, comparaciones
   y un ejemplo de la vida real. No se supone conocimiento jurídico previo.
2. **Lenguaje jurídico**: la misma idea con terminología correcta, definiciones,
   diferencias y artículos solo si aparecen literalmente en el documento.
3. **Comprobar**: una pregunta corta por vez, de menor a mayor dificultad. No se
   avanza sin expresar la idea principal. Si la respuesta es parcial o errónea,
   se detecta qué faltó y se vuelve a explicar con otro ejemplo.
4. **Memorizar**: definición breve, palabras clave, elementos que no se deben
   olvidar y una frase modelo para un examen oral o escrito.

La simplificación nunca cambia el significado jurídico ni añade artículos,
cifras o doctrina que el texto no respalde.

## Garantías académicas

1. La extracción reutiliza `extractDocument`/`chunkDocument`, que conservan
   página y sección cuando el formato lo permite.
2. Los prompts entregan al modelo únicamente fragmentos del documento.
3. Toda pregunta del modelo se valida contra el fragmento citado; si no cita
   texto real, se descarta. La explicación se sustituye por la cita literal si
   no se apoya en el texto.
4. Si el proveedor de IA falla, se generan preguntas extractivas con frases
   literales del documento. Nunca se rellena con contenido inventado.
5. Los PDF escaneados sin texto se informan como tales: no hay OCR en el
   servidor y no se inventa su contenido.

## Personaje

El avatar es **el icono original del usuario** (`icon-1024.png`), servido como
`/hermes-character-512.png`. No se redibuja ni se sustituye por otro personaje.
Las animaciones (flotar, pensar, hablar, escuchar) se aplican sobre la imagen y
los accesorios desbloqueables se superponen encima. Como el icono ya trae sus
gafas redondas, la interfaz no ofrece cambiar forma, grosor ni color de gafas;
los campos siguen en la base de datos para no perder datos.

## Voz

- **Motor neuronal opcional** (backend): ElevenLabs u OpenAI. Si existe clave,
  el navegador recibe audio MP3 ya sintetizado y nunca ve la credencial. Con
  ElevenLabs, la primera síntesis clona la muestra
  `apps/api/src/data/hermes-voice-sample.mp3` y guarda el `voice_id` en
  `schema_meta`.
- **Identidad vocal ligada a la muestra**: al arrancar se calcula la huella
  SHA-256 del MP3 oficial y se guarda junto al `voice_id`. Si el archivo cambia
  (nueva grabación), el clon anterior se descarta y se vuelve a crear desde el
  audio vigente. El modelo de IA no interviene en esta decisión: la voz es
  independiente del proveedor conversacional.
- **Duración de la muestra**: el MP3 oficial dura unos **15,6 s** (597 tramas,
  ~137 kbps, 44,1 kHz). Alcanza para *Instant Voice Cloning*, aunque el proveedor
  recomienda 1–2 minutos para un parecido más estable. Si se reemplaza por una
  grabación más larga, la huella cambia y el clon se regenera solo.
- **Voz del dispositivo (opcional)**: `SpeechSynthesis` del navegador queda como
  respaldo, pero **no se usa por defecto**. Si el estudiante activa la casilla
  en Personalizar → Voz, la voz se elige una sola vez en `lib/hermesVoice.ts` y
  se recuerda en el dispositivo, de modo que el chat, la tutoría, los exámenes y
  los grupos usan exactamente la misma voz y los mismos ajustes. Se priorizan
  voces neuronales/online masculinas en español; el texto se divide en
  fragmentos con pausas naturales.
- **Sin sustitución silenciosa**: si hay una voz oficial clonada configurada y
  el proveedor falla, la interfaz muestra el error y conserva la identidad; no
  cambia a la voz del dispositivo. La voz del navegador solo se usa cuando
  `GET /tts/status` indica que no hay proveedor de clonación.
- **Solo tu voz oficial (por defecto)**: si aún no hay clon, Hermes no pone otra
  voz: las respuestas se leen en pantalla y se puede escuchar la muestra. En
  Personalizar → Voz existe una casilla para permitir expresamente la voz del
  dispositivo mientras se activa la clonación.
- **Tono alegre**: la síntesis usa un estilo expresivo (`style: 0.5`,
  `stability: 0.35`) y los prompts piden un tono cálido, cercano y optimista,
  sin exagerar ni sonar infantil.
- **Sin silencios entre frases**: mientras suena un fragmento, el navegador ya
  está sintetizando el siguiente. Si se detiene o repite la respuesta, el audio
  pendiente se descarta para no dejar blobs huérfanos en memoria.
- **Honestidad sobre la muestra**: `GET /tts/status` devuelve `exactVoice: false`
  mientras no haya un clon real de la muestra vigente. La interfaz explica
  entonces que la voz oficial sigue pendiente y permite escuchar la muestra
  original; nunca afirma que el MP3 ya está siendo usado.
- **Reconocimiento**: `SpeechRecognition`/`webkitSpeechRecognition`. La
  transcripción se muestra para revisión antes de enviarla. Si el audio no se
  entiende, el intento no se registra y se pide repetir.
- Navegadores sin estas APIs muestran un aviso y permiten escribir la respuesta.

### Activar la voz exacta del usuario

El servidor ya está preparado, pero la clonación necesita una cuenta externa:

1. Crear una cuenta en ElevenLabs. El plan más barato que incluye *Instant Voice
   Cloning* suele ser **Starter** (aproximadamente **US$ 6 al mes**); el plan
   gratuito puede no incluirlo. La muestra de 15,6 s supera el mínimo de 10 s,
   aunque 1–2 minutos dan un clon más estable.
2. Generar una API key y guardarla solo en el servidor de producción:
   `ELEVENLABS_API_KEY=…` y `HERMES_TTS_PROVIDER=elevenlabs`.
3. Reiniciar el servicio. La primera reproducción envía
   `hermes-voice-sample.mp3` a ElevenLabs, crea la voz y guarda su `voice_id`
   junto a la huella del audio.
4. Comprobar `GET /api/hermes/tts/status`: debe devolver `exactVoice: true`.
   La interfaz dejará de mostrar el aviso de voz del dispositivo.

Sin los pasos 1–2 no es posible reproducir la voz exacta en el servidor: el
contenedor de producción (0.1 vCPU, 256 MiB) no puede ejecutar modelos locales
de clonación. La aplicación nunca finge que la muestra está activa.

## Variables relevantes

- `HERMES_TTS_PROVIDER` — `elevenlabs`, `openai` o vacío (detección automática).
- `ELEVENLABS_API_KEY` — clave de ElevenLabs; nunca se envía al frontend.
- `HERMES_VOICE_ID` — voz ya creada en ElevenLabs (opcional).
- `HERMES_TTS_MODEL` — por defecto `eleven_multilingual_v2`.
- `OPENAI_TTS_API_KEY`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` — alternativa OpenAI.
- Sin estas variables, Hermes funciona con la voz del navegador. El proveedor
  de IA conversacional sigue usando `AI_PROVIDER`, `AI_MODEL`, etc. El límite de
  subida existente es de 10 MB por archivo.
