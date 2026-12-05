# App instalable de Hermes (Android)

La app de Android es un contenedor nativo mínimo que abre Hermes a pantalla
completa. No duplica la lógica: la cuenta, los documentos, la tutoría y la voz
siguen viviendo en la web oficial.

## Descargar el APK

1. Abre la release pública:
   `https://github.com/gozzerzalet-blip/eton-lex/releases/tag/apk-latest`
2. Descarga `app-debug.apk`.
3. En Android, permite instalar apps de esta fuente cuando el sistema lo pida.
4. Abre **Hermes** y entra con tu cuenta.

GitHub Actions compila el APK en cada cambio de `android/` con el flujo
`.github/workflows/apk.yml`. El archivo también queda como artefacto
`hermes-apk` en la pestaña **Actions**.

## Qué incluye

- Pantalla completa, sin barra de navegador.
- Sesión persistente (cookies y almacenamiento del sitio).
- Micrófono para las respuestas orales, con permiso de Android.
- Selector de archivos para subir documentos.
- Los enlaces externos se abren en el navegador del teléfono.
- Botón Atrás del teléfono: vuelve dentro de la app.

## Limitaciones honestas

- Es un APK de **depuración**: sirve para instalar y probar, no para publicar en
  Google Play. Para la tienda hace falta una cuenta de desarrollador
  (US$ 25 único), un keystore de publicación y la ficha de la app.
- La URL de la app apunta a la producción actual de Suga. Si cambia el dominio,
  hay que recompilar cambiando `START_URL` en
  `android/app/src/main/java/com/etonlex/hermes/MainActivity.java`.
- La voz clonada se genera en el servidor: XTTS la crea desde la muestra oficial
  sin clave (clon aproximado) y ElevenLabs la reproduce con exactitud si se
  configura. El APK no puede clonar audio por sí mismo.

## PWA (sin instalar APK)

En Android/Chrome: menú ⋮ → **Instalar aplicación**.
En iPhone/Safari: **Compartir** → **Añadir a pantalla de inicio**.
La PWA usa el mismo servidor y la misma voz que la web.
