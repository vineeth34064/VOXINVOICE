import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Persists state in localStorage with safe JSON serialization.
 */
export function useLocalStorageState<T>(key: string, defaultValue: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw !== null ? (JSON.parse(raw) as T) : defaultValue;
    } catch {
      return defaultValue;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [key, state]);

  return [state, setState];
}

/**
 * Returns a debounced copy of `value` that updates after `delayMs` of inactivity.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

/**
 * Returns a throttled version of `fn` that executes at most once every `limitMs`.
 */
export function useThrottleCallback<Args extends unknown[]>(
  fn: (...args: Args) => void,
  limitMs = 600,
): (...args: Args) => void {
  const lastRunRef = useRef<number>(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  return useCallback(
    (...args: Args) => {
      const now = Date.now();
      if (now - lastRunRef.current >= limitMs) {
        lastRunRef.current = now;
        fnRef.current(...args);
      }
    },
    [limitMs],
  );
}

/**
 * Debounced autosave to localStorage with status indicator.
 */
export function useAutosave(key: string, value: string, delayMs = 600) {
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    setStatus('saving');
    const timer = setTimeout(() => {
      try {
        if (value.trim()) {
          localStorage.setItem(key, value);
        } else {
          localStorage.removeItem(key);
        }
        setLastSavedAt(new Date());
        setStatus('saved');
      } catch {
        setStatus('idle');
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [key, value, delayMs]);

  const clearSaved = useCallback(() => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
    setStatus('idle');
    setLastSavedAt(null);
  }, [key]);

  return { status, lastSavedAt, clearSaved };
}

export interface ShortcutBinding {
  key: string;
  ctrlOrMeta?: boolean;
  alt?: boolean;
  shift?: boolean;
  allowInInput?: boolean;
  handler: (e: KeyboardEvent) => void;
}

/**
 * Registers global keyboard shortcuts cleanly.
 */
export function useKeyboardShortcuts(bindings: ShortcutBinding[]) {
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        Boolean(target?.isContentEditable);

      for (const b of bindingsRef.current) {
        const modMatch = b.ctrlOrMeta ? (e.ctrlKey || e.metaKey) : !(e.ctrlKey || e.metaKey);
        const altMatch = b.alt ? e.altKey : !e.altKey;
        const shiftMatch = b.shift ? e.shiftKey : !e.shiftKey;
        const keyMatch = e.key.toLowerCase() === b.key.toLowerCase();

        if (!keyMatch || !modMatch || !altMatch || !shiftMatch) continue;
        if (inInput && !b.allowInInput && !b.ctrlOrMeta && !b.alt) continue;

        e.preventDefault();
        b.handler(e);
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
