import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';

/**
 * One profile globally: the account menu lives at the bottom of the side rail
 * (AppRail's RailAccountMenu — profile, Settings, Billing & plans, Help, Sign
 * out). The record screen's top bar used to render a SECOND avatar menu with
 * its own plan/billing, upgrade and sign-out copy. This guards the removal:
 * Header is action-only (Share, Export, inspector) and never reintroduces a
 * profile control.
 */

const sessionState = vi.hoisted(() => ({
  user: null as null | { name?: string | null; email?: string | null; image?: string | null },
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: sessionState.user ? { user: sessionState.user } : null,
    status: sessionState.user ? ('authenticated' as const) : ('unauthenticated' as const),
    update: vi.fn(),
  }),
  signOut: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import { Header } from '@/components/layout/Header';

const noop = () => {};
const SIGNED_IN = { name: 'Ada Lovelace', email: 'ada@example.com', image: null };

beforeEach(() => {
  sessionState.user = null;
});

describe('Header — single global profile', () => {
  it('renders no avatar or account menu for a signed-in user', () => {
    sessionState.user = SIGNED_IN;
    render(<Header embedded hasRecording={false} onExport={noop} onShare={noop} />);

    expect(screen.queryByRole('button', { name: 'User menu' })).toBeNull();
    expect(screen.queryByRole('menu', { name: 'User menu' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Sign out' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Account settings' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Upgrade to Creator' })).toBeNull();
    // The rail's account button is not part of this component either — there
    // must be exactly one profile control in the product, and it is the rail's.
    expect(screen.queryByRole('button', { name: 'Account menu' })).toBeNull();
  });

  it('keeps the record screen top-bar actions intact', () => {
    sessionState.user = SIGNED_IN;
    render(<Header embedded hasRecording onExport={noop} onShare={noop} onToggleInspector={noop} />);

    expect(screen.getByRole('button', { name: 'Share Studio link' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export recording' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export settings' })).toBeInTheDocument();
  });

  it('still offers sign-in to signed-out visitors in non-embedded usage', () => {
    const onSignIn = vi.fn();
    render(<Header hasRecording={false} onExport={noop} onShare={noop} onSignIn={onSignIn} />);

    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });
});
