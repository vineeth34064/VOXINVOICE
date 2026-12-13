import { useEffect, useState } from 'react';
import { LottieLight } from 'lottie-react';

/**
 * Self-contained Lottie JSON: Emerald Acoustic Ripple (Voice AI state).
 * Works 100% offline in Electron with zero external network requests.
 */
const VOICE_PULSE_LOTTIE = {
  v: '5.7.4',
  fr: 30,
  ip: 0,
  op: 60,
  w: 64,
  h: 64,
  nm: 'AcousticPulse',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'OuterRing',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [75], e: [0] },
            { t: 59, s: [0] },
          ],
        },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [32, 32, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [40, 40, 100], e: [100, 100, 100] },
            { t: 59, s: [100, 100, 100] },
          ],
        },
      },
      shapes: [
        {
          ty: 'el',
          p: { a: 0, k: [0, 0] },
          s: { a: 0, k: [52, 52] },
          nm: 'Ellipse',
        },
        {
          ty: 'st',
          c: { a: 0, k: [0.176, 0.549, 0.447, 1] },
          o: { a: 0, k: 100 },
          w: { a: 0, k: 3 },
          nm: 'Stroke',
        },
      ],
      ip: 0,
      op: 60,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: 'InnerCore',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [32, 32, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [90, 90, 100], e: [108, 108, 100] },
            { t: 30, s: [108, 108, 100], e: [90, 90, 100] },
            { t: 59, s: [90, 90, 100] },
          ],
        },
      },
      shapes: [
        {
          ty: 'el',
          p: { a: 0, k: [0, 0] },
          s: { a: 0, k: [20, 20] },
          nm: 'Core',
        },
        {
          ty: 'fl',
          c: { a: 0, k: [0.176, 0.549, 0.447, 1] },
          o: { a: 0, k: 100 },
          nm: 'Fill',
        },
      ],
      ip: 0,
      op: 60,
      st: 0,
    },
  ],
};

/**
 * Self-contained Lottie JSON: Verified Ledger Checkmark (PDF / Invoice verified).
 */
const VERIFIED_CHECK_LOTTIE = {
  v: '5.7.4',
  fr: 30,
  ip: 0,
  op: 45,
  w: 64,
  h: 64,
  nm: 'VerifiedCheck',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'Circle',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        p: { a: 0, k: [32, 32, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [60, 60, 100], e: [100, 100, 100] },
            { t: 18, s: [100, 100, 100] },
          ],
        },
      },
      shapes: [
        { ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [48, 48] }, nm: 'Bg' },
        { ty: 'st', c: { a: 0, k: [0.176, 0.549, 0.447, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 4 }, nm: 'Stroke' },
      ],
      ip: 0,
      op: 45,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: 'Check',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [0], e: [100] },
            { t: 15, s: [100] },
          ],
        },
        p: { a: 0, k: [32, 32, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        {
          ty: 'sh',
          ks: {
            a: 0,
            k: {
              i: [[0, 0], [0, 0], [0, 0]],
              o: [[0, 0], [0, 0], [0, 0]],
              v: [[-10, 0], [-3, 8], [11, -8]],
              c: false,
            },
          },
          nm: 'Path',
        },
        {
          ty: 'st',
          c: { a: 0, k: [0.773, 0.659, 0.475, 1] },
          o: { a: 0, k: 100 },
          w: { a: 0, k: 4.5 },
          lc: 2,
          lj: 2,
          nm: 'Stroke',
        },
      ],
      ip: 0,
      op: 45,
      st: 0,
    },
  ],
};

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export function VoicePulseLottie({ active = true, className = 'w-8 h-8' }: { active?: boolean; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <LottieLight
      src={VOICE_PULSE_LOTTIE}
      loop={active && !reduced}
      autoplay={active && !reduced}
      className={className}
      aria-hidden="true"
    />
  );
}

export function VerifiedCheckLottie({ className = 'w-7 h-7' }: { className?: string }) {
  const reduced = useReducedMotion();
  return (
    <LottieLight
      src={VERIFIED_CHECK_LOTTIE}
      loop={false}
      autoplay={!reduced}
      className={className}
      aria-hidden="true"
    />
  );
}
