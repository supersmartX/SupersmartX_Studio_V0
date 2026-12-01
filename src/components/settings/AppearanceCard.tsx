'use client';

import { useTheme } from '@/components/theme/ThemeProvider';
import type { ResolvedTheme, ThemePreference } from '@/components/theme/theme';
import { MoonIcon, SunIcon, MonitorIcon } from '@/components/icons';

const OPTIONS: { value: ThemePreference; label: string; hint: string }[] = [
  { value: 'light', label: 'Light', hint: 'Bright surfaces' },
  { value: 'dark', label: 'Dark', hint: 'Default studio look' },
  { value: 'system', label: 'System', hint: 'Follow your OS' },
];

function OptionIcon({ value }: { value: ThemePreference }) {
  if (value === 'light') return <SunIcon className="w-4 h-4" />;
  if (value === 'dark') return <MoonIcon className="w-4 h-4" />;
  return <MonitorIcon className="w-4 h-4" />;
}

/**
 * Appearance preferences: light, dark or system theme.
 * Persists through the shared ThemeProvider (localStorage + [data-theme]).
 */
export function AppearanceCard() {
  const { theme, resolvedTheme, setTheme } = useTheme();

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <h2 className="font-semibold">Appearance</h2>
      <p className="mt-1 text-sm text-text-secondary">
        Choose how SupersmartX Studio looks. System follows your device setting and updates automatically.
      </p>
      <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
        {OPTIONS.map((option) => {
          const selected = theme === option.value;
          const preview: ResolvedTheme = option.value === 'system' ? resolvedTheme : option.value;
          return (
            <label
              key={option.value}
              className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border px-3 py-3 text-sm transition-colors ${
                selected
                  ? 'border-accent bg-accent/10 text-accent-text font-medium'
                  : 'border-border-default text-text-secondary hover:text-text-primary hover:bg-elevated'
              }`}
            >
              <input
                type="radio"
                name="theme-preference"
                value={option.value}
                checked={selected}
                onChange={() => setTheme(option.value)}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={`flex h-10 w-full items-center justify-center rounded-md border ${
                  preview === 'light'
                    ? 'border-zinc-300 bg-zinc-100'
                    : 'border-zinc-700 bg-zinc-900'
                }`}
              >
                <span className={preview === 'light' ? 'text-zinc-500' : 'text-zinc-400'}>
                  <OptionIcon value={option.value} />
                </span>
              </span>
              <span>{option.label}</span>
              <span className="text-[11px] font-normal text-text-muted">{option.hint}</span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
