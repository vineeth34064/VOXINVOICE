import { Moon, Sun } from 'lucide-react';
import { cn } from '../lib/utils';

export type ThemeMode = 'dark' | 'light';

export function ThemeToggle({
  theme,
  onThemeChange,
  className,
}: {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  className?: string;
}) {
  const nextTheme: ThemeMode = theme === 'dark' ? 'light' : 'dark';
  const Icon = theme === 'dark' ? Sun : Moon;

  return (
    <button
      type="button"
      onClick={() => onThemeChange(nextTheme)}
      className={cn(
        'vox-theme-toggle inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer',
        className,
      )}
      aria-label={`Switch to ${nextTheme} mode`}
      title={`Switch to ${nextTheme} mode`}
    >
      <Icon className="size-4 text-primary" aria-hidden="true" />
      <span className="hidden sm:inline">{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
    </button>
  );
}
