import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  routerPush: vi.fn(),
  importFileAsDeviceProject: vi.fn(),
  newDeviceProjectId: vi.fn(() => 'local-test-1'),
  saveLocalProject: vi.fn(),
  sessionStatus: { current: 'unauthenticated' as string },
  mediaTypeOfFile: vi.fn(() => 'video' as string | null),
  validateUploadFile: vi.fn(() => null as string | null),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.routerPush, replace: vi.fn() }) }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: mocks.sessionStatus.current, data: null }) }));
vi.mock('@/lib/device-project-import', () => ({
  importFileAsDeviceProject: mocks.importFileAsDeviceProject,
  newDeviceProjectId: mocks.newDeviceProjectId,
}));
vi.mock('@/lib/local-projects-store', () => ({ saveLocalProject: mocks.saveLocalProject }));
vi.mock('@/lib/media-import', () => ({ mediaTypeOfFile: mocks.mediaTypeOfFile }));
vi.mock('@/lib/upload-validation', () => ({ validateUploadFile: mocks.validateUploadFile }));
vi.mock('@/lib/project-compositions', () => ({ createDefaultTimeline: () => ({ tracks: [] }) }));

import { ShellProvider, useShell } from '@/components/shell/ShellContext';
import { CreateModal } from '@/features/projects/components/dialogs/CreateModal';

/** Exposes the shared dialog state so open/close is observable in tests. */
function CreateStateProbe() {
  const { createDialogOpen, openCreateDialog } = useShell();
  return (
    <>
      <p data-testid="create-state">{createDialogOpen ? 'open' : 'closed'}</p>
      <button type="button" onClick={openCreateDialog}>
        open dialog
      </button>
    </>
  );
}

function renderDialog() {
  return render(
    <ShellProvider>
      <CreateStateProbe />
      <CreateModal />
    </ShellProvider>,
  );
}

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'open dialog' }));
}

function startRecording() {
  return screen.getByTestId('create-start-recording');
}

const fetchMock = vi.fn();

beforeEach(() => {
  mocks.routerPush.mockReset();
  mocks.importFileAsDeviceProject.mockReset();
  mocks.newDeviceProjectId.mockClear();
  mocks.saveLocalProject.mockReset().mockResolvedValue(undefined);
  mocks.sessionStatus.current = 'unauthenticated';
  mocks.mediaTypeOfFile.mockReset().mockReturnValue('video');
  mocks.validateUploadFile.mockReset().mockReturnValue(null);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * The one global "+ Create" dialog (Projects are home, + is create).
 *
 * Pinned contracts: one dialog opened from anywhere, Record creates exactly
 * one draft per click (cloud for signed-in, device draft for guests) and
 * lands in the record workspace, Edit imports straight into the shared
 * editor, and every failure keeps the dialog open with a visible message —
 * never a silent navigation into a broken state.
 */
describe('Create dialog', () => {
  it('creates a named cloud project and opens the record workspace on it', async () => {
    mocks.sessionStatus.current = 'authenticated';
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ project: { id: 'project-9' } }) });
    renderDialog();
    openDialog();

    fireEvent.change(screen.getByTestId('create-name-input'), { target: { value: '  My take  ' } });
    fireEvent.click(startRecording());

    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith('/studio/record?project=project-9'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/projects',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'My take', kind: 'recording' }),
      }),
    );
    // The dialog closes before navigating, so it cannot re-open on arrival.
    expect(screen.getByTestId('create-state')).toHaveTextContent('closed');
  });

  it('falls back to "Untitled project" and a device draft for guests', async () => {
    renderDialog();
    openDialog();
    fireEvent.click(startRecording());

    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith('/studio/record?project=local-test-1'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.saveLocalProject).toHaveBeenCalledTimes(1);
    expect(mocks.saveLocalProject.mock.calls[0][0]).toMatchObject({
      id: 'local-test-1',
      name: 'Untitled project',
      media: [],
    });
    expect(screen.getByTestId('create-state')).toHaveTextContent('closed');
  });

  it('single-flights creation: a double click mints exactly one draft', async () => {
    mocks.sessionStatus.current = 'authenticated';
    let resolveFetch!: (value: unknown) => void;
    fetchMock.mockReturnValue(new Promise((resolve) => { resolveFetch = resolve; }));
    renderDialog();
    openDialog();

    const button = startRecording();
    fireEvent.click(button);
    fireEvent.click(button);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveFetch({ ok: true, json: async () => ({ project: { id: 'project-1' } }) });
    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledTimes(1));
  });

  it('shows the server error and stays open when creation fails', async () => {
    mocks.sessionStatus.current = 'authenticated';
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'Could not create a project. Please try again.' }) });
    renderDialog();
    openDialog();

    fireEvent.click(startRecording());

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not create a project. Please try again.');
    expect(screen.getByTestId('create-state')).toHaveTextContent('open');
    expect(mocks.routerPush).not.toHaveBeenCalled();
  });

  it('creates a blank Remix project for guests (concrete device id, empty timeline)', async () => {
    renderDialog();
    openDialog();

    fireEvent.click(screen.getByTestId('segmented-option-edit'));
    fireEvent.change(screen.getByTestId('create-name-input'), { target: { value: '  My remix  ' } });
    fireEvent.click(screen.getByTestId('create-blank-remix'));

    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith('/studio/editor/local-test-1'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.saveLocalProject).toHaveBeenCalledWith(expect.objectContaining({
      id: 'local-test-1',
      name: 'My remix',
      media: [],
    }));
    expect(screen.getByTestId('create-state')).toHaveTextContent('closed');
  });

  it('creates a blank cloud Remix project when signed in (kind edit)', async () => {
    mocks.sessionStatus.current = 'authenticated';
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ project: { id: 'project-7' } }) });
    renderDialog();
    openDialog();

    fireEvent.click(screen.getByTestId('segmented-option-edit'));
    fireEvent.click(screen.getByTestId('create-blank-remix'));

    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith('/studio/editor/project-7'));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/projects',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'Untitled project', kind: 'edit' }),
      }),
    );
  });

  it('imports a picked file straight into the shared editor with a backup queued', async () => {
    mocks.sessionStatus.current = 'authenticated';
    mocks.importFileAsDeviceProject.mockResolvedValue({
      localId: 'local-test-1',
      name: 'demo',
      type: 'video',
      durationSeconds: 3,
    });
    renderDialog();
    openDialog();

    fireEvent.click(screen.getByTestId('segmented-option-edit'));
    const input = screen.getByTestId('create-file-input') as HTMLInputElement;
    const file = new File(['bytes'], 'demo.mp4', { type: 'video/mp4' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(screen.getByText('demo.mp4')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('create-import-submit'));

    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith('/studio/editor/local-test-1'));
    expect(mocks.importFileAsDeviceProject).toHaveBeenCalledTimes(1);
    const [picked, options] = mocks.importFileAsDeviceProject.mock.calls[0];
    expect(picked).toBe(file);
    // Blank name → the filename convention; signed-in → background backup.
    expect(options.name).toBeUndefined();
    expect(options.backup).toBe(true);
    expect(screen.getByTestId('create-state')).toHaveTextContent('closed');
  });

  it('keeps the dialog open with a message when the import fails', async () => {
    mocks.sessionStatus.current = 'authenticated';
    mocks.importFileAsDeviceProject.mockRejectedValue(new Error('Unsupported file: notes.txt'));
    renderDialog();
    openDialog();

    fireEvent.click(screen.getByTestId('segmented-option-edit'));
    fireEvent.change(screen.getByTestId('create-file-input'), {
      target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] },
    });
    fireEvent.click(screen.getByTestId('create-import-submit'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Unsupported file: notes.txt');
    expect(screen.getByTestId('create-state')).toHaveTextContent('open');
    expect(mocks.routerPush).not.toHaveBeenCalled();
  });

  it('rejects an unsupported file at pick time without running the import', () => {
    mocks.mediaTypeOfFile.mockReturnValue(null);
    renderDialog();
    openDialog();

    fireEvent.click(screen.getByTestId('segmented-option-edit'));
    fireEvent.change(screen.getByTestId('create-file-input'), {
      target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Unsupported file: notes.txt');
    // No chip, no enabled submit: an invalid pick can never import.
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
    expect(screen.getByTestId('create-import-submit')).toBeDisabled();
  });

  it('starts fresh on every open: name, file and errors are cleared', async () => {
    mocks.sessionStatus.current = 'authenticated';
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'boom' }) });
    renderDialog();
    openDialog();

    fireEvent.change(screen.getByTestId('create-name-input'), { target: { value: 'half-typed' } });
    fireEvent.click(startRecording());
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');

    // Close (Escape-equivalent: the Cancel button), reopen.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByTestId('create-state')).toHaveTextContent('closed'));

    openDialog();
    expect(screen.getByTestId('create-name-input')).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
