# Hermes — tutor académico con voz

Hermes es una **aplicación independiente** dentro del mismo dominio: sus rutas
viven bajo `/hermes`, con su propio armazón, menú, título de pestaña, icono y
manifiesto. No comparte el encabezado ni el pie de ETON LEX. Trabaja **solo con
los documentos que sube el estudiante**: no usa conocimiento externo, no inventa
páginas y no rellena preguntas cuando el archivo no tiene texto legible.

## Enlaces públicos

| Aplicación | Enlace |
| --- | --- |
| **Hermes** (independiente) | https://a7yp4cd07ujg-production-zay69hs2.us-central1.suga.run/hermes |
| ETON LEX | https://a7yp4cd07ujg-production-zay69hs2.us-central1.suga.run/ |

Hermes tiene su propio HTML inicial, canonical, iconos, manifest
(`/hermes.webmanifest`, con ámbito `/hermes`), página 404 y datos estructurados.
Comparte dominio, backend de cuentas y base de datos con ETON LEX por la
arquitectura actual; no comparte su armazón, su navegación ni su identidad
visual. Si el service worker no puede cargar una ruta de Hermes, usa solo la
copia de `/hermes` o una pantalla sin conexión propia: nunca muestra la portada
de ETON LEX. Un dominio o servicio de hosting totalmente separado requeriría
otro plan/host y separar usuarios y datos.

## Cobertura, velocidad y actualizaciones

- **Cobertura del documento**: los exámenes reparten las fuentes por todo el
  archivo (hasta 12 apartados, incluido el final) y exigen requisitos,
  diferencias, relación causa-efecto, aplicación y consecuencias. La tutoría pide
  hasta 12 preguntas por apartado, ordenadas de lo concreto a lo avanzado
  (función del concepto en el problema, elementos, diferencias, aplicación y
  razonamiento crítico), con al menos la mitad de razonamiento (por qué,
  consecuencias, diferencias, relación o aplicación). Hermes pregunta solo por la
  información expositiva: descarta las preguntas, cuestionarios, actividades y
  ejercicios que el propio archivo traiga escritos, y no los copia ni los usa
  como fuente. No pregunta «¿qué es…?» ni «¿cómo le explicarías qué es…?» sobre un
  término que el apartado ya nombra: evalúa lo que el texto afirma sobre él. Los
  conceptos se muestran limpios: sin viñetas pegadas, sin numeración rota ni
  palabras unidas. En la etapa «Comprobar» hay un botón **Mejorar preguntas** que
  renueva solo ese apartado en una llamada breve, sin reconstruir la lección.
- **Método de banco de análisis por subtema**: el modelo recibe la lista de
  subtemas del documento en orden y el método con el que debe preguntar. Cada
  subtema recibe al menos una pregunta antes de repetir otro, y dentro de cada
  uno se alternan los ejes propios del curso: caso concreto del material, qué
  figura o conducta típica se configura, elementos de la tipicidad objetiva y
  subjetiva, bien jurídico, sujeto activo y pasivo, dolo o culpa, diferencias con
  la figura más próxima, límites (consentimiento, error, ausencia de un elemento)
  y consecuencias (consumación, tentativa, agravantes). El reparto de tipos por
  lote es de dos preguntas de caso o razonamiento, una de diferencias o
  elementos, una de opción múltiple y una de verdadero/falso o completar, sobre
  cada cinco; si un tipo no está permitido, se sustituye por el más cercano. La
  respuesta esperada debe explicar el fundamento, no solo nombrar la figura. Los
  hechos de los casos salen del material: pueden cambiarse nombres o detalles
  accesorios, pero nunca añadirse artículos, penas, sujetos ni supuestos que el
  texto no mencione. El método vive en
  `apps/api/src/modules/hermes/question-style.ts`.
- **Ejemplo literal del banco modelo**: además del método, el mensaje al modelo
  incluye un extracto textual del banco de análisis que sirve de molde —subtemas
  numerados, preguntas de elementos («verbos rectores», «bien jurídico»),
  preguntas de diferencias, casos con hechos y la regla de no quedarse en el
  número del artículo—. El extracto se marca como molde de redacción para que no
  se copien sus temas ni sus artículos. Así el estilo no depende de una
  paráfrasis del método: la IA ve el mismo tipo de pregunta que se espera.
- **Escritura natural y control de calidad**: cada pregunta se redacta como la
  haría un profesor en clase, con una sola idea y comprensible a la primera. Se
  escribe en español normal —mayúscula solo al inicio y en nombres propios,
  minúsculas en los nombres comunes, tildes correctas— y nunca se copian
  encabezados del PDF, rótulos en caja alta («BIEN JURIDICO PROTEGIDO») ni
  viñetas dentro del enunciado. Antes de mostrarse, todo enunciado pasa por un
  control automático que repara mayúsculas mezcladas y rótulos pegados, y
  descarta lo que siga sin entenderse, repita fórmulas artificiales («El texto
  sostiene que…», «¿Qué consecuencia se sigue de esa afirmación?») o pregunte por
  la evaluación en lugar del contenido. El mismo control se aplica al examen
  oral, al examen escrito y a la tutoría.
- **Texto legible siempre**: si el PDF llega con palabras pegadas
  («Silavíctimatiene…») o con huecos de completar (`________`), Hermes
  reconstruye los espacios con el vocabulario del propio documento y elimina
  los huecos antes de explicar o preguntar. La reparación también se aplica a
  los documentos ya subidos, sin volver a cargarlos.
- **Práctica y preguntas sin espera**: «Aplicación práctica» y «Comprobar»
  piden primero las preguntas a la IA (modelo gratuito `openai` de Pollinations,
  con 10 s de espera) y las guardan por apartado. Si el proveedor está lento o no
  responde, las preguntas se construyen al instante con afirmaciones, requisitos,
  causas, consecuencias, diferencias y aplicación del propio documento; nunca
  aparece una pantalla vacía ni una pregunta sobre el cuestionario.
- **IA gratuita sin límites prácticos**: cada respuesta del modelo se guarda en
  la tabla `hermes_question_cache`, indexada por un hash del contenido (nunca por
  datos personales). Un apartado se genera una sola vez y luego se sirve desde
  SQLite en milisegundos, para el mismo estudiante, para otros estudiantes con el
  mismo material e incluso después de reiniciar el contenedor. Al abrir la
  tutoría se precalienta en segundo plano el apartado siguiente; si el plan
  gratuito pide esperar 45 s, ese trabajo de fondo espera su turno y reintenta en
  vez de degradar a las preguntas locales. Para pasar de «sin límites prácticos» a
  «sin ninguna espera» basta añadir una clave gratuita de Groq en el panel de
  Suga: `AI_PROVIDER=openai`, `AI_BASE_URL=https://api.groq.com/openai/v1`,
  `AI_MODEL=llama-3.3-70b-versatile` y `AI_API_KEY=…` (se crea en
  <https://console.groq.com/keys>). La clave vive solo en el servidor; el
  repositorio no la contiene. Google Gemini también funciona con
  `AI_PROVIDER=google` y su clave gratuita.
- **ChatGPT oficial**: con `OPENAI_API_KEY` (sin configurar `AI_*`) Hermes usa
  la API oficial de OpenAI (`https://api.openai.com/v1`) y el modelo
  `gpt-4o-mini`; `OPENAI_MODEL` y `OPENAI_BASE_URL` permiten cambiarlos. Si
  defines `AI_PROVIDER=openai` y `AI_API_KEY`, esos valores tienen prioridad.
- **Banco de preguntas del documento**: la IA redacta una vez cada subtema y el
  resultado se guarda en `hermes_question_bank` con respuesta esperada,
  explicación, dificultad y la cita del fragmento que lo respalda. Los
  cuestionarios y la tutoría lo reutilizan, prefieren las preguntas menos usadas
  y descartan las que repiten una idea ya trabajada. Así dos intentos seguidos
  no muestran las mismas preguntas y el mismo documento no se vuelve a generar
  tras un reinicio. Si el banco aún no tiene material suficiente, se completa con
  la IA y lo nuevo también queda guardado. Las preguntas de plantilla nunca
  entran al banco: si la IA no responde, el cuestionario lo informa en lugar de
  mezclar preguntas locales con las del modelo. El banco guarda una versión
  (`BANK_VERSION = 3`): al cambiar el método de redacción, los bancos anteriores
  se regeneran en lugar de seguir sirviendo preguntas del criterio viejo.
- **Sin límites de salida truncados**: las preguntas usan un presupuesto de
  tokens proporcional a la cantidad pedida (`600 + 260 × preguntas`), separado
  del límite del chat normal. Si el modelo devuelve menos preguntas de las
  pedidas, se muestran solo las verificables; no se rellena con plantillas.
- **Diagnóstico del proveedor**: `GET /api/system/capabilities` incluye
  `ai.lastSuccessAt`, `ai.lastSuccessProvider` y `ai.lastError` (proveedor,
  estado HTTP, código y mensaje con claves ocultas). Permite comprobar desde
  fuera si OpenAI rechazó la clave o si se está usando el respaldo.
- **Respuesta más rápida**: al abrir la tutoría se prepara el material del
  apartado actual en segundo plano. «Más simple» y «otro ejemplo» se guardan en
  caché para que el segundo toque sea instantáneo. El chat muestra la burbuja de
  Hermes antes de recibir la primera palabra y ofrece acciones rápidas (ideas
  principales, diferencias, preguntas, ejemplo, resumen y lo que falta).
- **Recordatorio diario sin gastar IA**: cada estudiante con material en Hermes
  recibe un aviso al día con el nombre de su documento y los subtemas
  pendientes. La hora se elige en la pantalla principal (por defecto 20:00 en
  `America/Lima`) y se guarda por persona. El aviso siempre queda en la campana
  de la app; si se activa Web Push en un dispositivo, también llega con Hermes
  cerrado. El servidor revisa cada 5 minutos y `last_sent_on` impide duplicados
  si Suga reinicia el contenedor. No se pide permiso de notificaciones de forma
  automática: el navegador exige un toque explícito.
- **Cambios sin romper la app**: el Service Worker usa caché versionada y
  navegación por ruta; el cliente busca actualizaciones cada minuto, al volver a
  la pestaña y al recuperar la conexión. Durante el reinicio breve de Suga, las
  lecturas `GET` se reintentan solas; las escrituras no se duplican.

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
- `GET /chat/coverage?documentId=…` — cuántas ideas del documento ya se
  preguntaron y cuál sigue. El chat en modo documento no responde consultas
  ajenas al tema y, después de cada respuesta, plantea la siguiente idea que
  falta para recorrer todo el material.
- `GET /tts/status` — estado real de la voz: `exactVoice` solo es verdadero con
  ElevenLabs; `cloned` indica que la muestra oficial se usa (XTTS o ElevenLabs)
  y `approximate` marca el clon gratuito. Incluye `referenceHash` y
  `referenceBytes` para comprobar que la identidad vocal corresponde al audio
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

### Clase en vivo

La tutoría puede seguirse sin tocar botones entre pregunta y respuesta:

- **Comenzar clase**: vuelve a la explicación sencilla del apartado actual y
  recorre desde ahí entender → jurídico → comprobar → memorizar.
- **Continuar clase**: retoma exactamente la etapa guardada, sin repetir lo que
  ya se explicó, y habla desde ese punto.
- **Detener**: único control necesario durante la clase; corta la voz y cierra
  el micrófono sin error.

Después de cada explicación, Hermes abre el micrófono solo, envía la respuesta
escrita por voz, la corrige y decide si repite, explica de otra forma o avanza.
Las órdenes habladas («más sencillo», «otro ejemplo», «repite», «siguiente»,
«detente») se interpretan solo en frases cortas para no confundirlas con una
respuesta. La voz es siempre la misma que la de las preguntas de examen: sale
del mismo `useHermesVoice` y de los mismos ajustes del perfil.

## Garantías académicas

1. La extracción reutiliza `extractDocument`/`chunkDocument`, que conservan
   página y sección cuando el formato lo permite.
2. Los prompts entregan al modelo únicamente fragmentos del documento. En el
   chat, una consulta que no comparte ninguna palabra con el material ni pide
   una acción de estudio se reconduce al tema sin llamar al modelo.
3. Toda pregunta del modelo se valida contra el fragmento citado; si no cita
   texto real, se descarta. La explicación se sustituye por la cita literal si
   no se apoya en el texto.
4. Si el proveedor de IA falla, se generan preguntas extractivas con frases
   literales del documento. Nunca se rellena con contenido inventado.
5. Los PDF escaneados sin texto se informan como tales: no hay OCR en el
   servidor y no se inventa su contenido.
6. La cobertura del chat se calcula solo con datos ya guardados (conceptos del
   análisis y apartados reales), así que preguntar no consume cuota extra del
   proveedor.

## Personaje

El avatar es **el icono original del usuario** (`icon-1024.png`), servido como
`/hermes-character-512.png`. No se redibuja ni se sustituye por otro personaje.
Las animaciones (flotar, pensar, hablar, escuchar) se aplican sobre la imagen y
los accesorios desbloqueables se superponen encima. Como el icono ya trae sus
gafas redondas, la interfaz no ofrece cambiar forma, grosor ni color de gafas;
los campos siguen en la base de datos para no perder datos.

## Voz

- **Tres motores reales** (backend): XTTS v2, ElevenLabs u OpenAI. El navegador
  recibe audio MP3 ya sintetizado y nunca ve credenciales. Sin claves, XTTS es
  el motor por defecto y clona la muestra oficial en un espacio público de
  Hugging Face, sin cuenta ni pago. **Conserva el timbre, pero no es una copia
  idéntica**; la reproducción exacta es la de ElevenLabs.
- **Dos versiones de la misma muestra**: `hermes-voice-sample.mp3` es el audio
  oficial que escucha el estudiante; `hermes-voice-sample.wav` es la referencia
  PCM (mono, 24 kHz) que recibe XTTS, recortada sin los 3 s de silencio inicial
  y normalizada a −16 LUFS. Ambas se versionan juntas. Si falta el WAV, Hermes no
  sintetiza: no improvisa otra voz.
- **Identidad vocal ligada a la muestra**: al arrancar se calcula la huella
  SHA-256 del MP3 oficial y se guarda junto al `voice_id` de ElevenLabs. Si el
  archivo cambia (nueva grabación), el clon anterior se descarta y se vuelve a
  crear desde el audio vigente. El modelo de IA no interviene en esta decisión:
  la voz es independiente del proveedor conversacional.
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
- **Sin sustitución silenciosa**: si hay un motor de clonación configurado y
  falla, la interfaz muestra el error y conserva la identidad; no cambia a la
  voz del dispositivo. La voz del navegador solo se usa cuando
  `GET /tts/status` indica que no hay ningún proveedor.
- **Solo tu voz oficial (por defecto)**: si aún no hay clon, Hermes no pone otra
  voz: las respuestas se leen en pantalla y se puede escuchar la muestra. En
  Personalizar → Voz existe una casilla para permitir expresamente la voz del
  dispositivo mientras se activa la clonación.
- **Tono alegre**: XTTS usa `temperature: 0.75` y `speed: 0.95` (algo más
  pausado); ElevenLabs usa un estilo expresivo (`style: 0.5`,
  `stability: 0.35`). Los prompts piden un tono cálido, cercano y optimista, sin
  exagerar ni sonar infantil, y frases cortas (40–65 palabras) para que la
  explicación se escuche con calma.
- **Prosodia natural, sin voz entrecortada**: XTTS **no** recorta los silencios
  (`REMOVE_SILENCE = false`). El recorte del espacio gratuito reduce cualquier
  pausa de 300 ms a 100 ms, corta respiraciones y hace que el clon suene a
  trompicones. La caché incluye `VOICE_RECIPE`, así que al cambiar esta receta
  no se reutiliza audio viejo.
- **Texto limpio para la voz**: antes de sintetizar se quitan emojis, símbolos,
  marcas markdown, citas tipo `[F1]`, numeración de listas, risas (`jaja`) y
  puntuación repetida. Solo quedan letras, números y `. , ; : ! ? ¿ ¡`, para que
  la voz no se trabe leyendo caracteres sin significado.
- **Sin numerar apartados ni hablar del profesor**: la tutoría ya no antepone
  «Apartado 2» (el estudiante lo oía como «punto dos»). El servidor limpia
  también las explicaciones antiguas: «el profesor señala» → «el texto señala»,
  «la universidad» → «la institución», «el curso» → «el documento», y elimina
  «como vimos en el punto dos» y la numeración `2.1`. El contenido real se
  conserva.
- **Sin silencios ni cortes**: Hermes prepara **todo** el audio del turno antes
  de empezar a sonar y solo entonces lo reproduce de corrido. Nunca se corta una
  explicación a la mitad: el límite de seguridad se renueva mientras la voz está
  preparando o hablando, y únicamente actúa si el servicio se cuelga de verdad.
- **Caché en disco y prefetch**: cada fragmento sintetizado se guarda en
  `config.paths.data/tts-cache` (400 archivos como máximo). Una frase ya
  generada suena al instante aunque el servidor se reinicie, y dos peticiones
  simultáneas de la misma frase comparten una sola síntesis. La pantalla de
  tutoría adelanta la explicación y su audio al abrirse, y el servidor
  presintetiza las frases de apertura al arrancar (`warmVoice`). El endpoint
  `POST /tts/prefetch` encola frases futuras sin bloquear la respuesta.
- **Honestidad sobre la muestra**: `GET /tts/status` devuelve `exactVoice: true`
  solo con ElevenLabs. Con XTTS devuelve `cloned: true` y
  `approximate: true`: usa la muestra oficial, pero no afirma que sea idéntica.
  La interfaz explica la diferencia y permite escuchar el MP3 original.
- **Reconocimiento**: `SpeechRecognition`/`webkitSpeechRecognition`. La
  transcripción se muestra para revisión antes de enviarla. Si el audio no se
  entiende, el intento no se registra y se pide repetir.
- Navegadores sin estas APIs muestran un aviso y permiten escribir la respuesta.

### Cómo se usa la muestra oficial

1. **XTTS (por defecto, gratis)**: en la primera síntesis se sube
   `hermes-voice-sample.wav` al espacio público `HERMES_XTTS_SPACE` y se llama
   al mismo evento que su botón *Generate Audio*. El servicio devuelve un MP3
   clonado por frase. La referencia se reutiliza; si el espacio se reinicia, se
   vuelve a subir automáticamente. El espacio con GPU (ZeroGPU) responde en
   segundos, pero su cuota anónima es limitada; cuando se agota, Hermes usa
   `HERMES_XTTS_FALLBACK_SPACE`, un espacio de CPU sin cuota que tarda más (unos
   18 s por frase corta). Un `HERMES_HF_TOKEN` gratuito sube la cuota de GPU.
   Es una dependencia externa gratuita: puede tener cola o dejar de estar
   disponible. En ese caso Hermes informa y no cambia de voz. Al usar XTTS, la
   muestra WAV se envía a ese espacio público de Hugging Face; si prefieres no
   compartirla con terceros, usa `HERMES_TTS_PROVIDER=elevenlabs` (tu cuenta) o
   `none` (solo lectura en pantalla).
   **Límite real del motor gratuito**: medido con `src/scripts/tts-latency-probe.ts`,
   XTTS tarda ~9 s fijos más ~0,13 s por carácter y atiende las peticiones en
   serie; 300 caracteres rondan los 45–50 s la primera vez. Por eso el audio se
   prepara por adelantado y se cachea: la velocidad de generación no se puede
   mejorar sin un servicio de pago, pero la espera solo se paga una vez por frase.
   La reproducción exacta e instantánea de frases largas es de pago (ElevenLabs).
2. **ElevenLabs (voz exacta, de pago)**: con `ELEVENLABS_API_KEY` y
   `HERMES_TTS_PROVIDER=elevenlabs`, la primera reproducción envía el MP3 a
   ElevenLabs, crea la voz y guarda su `voice_id` en `schema_meta` junto a la
   huella del audio.
3. **OpenAI (sin clonación)**: `HERMES_TTS_PROVIDER=openai` usa una voz natural
   genérica. No se anuncia como la voz del estudiante.

### Activar la voz exacta del usuario

XTTS ya funciona sin configurar nada, pero es una aproximación. Para la copia
exacta:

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

Sin los pasos 1–2 no es posible reproducir la voz exacta en el servidor: el
contenedor de producción (0.1 vCPU, 256 MiB) no puede ejecutar modelos locales
de clonación. La aplicación nunca finge que la muestra está activa.

## Variables relevantes

- `AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL`, `AI_API_KEY` — proveedor que redacta
  las preguntas. Sin clave, Pollinations (`pollinations` + `openai`) funciona con
  el límite gratuito de una respuesta cada 45 s; la caché y el precalentado lo
  amortiguan. Con una clave gratuita de Groq o Gemini la generación es inmediata
  y sin esa espera. La clave se configura en el hosting, nunca en el repositorio.
- `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` — atajo para la API oficial
  de OpenAI: basta la clave para activar `openai` con `gpt-4o-mini`. Los valores
  `AI_*`, si existen, tienen prioridad.
- `HERMES_TTS_PROVIDER` — `xtts` (por defecto), `elevenlabs`, `openai` o `none`.
- `HERMES_XTTS_SPACE` — espacio de Hugging Face usado por el clon gratuito.
- `HERMES_XTTS_FALLBACK_SPACE` — respaldo de CPU cuando se agota la cuota de GPU.
- `HERMES_HF_TOKEN` — token gratuito de Hugging Face (opcional) para más cuota.
- `ELEVENLABS_API_KEY` — clave de ElevenLabs; nunca se envía al frontend.
- `HERMES_VOICE_ID` — voz ya creada en ElevenLabs (opcional).
- `HERMES_TTS_MODEL` — por defecto `eleven_multilingual_v2`.
- `OPENAI_TTS_API_KEY`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` — alternativa OpenAI.
- Sin claves, Hermes usa XTTS con la muestra oficial; `HERMES_TTS_PROVIDER=none`
  apaga la voz neuronal y deja solo lectura en pantalla (o voz del dispositivo
  con permiso expreso). El proveedor de IA conversacional sigue usando
  `AI_PROVIDER`, `AI_MODEL`, etc. El límite de subida es de 10 MB por archivo.
