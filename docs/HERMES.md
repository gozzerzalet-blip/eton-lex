# Hermes — tutor académico con voz

Hermes vive dentro de ETON LEX y trabaja **solo con los documentos que sube el
estudiante**. No usa conocimiento externo, no inventa páginas y no rellena
preguntas cuando el archivo no tiene texto legible.

## Rutas de la aplicación

| Ruta | Contenido |
| --- | --- |
| `/hermes` | Inicio, modos de estudio, resumen real de actividad |
| `/hermes/documentos` | Subir, previsualizar, reemplazar y eliminar PDF/DOCX/TXT |
| `/hermes/hablar` | Chat fundamentado, con voz y dictado |
| `/hermes/cuestionarios` | Exámenes escritos y orales, uno a uno o todos al final |
| `/hermes/progreso` | Puntajes, precisión por sección y temas por reforzar |
| `/hermes/personalizar` | Gafas, grosor, color, accesorios desbloqueables y voz |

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
- `GET /chat/history`, `GET /progress`.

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

## Voz

- Síntesis: `SpeechSynthesis` del navegador, priorizando voz masculina en
  español. Se divide el texto en fragmentos para pausas naturales y se cancela
  cualquier reproducción anterior antes de empezar otra.
- Reconocimiento: `SpeechRecognition`/`webkitSpeechRecognition`. La
  transcripción se muestra para revisión antes de enviarla. Si el audio no se
  entiende, el intento no se registra y se pide repetir.
- Navegadores sin estas APIs muestran un aviso y permiten escribir la respuesta.

## Variables relevantes

No hay claves nuevas. Se reutiliza el proveedor de IA configurado en el
servidor (`AI_PROVIDER`, `AI_MODEL`, etc.). El límite de subida existente es de
10 MB por archivo.
