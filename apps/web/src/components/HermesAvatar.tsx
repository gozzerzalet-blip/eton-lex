import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/utils';
import type { HermesAccessory } from '../lib/hermes';

export type HermesState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'correct'
  | 'partial'
  | 'incorrect'
  | 'unclear'
  | 'error'
  | 'finished';

type Props = {
  state?: HermesState;
  accessory?: HermesAccessory;
  size?: number;
  className?: string;
  /** Muestra la aureola de estado. */
  showAura?: boolean;
};

const STATE_RING: Record<HermesState, string> = {
  idle: 'rgba(10,10,10,0.05)',
  listening: 'rgba(56,132,255,0.18)',
  thinking: 'rgba(120,120,128,0.16)',
  speaking: 'rgba(10,10,10,0.09)',
  correct: 'rgba(16,150,92,0.18)',
  partial: 'rgba(214,150,20,0.18)',
  incorrect: 'rgba(200,60,70,0.16)',
  unclear: 'rgba(56,132,255,0.14)',
  error: 'rgba(200,60,70,0.14)',
  finished: 'rgba(10,10,10,0.09)',
};

/**
 * Personaje de Hermes.
 *
 * Usa exactamente el icono que envió el usuario (`/hermes-character-512.png`,
 * generado desde su dibujo original). No se redibuja ni se sustituye por otro
 * personaje: las animaciones se aplican sobre la imagen y los accesorios se
 * superponen encima.
 */
export function HermesAvatar({
  state = 'idle',
  accessory = 'none',
  size = 160,
  className,
  showAura = true,
}: Props) {
  const reduce = useReducedMotion();
  const speaking = state === 'speaking';
  const thinking = state === 'thinking';
  const listening = state === 'listening';

  const motionProps = reduce
    ? {}
    : speaking
      ? {
          animate: { y: [0, -3, 0], scale: [1, 1.015, 1] },
          transition: { duration: 1, repeat: Infinity, ease: 'easeInOut' as const },
        }
      : thinking
        ? {
            animate: { scale: [1, 1.03, 1] },
            transition: { duration: 2.4, repeat: Infinity, ease: 'easeInOut' as const },
          }
        : listening
          ? {
              animate: { y: [0, -2, 0] },
              transition: { duration: 1.8, repeat: Infinity, ease: 'easeInOut' as const },
            }
          : state === 'idle'
            ? {
                animate: { y: [0, -5, 0] },
                transition: { duration: 4.8, repeat: Infinity, ease: 'easeInOut' as const },
              }
            : {
                animate: { scale: [1, 1.05, 1] },
                transition: { duration: 0.45, ease: 'easeOut' as const },
              };

  return (
    <div
      className={cn('relative inline-flex items-center justify-center', className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Hermes, tu tutor, ${state}`}
    >
      {showAura && (
        <motion.span
          aria-hidden
          className="absolute inset-0 rounded-full"
          style={{ background: STATE_RING[state] }}
          animate={
            reduce
              ? undefined
              : {
                  scale: listening ? [0.92, 1.06, 0.92] : [1, 1.02, 1],
                  opacity: [0.7, 1, 0.7],
                }
          }
          transition={{ duration: listening ? 2 : 4.5, repeat: Infinity, ease: 'easeInOut' }}
        />
      )}

      {listening && !reduce && (
        <motion.span
          aria-hidden
          className="absolute inset-[8%] rounded-full border-2 border-[rgba(56,132,255,0.55)]"
          animate={{ scale: [0.94, 1.05], opacity: [0.55, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
        />
      )}

      <motion.img
        src="/hermes-character-512.png?v=1"
        alt=""
        width={size}
        height={size}
        draggable={false}
        className="relative h-full w-full select-none object-contain drop-shadow-[0_20px_30px_rgba(10,10,10,0.16)]"
        {...motionProps}
      />

      {accessory === 'cap' && (
        <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute inset-0 h-full w-full">
          <g transform="rotate(-7 100 40)">
            <path d="M61 40 C63 17 137 17 139 40 L139 45 L61 45 Z" fill="#0a0a0b" />
            <path d="M136 39 C154 39 164 45 168 53 L141 48 Z" fill="#0a0a0b" />
            <circle cx="100" cy="20" r="3.4" fill="#f4f4f6" />
          </g>
        </svg>
      )}

      {accessory === 'headphones' && (
        <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute inset-0 h-full w-full">
          <path
            d="M34 88 C34 40 166 40 166 88"
            fill="none"
            stroke="#0a0a0b"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <rect x="23" y="80" width="16" height="34" rx="8" fill="#0a0a0b" />
          <rect x="161" y="80" width="16" height="34" rx="8" fill="#0a0a0b" />
        </svg>
      )}

      {accessory === 'star' && (
        <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute inset-0 h-full w-full">
          <path
            d="M154 12 L160 26 L175 28 L164 39 L167 54 L154 47 L141 54 L144 39 L133 28 L148 26 Z"
            fill="#0a0a0b"
          />
        </svg>
      )}

      {thinking && !reduce && (
        <span className="absolute bottom-[2%] left-1/2 flex -translate-x-1/2 items-center gap-1.5">
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="block h-1.5 w-1.5 rounded-full bg-fg/55"
              animate={{ y: [0, -4, 0], opacity: [0.35, 1, 0.35] }}
              transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.16 }}
            />
          ))}
        </span>
      )}
    </div>
  );
}

export default HermesAvatar;
