import { useEffect, useRef } from 'react';
import { animate, stagger } from 'animejs';
import { cn } from '../../lib/utils';

interface KineticTextProps {
  text: string;
  as?: 'h1' | 'h2' | 'h3' | 'span' | 'div';
  mode?: 'words' | 'chars';
  className?: string;
  delay?: number;
}

/**
 * Kinetic typography powered by Anime.js.
 * Splits headings into words or characters and animates them in with an expo settle.
 */
export function KineticText({
  text,
  as: Tag = 'h2',
  mode = 'words',
  className,
  delay = 0,
}: KineticTextProps) {
  const containerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const targets = el.querySelectorAll('[data-kinetic-unit]');
    if (targets.length === 0) return;

    const anim = animate(targets, {
      translateY: [14, 0],
      opacity: [0, 1],
      duration: 560,
      delay: stagger(mode === 'chars' ? 22 : 45, { start: delay }),
      ease: 'outExpo',
    });

    return () => {
      anim.pause();
    };
  }, [text, mode, delay]);

  const units = mode === 'chars' ? Array.from(text) : text.split(' ');

  return (
    <Tag
      ref={(node: HTMLElement | null) => {
        containerRef.current = node;
      }}
      className={cn('inline-flex flex-wrap', mode === 'words' && 'gap-x-[0.28em]', className)}
      aria-label={text}
    >
      {units.map((unit, idx) => (
        <span
          key={`${unit}-${idx}`}
          data-kinetic-unit
          aria-hidden="true"
          className="inline-block will-change-transform"
        >
          {unit === ' ' ? '\u00A0' : unit}
        </span>
      ))}
    </Tag>
  );
}

interface KineticCurrencyProps {
  value: number | string;
  prefix?: string;
  decimals?: number;
  className?: string;
}

/**
 * Smoothly counts up financial totals using Anime.js while preserving tabular-nums alignment.
 */
export function KineticCurrency({
  value,
  prefix = '₹',
  decimals = 2,
  className,
}: KineticCurrencyProps) {
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const prevValueRef = useRef<number>(0);

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;
    const numericTarget = Number(value) || 0;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = `${prefix}${numericTarget.toLocaleString('en-IN', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}`;
      prevValueRef.current = numericTarget;
      return;
    }

    const counter = { val: prevValueRef.current };
    const anim = animate(counter, {
      val: numericTarget,
      duration: 620,
      ease: 'outExpo',
      onUpdate: () => {
        el.textContent = `${prefix}${counter.val.toLocaleString('en-IN', {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })}`;
      },
    });

    prevValueRef.current = numericTarget;
    return () => {
      anim.pause();
    };
  }, [value, prefix, decimals]);

  const formatted = (Number(value) || 0).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return (
    <span ref={spanRef} className={cn('tabular-nums', className)}>
      {prefix}
      {formatted}
    </span>
  );
}

/**
 * Concentric acoustic rings animated via Anime.js while the microphone is active.
 */
export function AcousticPulse({ active }: { active: boolean }) {
  const ring1Ref = useRef<HTMLSpanElement | null>(null);
  const ring2Ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!active || !ring1Ref.current || !ring2Ref.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const anim = animate([ring1Ref.current, ring2Ref.current], {
      scale: [1, 1.65],
      opacity: [0.55, 0],
      duration: 1400,
      delay: stagger(450),
      loop: true,
      ease: 'outCubic',
    });

    return () => {
      anim.pause();
    };
  }, [active]);

  if (!active) return null;

  return (
    <>
      <span
        ref={ring1Ref}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full border border-red-400/60"
      />
      <span
        ref={ring2Ref}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full border border-red-400/40"
      />
    </>
  );
}
