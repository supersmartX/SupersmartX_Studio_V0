'use client';

import { useTheme } from '@/components/theme/ThemeProvider';
import type { ThemePreference } from '@/components/theme/theme';
import { MoonIcon, SunIcon, MonitorIcon } from '@/components/icons';
import { RadioChipGroup } from '@/components/ui/RadioChipGroup';
import type { ResolvedTheme } from '@/components/theme/theme';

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

function ThemePreview({ preview, icon }: { preview: ResolvedTheme; icon: ThemePreference }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-10 w-full items-center justify-center rounded-md border ${
        preview === 'light'
          ? 'border-zinc-300 bg-zinc-100'
          : 'border-zinc-700 bg-zinc-900'
      }`}
    >
      <span className={preview === 'light' ? 'text-zinc-500' : 'text-zinc-400'}>
        <OptionIcon value={icon} />
      </span>
    </span>
  );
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
      <div className="mt-4">
        <RadioChipGroup
          name="theme-preference"
          ariaLabel="Theme"
          value={theme}
          onChange={setTheme}
          options={OPTIONS.map((option) => ({
            value: option.value,
            label: option.label,
            hint: option.hint,
            preview: (
              <ThemePreview preview={option.value === 'system' ? resolvedTheme : option.value} icon={option.value} />
            ),
          }))}
          columns="grid-cols-3"
          layout="column"
        />
      </div>
    </section>
  );
}
