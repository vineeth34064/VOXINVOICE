import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Command, CornerDownLeft, Keyboard, Search, X } from 'lucide-react';

export interface CommandItem {
  id: string;
  label: string;
  group: 'Navigation' | 'Actions' | 'Voice';
  shortcut?: string;
  keywords?: string;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  commands,
}: {
  open: boolean;
  onClose: () => void;
  commands: CommandItem[];
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        (c.keywords?.toLowerCase().includes(q) ?? false),
    );
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].onSelect();
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ duration: 0.14 }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
            className="w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200">
              <Search className="w-4 h-4 text-teal-700 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search commands"
                placeholder="Type a command, page, or action…"
                className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-700 rounded px-1"
              />
              <button
                type="button"
                onClick={onClose}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close command palette"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2 space-y-0.5">
              {filtered.map((cmd, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      cmd.onSelect();
                      onClose();
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${isActive
                      ? 'bg-teal-50 text-teal-900 border border-teal-200'
                      : 'text-slate-600 hover:text-slate-900 border border-transparent'
                      }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                        {cmd.group}
                      </span>
                      <span className="font-medium truncate">{cmd.label}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {cmd.shortcut && (
                        <kbd className="text-[11px] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 text-slate-600 tabular-nums">
                          {cmd.shortcut}
                        </kbd>
                      )}
                      {isActive && <CornerDownLeft className="w-3.5 h-3.5 text-teal-700" />}
                    </div>
                  </button>
                );
              })}

              {filtered.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-500">
                  No commands match "{query}".
                </div>
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <Command className="w-3 h-3" /> Use ↑↓ to navigate, Enter to run
              </span>
              <span>Esc to close</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const SHORTCUTS = [
  { keys: 'Ctrl + K', desc: 'Open Command Palette' },
  { keys: 'Alt + 1', desc: 'Go to Dashboard' },
  { keys: 'Alt + 2', desc: 'Go to Voice Workspace' },
  { keys: 'Alt + 3', desc: 'Go to Invoice Approvals' },
  { keys: 'Alt + 4', desc: 'Go to All Invoices' },
  { keys: 'Ctrl + M', desc: 'Toggle Microphone (Voice Workspace)' },
  { keys: 'Ctrl + Enter', desc: 'Interpret command / Submit draft' },
  { keys: '?', desc: 'Toggle Keyboard Shortcuts help' },
  { keys: 'Esc', desc: 'Close modal / clear selection' },
];

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center px-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Keyboard className="w-4 h-4 text-teal-700" />
                Keyboard Shortcuts
              </div>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="flex items-center justify-between py-1.5 text-xs">
                  <span className="text-slate-600">{s.desc}</span>
                  <kbd className="bg-slate-100 border border-slate-200 rounded-md px-2 py-1 text-slate-800 tabular-nums">
                    {s.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
