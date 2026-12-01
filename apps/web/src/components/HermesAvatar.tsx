import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/utils';
import type { HermesAccessory, HermesGlassesShape, HermesGlassesThickness } from '../lib/hermes';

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
  shape?: HermesGlassesShape;
  color?: string;
  thickness?: HermesGlassesThickness;
  accessory?: HermesAccessory;
  size?: number;
  className?: string;
  /** Muestra la aureola de estado. */
  showAura?: boolean;
};

const LENS: Record<HermesGlassesShape, { w: number; h: number; rx: number }> = {
  round: { w: 44, h: 44, rx: 22 },
  oval: { w: 40, h: 29, rx: 20 },
  square: { w: 42, h: 39, rx: 7 },
  rectangle: { w: 48, h: 31, rx: 5 },
};

const STROKE: Record<HermesGlassesThickness, number> = {
  thin: 2.6,
  medium: 3.7,
  thick: 5.2,
};

const STATE_RING: Record<HermesState, string> = {
  idle: 'rgba(10,10,10,0.06)',
  listening: 'rgba(56,132,255,0.18)',
  thinking: 'rgba(120,120,128,0.16)',
  speaking: 'rgba(10,10,10,0.10)',
  correct: 'rgba(16,150,92,0.18)',
  partial: 'rgba(214,150,20,0.18)',
  incorrect: 'rgba(200,60,70,0.16)',
  unclear: 'rgba(56,132,255,0.14)',
  error: 'rgba(200,60,70,0.14)',
  finished: 'rgba(10,10,10,0.10)',
};

export function HermesAvatar({
  state = 'idle',
  shape = 'round',
  color = '#0a0a0a',
  thickness = 'medium',
  accessory = 'none',
  size = 160,
  className,
  showAura = true,
}: Props) {
  const reduce = useReducedMotion();
  const lens = LENS[shape];
  const stroke = STROKE[thickness];
  const leftX = 70;
  const rightX = 130;
  const eyeY = 96;
  const lensTop = eyeY - lens.h / 2;
  const lensBottom = eyeY + lens.h / 2;
  const bridgeY = eyeY - 2;
  const leftOuter = leftX - lens.w / 2;
  const rightOuter = rightX + lens.w / 2;
  const speaking = state === 'speaking';
  const blinking = state === 'idle' || state === 'listening' || state === 'speaking';

  const eyeRy = shape === 'rectangle' || shape === 'oval' ? Math.min(7.5, lens.h / 2 - 5) : 10;

  const mouth =
    state === 'speaking'
      ? { ry: 7 }
      : state === 'correct' || state === 'finished'
        ? { ry: 5.5 }
        : state === 'incorrect' || state === 'error'
          ? { ry: 2.2 }
          : { ry: 3.4 };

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
          animate={reduce ? undefined : { scale: state === 'listening' ? [0.92, 1.06, 0.92] : [1, 1.02, 1], opacity: [0.7, 1, 0.7] }}
          transition={{ duration: state === 'listening' ? 2 : 4.5, repeat: Infinity, ease: 'easeInOut' }}
        />
      )}

      <motion.svg
        viewBox="0 0 200 200"
        width={size}
        height={size}
        className="relative drop-shadow-[0_20px_30px_rgba(10,10,10,0.14)]"
        animate={reduce ? undefined : state === 'listening' ? { y: [0, -3, 0] } : { y: [0, -2, 0] }}
        transition={{ duration: state === 'listening' ? 1.8 : 4, repeat: Infinity, ease: 'easeInOut' }}
      >
        <defs>
          <linearGradient id="hermes-body" x1="0" y1="0" x2="0.4" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="62%" stopColor="#fbfbfc" />
            <stop offset="100%" stopColor="#ececef" />
          </linearGradient>
          <radialGradient id="hermes-glow" cx="50%" cy="38%" r="62%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <filter id="hermes-soft" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <ellipse cx="100" cy="88" rx="82" ry="80" fill="url(#hermes-glow)" />

        {/* Cuerpo orgánico del fantasma, sin fondo ni borde decorativo. */}
        <motion.path
          d="M100 24 C63 24 42 50 42 88 L42 152 C42 159 48 163 53 158.5 C58 154 63 154 68 158.5 C73 163 78 163 83 158.5 C88 154 93 154 98 158.5 C103 163 108 163 113 158.5 C118 154 123 154 128 158.5 C133 163 138 163 143 158.5 C148 154 153 154 158 151 L158 88 C158 50 137 24 100 24 Z"
          fill="url(#hermes-body)"
          stroke="rgba(10,10,10,0.10)"
          strokeWidth="1.4"
          animate={reduce ? undefined : { scaleX: [1, 1.012, 1], scaleY: [1, 0.99, 1] }}
          transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
          style={{ transformOrigin: '100px 150px' }}
        />
        {/* Sombra suave interna del borde inferior. */}
        <path
          d="M42 138 C60 148 140 148 158 138 L158 151 C153 154 148 154 143 158.5 C138 163 133 163 128 158.5 C123 154 118 154 113 158.5 C108 163 103 163 98 158.5 C93 154 88 154 83 158.5 C78 163 73 163 68 158.5 C63 154 58 154 53 158.5 C48 163 42 159 42 152 Z"
          fill="rgba(10,10,10,0.035)"
        />

        {/* Mejillas discretas */}
        <ellipse cx="58" cy="116" rx="10" ry="5" fill="rgba(10,10,10,0.045)" />
        <ellipse cx="142" cy="116" rx="10" ry="5" fill="rgba(10,10,10,0.045)" />

        {/* Ojos ovalados negros con brillo blanco */}
        <motion.g
          animate={
            reduce || !blinking
              ? undefined
              : { scaleY: [1, 1, 0.12, 1] }
          }
          transition={{ duration: 5.4, times: [0, 0.9, 0.95, 1], repeat: Infinity, repeatDelay: 2.2 }}
          style={{ transformOrigin: `${leftX}px ${eyeY}px` }}
        >
          <ellipse cx={leftX} cy={eyeY} rx="8.2" ry={eyeRy} fill="#0a0a0b" />
          <circle cx={leftX + 2.4} cy={eyeY - 3.4} r="2.5" fill="#ffffff" />
        </motion.g>
        <motion.g
          animate={
            reduce || !blinking
              ? undefined
              : { scaleY: [1, 1, 0.12, 1] }
          }
          transition={{ duration: 5.4, times: [0, 0.9, 0.95, 1], repeat: Infinity, repeatDelay: 2.2 }}
          style={{ transformOrigin: `${rightX}px ${eyeY}px` }}
        >
          <ellipse cx={rightX} cy={eyeY} rx="8.2" ry={eyeRy} fill="#0a0a0b" />
          <circle cx={rightX + 2.4} cy={eyeY - 3.4} r="2.5" fill="#ffffff" />
        </motion.g>

        {/* Gafas: forma, grosor y color personalizables. */}
        <g filter="url(#hermes-soft)">
          <rect
            x={leftX - lens.w / 2}
            y={lensTop}
            width={lens.w}
            height={lens.h}
            rx={lens.rx}
            ry={lens.rx}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
          />
          <rect
            x={rightX - lens.w / 2}
            y={lensTop}
            width={lens.w}
            height={lens.h}
            rx={lens.rx}
            ry={lens.rx}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
          />
          <path
            d={`M${leftX + lens.w / 2} ${bridgeY} Q100 ${bridgeY - 6} ${rightX - lens.w / 2} ${bridgeY}`}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
          />
          <path d={`M${leftOuter} ${bridgeY - 2} L48 ${bridgeY - 5}`} stroke={color} strokeWidth={stroke} strokeLinecap="round" />
          <path d={`M${rightOuter} ${bridgeY - 2} L152 ${bridgeY - 5}`} stroke={color} strokeWidth={stroke} strokeLinecap="round" />
        </g>

        {/* Boca: sincroniza con el estado de voz. */}
        <motion.ellipse
          cx="100"
          cy="130"
          rx="8.5"
          ry={mouth.ry}
          fill="#0a0a0b"
          animate={
            speaking && !reduce
              ? { scaleY: [0.5, 1.35, 0.7, 1.1, 0.55], scaleX: [1, 1.06, 0.96, 1.03, 1] }
              : { scaleY: 1 }
          }
          transition={speaking && !reduce ? { duration: 0.42, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 }}
          style={{ transformOrigin: '100px 130px' }}
        />

        {/* Accesorios desbloqueables */}
        {accessory === 'cap' && (
          <g>
            <path d="M60 44 C68 22 132 22 140 44 L140 48 L60 48 Z" fill="#0a0a0b" />
            <path d="M136 44 C150 45 158 51 160 58 L138 54 Z" fill="#0a0a0b" />
            <circle cx="100" cy="26" r="4" fill="#f4f4f6" />
          </g>
        )}
        {accessory === 'headphones' && (
          <g>
            <path d="M44 84 C44 42 156 42 156 84" fill="none" stroke="#0a0a0b" strokeWidth="7" strokeLinecap="round" />
            <rect x="34" y="78" width="14" height="32" rx="7" fill="#0a0a0b" />
            <rect x="152" y="78" width="14" height="32" rx="7" fill="#0a0a0b" />
          </g>
        )}
        {accessory === 'star' && (
          <path
            d="M100 8 L106 20 L120 22 L110 32 L112 46 L100 40 L88 46 L90 32 L80 22 L94 20 Z"
            fill="#0a0a0b"
          />
        )}

        {/* Señales de estado */}
        {state === 'thinking' && !reduce && (
          <g>
            {[0, 1, 2].map((i) => (
              <motion.circle
                key={i}
                cx={82 + i * 18}
                cy={176}
                r="4"
                fill="rgba(10,10,10,0.55)"
                animate={{ y: [0, -6, 0], opacity: [0.35, 1, 0.35] }}
                transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.16 }}
              />
            ))}
          </g>
        )}
        {state === 'listening' && (
          <g>
            <motion.circle
              cx="100"
              cy="96"
              r="58"
              fill="none"
              stroke="rgba(56,132,255,0.55)"
              strokeWidth="2"
              animate={reduce ? undefined : { r: [54, 70], opacity: [0.55, 0] }}
              transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
            />
          </g>
        )}
      </motion.svg>
    </div>
  );
}

export default HermesAvatar;
