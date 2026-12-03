import { useEffect, useId, useRef, useState } from 'react';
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
  | 'surprised'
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
  surprised: 'rgba(120,90,200,0.16)',
  error: 'rgba(200,60,70,0.14)',
  finished: 'rgba(16,150,92,0.2)',
};

/**
 * Coordenadas medidas sobre `icon-1024.png` (el dibujo original del usuario).
 * Solo se repinta el interior de las lentes para animar los ojos; el resto del
 * personaje es la imagen intacta.
 */
const EYES = [
  {
    lens: { cx: 503, cy: 424, rx: 104, ry: 108 },
    pupil: { cx: 511, cy: 406, rx: 42, ry: 88 },
  },
  {
    lens: { cx: 779, cy: 430, rx: 96, ry: 108 },
    pupil: { cx: 760, cy: 432, rx: 40, ry: 87 },
  },
];

type Pose = {
  /** mirada en unidades del dibujo (1024) */
  x: number;
  y: number;
  /** escala de la pupila */
  s: number;
  /** párpado superior e inferior (0 = abierto, 0.5 = cerrado) */
  t: number;
  b: number;
  /** inclinación de la mirada */
  tilt: number;
};

const BASE: Pose = { x: 0, y: 0, s: 1, t: 0, b: 0, tilt: 0 };

/**
 * Expresiones. Son movimientos pequeños y humanos: Hermes mira, entorna los
 * ojos y reacciona; nunca gira la cabeza ni exagera el gesto.
 */
const POSE: Record<HermesState, Pose> = {
  idle: { ...BASE },
  listening: { ...BASE, y: -2, s: 1.03 },
  thinking: { ...BASE, x: 14, y: -12, s: 0.96, t: 0.11, b: 0.05, tilt: -2 },
  speaking: { ...BASE },
  correct: { ...BASE, y: -4, s: 1.04, t: 0.06, b: 0.24 },
  partial: { ...BASE, x: -8, y: 6, s: 1, t: 0.16, b: 0.05, tilt: 2 },
  incorrect: { ...BASE, y: 10, s: 0.97, t: 0.07, b: 0.12 },
  unclear: { ...BASE, x: -10, y: 7, s: 0.99, t: 0.1, b: 0.07, tilt: 1.5 },
  surprised: { ...BASE, y: -4, s: 1.1 },
  error: { ...BASE, x: 6, y: 8, s: 0.96, t: 0.12, b: 0.08, tilt: -1.5 },
  finished: { ...BASE, y: -6, s: 1.06, t: 0.04, b: 0.28 },
};

function useBlink(reduce: boolean) {
  const [blink, setBlink] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    if (reduce) return;
    let alive = true;
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        if (alive) fn();
      }, ms);
      timers.current.push(id);
    };
    const loop = () => {
      later(() => {
        setBlink(true);
        later(() => {
          setBlink(false);
          // A veces un doble parpadeo, como una persona real.
          if (Math.random() < 0.22) {
            later(() => {
              setBlink(true);
              later(() => setBlink(false), 100);
            }, 130);
          }
        }, 110);
        loop();
      }, 2800 + Math.random() * 3600);
    };
    loop();
    return () => {
      alive = false;
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [];
    };
  }, [reduce]);

  return blink;
}

/** Mirada errante y entornado ocasional mientras habla. */
function useSpeechMotion(active: boolean, reduce: boolean) {
  const [gaze, setGaze] = useState({ x: 0, y: 0, squint: 0 });

  useEffect(() => {
    if (!active || reduce) {
      setGaze({ x: 0, y: 0, squint: 0 });
      return;
    }
    let alive = true;
    let next = 0;
    let squint = 0;
    let nextSquint = 0;
    const tick = () => {
      if (!alive) return;
      const now = Date.now();
      if (now > next) {
        const center = Math.random() < 0.35;
        setGaze((prev) => ({
          x: center ? 0 : -8 + Math.random() * 16,
          y: center ? 0 : -5 + Math.random() * 10,
          squint: prev.squint,
        }));
        next = now + 700 + Math.random() * 1200;
      }
      if (now > nextSquint) {
        squint = squint ? 0 : 0.05 + Math.random() * 0.08;
        setGaze((prev) => ({ ...prev, squint }));
        nextSquint = now + (squint ? 500 + Math.random() * 700 : 1800 + Math.random() * 2500);
      }
      window.setTimeout(tick, 120);
    };
    tick();
    return () => {
      alive = false;
    };
  }, [active, reduce]);

  return gaze;
}

/**
 * Personaje de Hermes.
 *
 * La imagen es exactamente el icono que envió el usuario. Sobre ella se dibuja
 * solo el interior de las lentes para que los ojos parpadeen, miren y
 * acompañen cada estado (hablar, escuchar, pensar, acertar, fallar), sin
 * sustituir ni redibujar al personaje.
 */
export function HermesAvatar({
  state = 'idle',
  accessory = 'none',
  size = 160,
  className,
  showAura = true,
}: Props) {
  const reduce = useReducedMotion();
  const blink = useBlink(Boolean(reduce));
  const speech = useSpeechMotion(state === 'speaking', Boolean(reduce));
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const speaking = state === 'speaking';
  const thinking = state === 'thinking';
  const listening = state === 'listening';

  const pose = POSE[state];
  const x = speaking ? speech.x : pose.x;
  const y = speaking ? speech.y : pose.y;
  const top = blink ? 0.51 : speaking ? pose.t + speech.squint : pose.t;
  const bottom = blink ? 0.51 : speaking ? pose.b + speech.squint : pose.b;

  const body = reduce
    ? {}
    : speaking
      ? { animate: { y: [0, -3, 0], scale: [1, 1.015, 1] }, transition: { duration: 1.1, repeat: Infinity, ease: 'easeInOut' as const } }
      : thinking
        ? { animate: { scale: [1, 1.025, 1], rotate: [0, -0.6, 0] }, transition: { duration: 2.6, repeat: Infinity, ease: 'easeInOut' as const } }
        : listening
          ? { animate: { y: [0, -2, 0] }, transition: { duration: 2, repeat: Infinity, ease: 'easeInOut' as const } }
          : state === 'idle'
            ? { animate: { y: [0, -5, 0] }, transition: { duration: 4.8, repeat: Infinity, ease: 'easeInOut' as const } }
            : state === 'finished' || state === 'correct'
              ? { animate: { y: [0, -7, 0], scale: [1, 1.04, 1] }, transition: { duration: 1.6, repeat: Infinity, ease: 'easeInOut' as const } }
              : { animate: { scale: [1, 1.03, 1] }, transition: { duration: 0.5, ease: 'easeOut' as const } };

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
              : { scale: listening ? [0.92, 1.06, 0.92] : [1, 1.02, 1], opacity: [0.7, 1, 0.7] }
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

      <motion.div className="relative h-full w-full" {...body}>
        <img
          src="/hermes-character-512.png?v=2"
          alt=""
          width={size}
          height={size}
          draggable={false}
          className="absolute inset-0 h-full w-full select-none object-contain drop-shadow-[0_20px_30px_rgba(10,10,10,0.16)]"
        />

        <svg
          aria-hidden
          viewBox="0 0 1024 1024"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          <defs>
            <radialGradient id={`${uid}-lens`} cx="50%" cy="38%" r="72%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="72%" stopColor="#fbfbfc" />
              <stop offset="100%" stopColor="#f1f1f3" />
            </radialGradient>
            <radialGradient id={`${uid}-pupil`} cx="40%" cy="32%" r="78%">
              <stop offset="0%" stopColor="#33333a" />
              <stop offset="55%" stopColor="#0c0c0e" />
              <stop offset="100%" stopColor="#000000" />
            </radialGradient>
            <linearGradient id={`${uid}-lid`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f7f7f9" />
              <stop offset="82%" stopColor="#fdfdfe" />
              <stop offset="100%" stopColor="#ececf0" />
            </linearGradient>
            {EYES.map((eye, index) => (
              <clipPath key={index} id={`${uid}-clip-${index}`}>
                <ellipse cx={eye.lens.cx} cy={eye.lens.cy} rx={eye.lens.rx} ry={eye.lens.ry} />
              </clipPath>
            ))}
          </defs>

          {EYES.map((eye, index) => {
            const side = index === 0 ? -1 : 1;
            // Asimetría leve: en duda un ojo se entorna más que el otro.
            const extraTop = state === 'partial' || state === 'unclear' || state === 'error' ? (index === 0 ? 0.06 : -0.03) : 0;
            const eyeTop = Math.max(0, Math.min(0.52, top + extraTop));
            const eyeBottom = Math.max(0, Math.min(0.52, bottom + (index === 0 ? 0.01 : 0)));
            const tilt = (pose.tilt + (speaking ? 0 : 0)) * side;
            const lift = (eyeTop - 0.5) * 2 * eye.lens.ry;
            const drop = (0.5 - eyeBottom) * 2 * eye.lens.ry;

            return (
              <g key={index} clipPath={`url(#${uid}-clip-${index})`}>
                {/* Repinta el interior de la lente para ocultar la pupila original. */}
                <ellipse {...eye.lens} fill={`url(#${uid}-lens)`} />

                <g
                  style={{
                    transform: `translate(${x}px, ${y}px)`,
                    transition: speaking
                      ? 'transform 700ms cubic-bezier(.22,.61,.36,1)'
                      : 'transform 420ms cubic-bezier(.22,.61,.36,1)',
                  }}
                >
                  <g
                    style={{
                      transform: `rotate(${tilt}deg) scale(${pose.s})`,
                      transformBox: 'fill-box',
                      transformOrigin: 'center',
                      transition: 'transform 300ms ease-out',
                    }}
                  >
                    <ellipse {...eye.pupil} fill={`url(#${uid}-pupil)`} />
                    <ellipse
                      cx={eye.pupil.cx - eye.pupil.rx * 0.36}
                      cy={eye.pupil.cy - eye.pupil.ry * 0.4}
                      rx={eye.pupil.rx * 0.22}
                      ry={eye.pupil.ry * 0.2}
                      fill="#ffffff"
                      opacity={0.92}
                    />
                  </g>
                </g>

                {/* Párpado superior: baja suavemente y entorna el ojo. */}
                <g
                  style={{
                    transform: `translateY(${lift}px)`,
                    transition: 'transform 180ms cubic-bezier(.22,.61,.36,1)',
                  }}
                >
                  <path
                    d={`M ${eye.lens.cx - eye.lens.rx - 30} ${eye.lens.cy - eye.lens.ry - 40}
                        L ${eye.lens.cx + eye.lens.rx + 30} ${eye.lens.cy - eye.lens.ry - 40}
                        L ${eye.lens.cx + eye.lens.rx + 30} ${eye.lens.cy}
                        Q ${eye.lens.cx} ${eye.lens.cy - 26} ${eye.lens.cx - eye.lens.rx - 30} ${eye.lens.cy}
                        Z`}
                    fill={`url(#${uid}-lid)`}
                    stroke="#e4e4e9"
                    strokeWidth={2}
                  />
                </g>

                {/* Párpado inferior: sube en las sonrisas y al entrecerrar. */}
                <g
                  style={{
                    transform: `translateY(${drop}px)`,
                    transition: 'transform 180ms cubic-bezier(.22,.61,.36,1)',
                  }}
                >
                  <path
                    d={`M ${eye.lens.cx - eye.lens.rx - 30} ${eye.lens.cy + eye.lens.ry + 40}
                        L ${eye.lens.cx + eye.lens.rx + 30} ${eye.lens.cy + eye.lens.ry + 40}
                        L ${eye.lens.cx + eye.lens.rx + 30} ${eye.lens.cy}
                        Q ${eye.lens.cx} ${eye.lens.cy + 22} ${eye.lens.cx - eye.lens.rx - 30} ${eye.lens.cy}
                        Z`}
                    fill={`url(#${uid}-lid)`}
                    stroke="#e4e4e9"
                    strokeWidth={2}
                  />
                </g>

                {/* Línea del párpado cerrado durante el parpadeo. */}
                <line
                  x1={eye.lens.cx - eye.lens.rx * 0.82}
                  x2={eye.lens.cx + eye.lens.rx * 0.82}
                  y1={eye.lens.cy}
                  y2={eye.lens.cy}
                  stroke="#17171b"
                  strokeWidth={6}
                  strokeLinecap="round"
                  style={{ opacity: blink ? 0.85 : 0, transition: 'opacity 80ms' }}
                />
              </g>
            );
          })}
        </svg>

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
            <path d="M34 88 C34 40 166 40 166 88" fill="none" stroke="#0a0a0b" strokeWidth="7" strokeLinecap="round" />
            <rect x="23" y="80" width="16" height="34" rx="8" fill="#0a0a0b" />
            <rect x="161" y="80" width="16" height="34" rx="8" fill="#0a0a0b" />
          </svg>
        )}

        {accessory === 'star' && (
          <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute inset-0 h-full w-full">
            <path d="M154 12 L160 26 L175 28 L164 39 L167 54 L154 47 L141 54 L144 39 L133 28 L148 26 Z" fill="#0a0a0b" />
          </svg>
        )}
      </motion.div>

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
