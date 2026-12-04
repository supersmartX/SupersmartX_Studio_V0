import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: null }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock('@/components/shell/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/components/exports/ExportsWorkspaceHeader', () => ({
  ExportsWorkspaceHeader: () => null,
}));

import ExportsPage from '@/app/exports/page';

const EXPORT = {
  id: 'export-1',
  platform: 'youtube-landscape',
  outputWidth: 1920,
  outputHeight: 1080,
  fileSize: 1024,
  mimeType: 'video/mp4',
  status: 'completed',
  createdAt: '2026-01-03T00:00:00.000Z',
  projectRefs: [],
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'DELETE') return { ok: true, json: async () => ({ ok: true }) };
    if (url === '/api/exports') return { ok: true, json: async () => ({ exports: [EXPORT] }) };
    if (url === '/api/export-jobs') return { ok: true, json: async () => ({ jobs: [] }) };
    return { ok: true, json: async () => ({}) };
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Exports page interactions', () => {
  it('uses pressed state for filters and confirms export deletion accessibly', async () => {
    render(<ExportsPage />);

    expect(await screen.findByRole('table', { name: 'Completed exports' })).toBeInTheDocument();
    const completedFilter = screen.getByRole('button', { name: /Completed/ });
    expect(screen.getByRole('button', { name: /All/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(completedFilter);
    expect(completedFilter).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete export?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete export' }));

    await waitFor(() => expect(screen.queryByRole('table', { name: 'Completed exports' })).not.toBeInTheDocument());
  });
});
