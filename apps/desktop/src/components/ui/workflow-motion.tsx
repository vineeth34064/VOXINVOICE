import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValue, useReducedMotion } from 'motion/react';

export function SuccessToasts({ message }: { message: string | null }) {
  const [items, setItems] = useState<Array<{ id: number; text: string }>>([]);
  const sequence = useRef(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (message) setItems(current => [...current.slice(-2), { id: ++sequence.current, text: message }]);
  }, [message]);
  useEffect(() => {
    if (!items.length) return;
    const timer = window.setTimeout(() => setItems(current => current.slice(1)), 6000);
    return () => window.clearTimeout(timer);
  }, [items]);
  return <div className="vox-toast-stack" aria-live="polite" aria-relevant="additions">
    <AnimatePresence initial={false}>
      {items.map(item => <motion.div key={item.id} layout={!reduced} className="vox-toast"
        initial={{ opacity: 0, x: reduced ? 0 : 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: .2, ease: 'easeOut' }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <motion.path d="M5 12l4 4L19 6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
            initial={{ pathLength: reduced ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: .3 }} />
        </svg>
        <span>{item.text}</span><button type="button" aria-label="Dismiss notification" onClick={() => setItems(current => current.filter(entry => entry.id !== item.id))}>×</button>
      </motion.div>)}
    </AnimatePresence>
  </div>;
}

export function ScrollFeedback({ container, page }: { container: React.RefObject<HTMLElement | null>; page: string }) {
  const progress = useMotionValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    const root = container.current;
    const content = root?.firstElementChild;
    if (!root || !content) return;
    const update = () => {
      const distance = root.scrollHeight - root.clientHeight;
      progress.set(distance > 0 ? Math.max(0, Math.min(1, root.scrollTop / distance)) : 0);
    };
    root.addEventListener('scroll', update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(root);
    resize.observe(content);

    const seen = new WeakSet<Element>();
    const observer = reduced ? undefined : new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('vox-revealed');
        observer?.unobserve(entry.target);
      }
    }, { root, threshold: 0 });
    const observeCards = () => {
      if (!observer) return;
      const bottom = root.getBoundingClientRect().bottom;
      for (const card of content.querySelectorAll('.vox-scroll-reveal')) {
        if (seen.has(card)) continue;
        seen.add(card);
        if (card.getBoundingClientRect().top >= bottom) observer.observe(card);
      }
    };
    const mutations = observer ? new MutationObserver(records => {
      if (records.some(record => Array.from(record.addedNodes).some(node => node.nodeType === Node.ELEMENT_NODE))) observeCards();
    }) : undefined;
    mutations?.observe(content, { childList: true, subtree: true });
    observeCards();
    update();
    return () => {
      root.removeEventListener('scroll', update);
      resize.disconnect();
      observer?.disconnect();
      mutations?.disconnect();
      content.querySelectorAll('.vox-revealed').forEach(card => card.classList.remove('vox-revealed'));
    };
  }, [container, page, progress, reduced]);
  return <motion.div className="vox-scroll-progress" aria-hidden="true" style={{ scaleX: progress }} />;
}
