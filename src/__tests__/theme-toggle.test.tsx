import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const theme = vi.hoisted(() => ({
  resolved: 'dark' as 'light' | 'dark',
  setTheme: vi.fn(),
}));

vi.mock('@/components/theme/ThemeProvider', () => ({
  useTheme: () => ({ theme: theme.resolved, resolvedTheme: theme.resolved, setTheme: theme.setTheme }),
}));

import { ThemeToggle } from '@/components/theme/ThemeToggle';

/**
 * The editor and the rest of the shell must share ONE appearance control. These
 * tests pin the contract the editor toolbar relies on: a real switch bound to
 * the global provider, no local theme state, and an explicit light/dark choice
 * (while `system` stays a Settings preference).
 */
describe('ThemeToggle', () => {
  beforeEach(() => {
    theme.resolved = 'dark';
    theme.setTheme.mockClear();
  });

  it('reflects the resolved theme and switches to light when dark', () => {
    render(<ThemeToggle />);
    const toggle = screen.getByTestId('theme-toggle');
    expect(toggle).toHaveAttribute('role', 'switch');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    expect(theme.setTheme).toHaveBeenCalledWith('light');
  });

  it('switches back to dark and reports the off state in light mode', () => {
    theme.resolved = 'light';
    render(<ThemeToggle />);
    const toggle = screen.getByTestId('theme-toggle');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(theme.setTheme).toHaveBeenCalledWith('dark');
  });
});
