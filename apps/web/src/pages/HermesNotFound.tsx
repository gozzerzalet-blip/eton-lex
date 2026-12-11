import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';

/**
 * Página 404 propia de Hermes. Sin esto, una ruta desconocida dentro de
 * /hermes caía en el 404 de ETON LEX y rompía la sensación de app separada.
 */
export default function HermesNotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-3xl border border-line/70 bg-paper text-fg/50 shadow-soft">
        <Compass size={28} strokeWidth={1.6} />
      </span>
      <h1 className="mt-5 font-display text-2xl text-fg">Esta página no existe en Hermes</h1>
      <p className="mt-2 text-[13px] leading-relaxed text-fg/45">
        La dirección que abriste no corresponde a ninguna sección de Hermes. Tus documentos, cursos y progreso
        siguen intactos.
      </p>
      <Link to="/hermes" className="btn btn-primary mt-6">
        <ArrowLeft size={15} /> Volver al inicio de Hermes
      </Link>
    </div>
  );
}
