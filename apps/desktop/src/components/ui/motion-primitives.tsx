import { useEffect, useRef, useState } from 'react';
import { animate } from 'animejs';
import gsap from 'gsap';
import Lenis from 'lenis';

/** Move a surface highlight with the pointer without changing the layout. */
export function useGlassHighlight(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const surface = ref.current;
    if (!surface) return;
    const media = gsap.matchMedia();
    media.add('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference)', () => {
      const light = { x: 25, y: 0 };
      const render = () => {
        surface.style.setProperty('--glass-light-x', String(light.x));
        surface.style.setProperty('--glass-light-y', String(light.y));
      };
      const tween = { duration: .4, ease: 'power3.out', onUpdate: render };
      const x = gsap.quickTo(light, 'x', tween);
      const y = gsap.quickTo(light, 'y', tween);
      const move = (event: PointerEvent) => {
        const bounds = surface.getBoundingClientRect();
        x((event.clientX - bounds.left) / bounds.width * 100);
        y((event.clientY - bounds.top) / bounds.height * 100);
      };
      const reset = () => { x(25); y(0); };
      surface.addEventListener('pointermove', move);
      surface.addEventListener('pointerleave', reset);
      return () => {
        surface.removeEventListener('pointermove', move);
        surface.removeEventListener('pointerleave', reset);
        surface.style.removeProperty('--glass-light-x');
        surface.style.removeProperty('--glass-light-y');
      };
    });
    return () => media.revert();
  }, [ref]);
}

/**
 * Attaches Lenis smooth scrolling to a scrollable container element and syncs with GSAP ticker.
 * Automatically disabled when prefers-reduced-motion is enabled.
 */
export function useLenisScroll(
  containerRef: React.RefObject<HTMLElement | null>,
  resetKey?: string,
) {
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    const wrapper = containerRef.current;
    if (!wrapper) return;
    const media = gsap.matchMedia();
    media.add('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)', () => {
      const lenis = new Lenis({
        wrapper,
        content: wrapper.firstElementChild as HTMLElement,
        duration: .38,
        smoothWheel: true,
        allowNestedScroll: true,
      });
      lenisRef.current = lenis;
      const tick = (time: number) => lenis.raf(time * 1000);
      gsap.ticker.add(tick);
      return () => {
        gsap.ticker.remove(tick);
        lenis.destroy();
        lenisRef.current = null;
      };
    });

    return () => media.revert();
  }, [containerRef, resetKey]);

  useEffect(() => {
    if (lenisRef.current) lenisRef.current.scrollTo(0, { immediate: true });
    else containerRef.current?.scrollTo({ top: 0 });
  }, [containerRef, resetKey]);
}

/**
 * Anime.js numeric counter for financial KPIs & totals.
 */
export function AnimeCounter({
  value,
  prefix = '',
  decimals = 0,
  className = '',
}: {
  value: number;
  prefix?: string;
  decimals?: number;
  className?: string;
}) {
  const [display, setDisplay] = useState(value);
  const stateRef = useRef({ val: 0 });

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(value);
      return;
    }

    const anim = animate(stateRef.current, {
      val: value,
      duration: 650,
      ease: 'outExpo',
      onUpdate: () => {
        setDisplay(stateRef.current.val);
      },
    });

    return () => {
      anim.pause();
    };
  }, [value]);

  const formatted = display.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return <span className={`tabular-nums ${className}`}>{prefix}{formatted}</span>;
}
