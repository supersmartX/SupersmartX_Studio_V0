'use client';

import { MoonIcon, SunIcon } from "@/components/icons";
import { Tooltip } from "@/components/ui/Tooltip";
import { useTheme } from './ThemeProvider';

/**
 * Global appearance toggle: a compact icon control that READS and WRITES the
 * single application theme provider. It is deliberately not an editor-specific
 * setting — flipping it here restyles the whole shell, every workspace, the
 * editor canvas chrome and its menus at once, and the preference is persisted
 * through the same storage key Settings uses (`supersmartx-theme`).
 *
 * Only light and dark are offered here. `system` stays available in Settings →
 * Appearance; once a user pops the control they have chosen an explicit mode,
 * which is exactly what the toggle persists.
 */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const label = isDark ? 'Switch to light appearance' : 'Switch to dark appearance';

  return (
    <Tooltip content={label} side="bottom">
      <button
        type="button"
        role="switch"
        aria-checked={isDark}
        aria-label="Dark appearance"
        title={label}
        data-testid="theme-toggle"
        onClick={() => setTheme(isDark ? 'light' : 'dark')}
        className={[
          'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-default bg-elevated',
          'text-text-secondary transition-colors hover:text-text-primary hover:border-border-strong',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          className,
        ].join(' ')}
      >
        {isDark ? <MoonIcon className="h-4 w-4" /> : <SunIcon className="h-4 w-4" />}
      </button>
    </Tooltip>
  );
}
