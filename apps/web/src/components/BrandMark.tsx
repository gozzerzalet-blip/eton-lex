/**
 * Marca de ETON LEX / Hermes: el fantasma con gafas redondas.
 *
 * Usa la ilustración original en `public/icon-192.png`, exactamente la misma
 * que el favicon y los iconos de la PWA, para que la marca se vea igual en el
 * encabezado, en el arranque y en la pestaña del navegador.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <img
      src="/icon-192.png"
      alt=""
      aria-hidden="true"
      draggable={false}
      className={className}
    />
  );
}
