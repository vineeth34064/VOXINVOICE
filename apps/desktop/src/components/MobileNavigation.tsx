import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { LogOut, Menu, X, type LucideIcon } from 'lucide-react';
import { BrandWordmark } from './BrandWordmark';

export function MobileNavigation<Section extends string>({
  items, current, onNavigate, onSignOut,
}: {
  items: Array<{ id: Section; label: string; icon: LucideIcon }>;
  current: Section;
  onNavigate: (section: Section) => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 64rem)');
    const closeOnDesktop = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border lg:hidden" aria-label="Open navigation">
        <Menu size={19} aria-hidden="true" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55" />
        <Dialog.Content className="vox-sidebar vox-mobile-nav fixed inset-y-0 left-0 z-50 flex w-[min(19rem,100%)] flex-col border-r border-border shadow-xl outline-none" aria-describedby={undefined}>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border p-3">
            <Dialog.Title><BrandWordmark /></Dialog.Title>
            <Dialog.Close className="flex size-11 items-center justify-center rounded-lg border border-border text-foreground" aria-label="Close navigation">
              <X size={19} aria-hidden="true" />
            </Dialog.Close>
          </div>
          <nav aria-label="Main navigation" className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2">
            {items.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-current={id === current ? 'page' : undefined}
                onClick={() => { onNavigate(id); setOpen(false); }}
                className={`vox-nav-link flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium ${id === current ? 'vox-nav-indicator' : ''}`}>
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {label}
              </button>
            ))}
          </nav>
          <button type="button" onClick={onSignOut} className="vox-nav-link m-2 flex min-h-11 shrink-0 items-center gap-3 rounded-lg border border-border px-3 text-sm">
            <LogOut className="size-4" aria-hidden="true" /> Sign out
          </button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
