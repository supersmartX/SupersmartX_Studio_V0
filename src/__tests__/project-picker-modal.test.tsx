import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ProjectPickerModal } from '@/components/studio/library/ProjectPickerModal';

/**
 * IA §3.2 — the in-studio project picker. Contract with the wire:
 *   GET  /api/projects        → { projects: ProjectRecord[] }
 *   POST /api/projects        → { project: ProjectRecord } (201)
 * The modal must never render a project without an id, must surface API
 * errors instead of swallowing them, and must hand the chosen project back
 * in the same { id, name } shape the ?project= deep-link path uses.
 */

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

const onChoose = vi.fn();
const onClose = vi.fn();

function renderModal() {
  return render(<ProjectPickerModal isOpen onClose={onClose} onChoose={onChoose} />);
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ProjectPickerModal', () => {
  it('loads and lists the user\'s projects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ projects: [{ id: 'p1', name: 'Launch Video' }, { id: 'p2', name: 'Podcast' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);

    renderModal();

    expect(await screen.findByText('Launch Video')).toBeInTheDocument();
    expect(screen.getByText('Podcast')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/projects?limit=200', { cache: 'no-store' });
  });

  it('filters the list as the user types', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ projects: [{ id: 'p1', name: 'Launch Video' }, { id: 'p2', name: 'Podcast' }] }),
    ));

    renderModal();
    await screen.findByText('Launch Video');

    fireEvent.change(screen.getByLabelText('Search projects'), { target: { value: 'pod' } });

    expect(screen.getByText('Podcast')).toBeInTheDocument();
    expect(screen.queryByText('Launch Video')).not.toBeInTheDocument();
  });

  it('creates a new project and returns it in the linkedProject shape', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/projects' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        return Promise.resolve(jsonResponse({ project: { id: 'p9', name: body.name } }, 201));
      }
      return Promise.resolve(jsonResponse({ projects: [] }));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderModal();
    await screen.findByText(/No projects yet/);

    fireEvent.change(screen.getByLabelText('New project name'), { target: { value: 'My New Project' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(onChoose).toHaveBeenCalledWith({ id: 'p9', name: 'My New Project' });
    });
  });

  it('shows API errors instead of silently succeeding', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ error: 'Unauthorized' }, 401),
    ));

    renderModal();

    expect(await screen.findByRole('alert')).toHaveTextContent('Unauthorized');
  });

  it('offers a retry after a failed load', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(jsonResponse({ projects: [{ id: 'p1', name: 'Launch Video' }] }));
    vi.stubGlobal('fetch', fetchMock);

    renderModal();
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Launch Video')).toBeInTheDocument();
  });

  it('rejects a wire row without an id instead of linking it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ projects: [{ name: 'No id' }, { id: 'p1', name: 'Launch Video' }] }),
    ));

    renderModal();

    expect(await screen.findByText('Launch Video')).toBeInTheDocument();
    expect(screen.queryByText('No id')).not.toBeInTheDocument();
  });
});
