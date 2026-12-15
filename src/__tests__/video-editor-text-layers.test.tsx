import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createDefaultTimeline, type CompositionTimeline } from '@/lib/project-compositions';
import { VideoEditor } from '@/features/edit/components/VideoEditor';
import type { LocalProject } from '@/lib/local-projects-store';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const storage = vi.hoisted(() => ({
  getLocalProject: vi.fn(),
  saveLocalProject: vi.fn(),
}));

vi.mock('@/lib/local-projects-store', () => storage);
vi.mock('@/lib/media-backup', () => ({
  getBackupSessions: vi.fn().mockResolvedValue([]),
  reconcileProjectBackups: vi.fn().mockResolvedValue(undefined),
  onBackupChange: vi.fn(() => () => {}),
  getBackupProgress: vi.fn().mockResolvedValue(null),
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({ defaultExportQuality: 'medium', soundEffectsEnabled: false }),
}));
vi.mock('@/features/edit/components/EditorWorkspaceHeader', () => ({ EditorWorkspaceHeader: () => null }));
vi.mock('@/features/edit/components/FramingLayoutBar', () => ({ FramingLayoutBar: () => null }));
vi.mock('@/features/edit/components/TransportBar', () => ({ TransportBar: () => null }));
vi.mock('@/features/edit/components/CanvasAddMenu', () => ({ CanvasAddMenu: () => null }));

/**
 * The canvas is replaced by plain buttons that report the same selections the
 * real compositor reports, so these tests cover the editor's wiring (state +
 * inspector) without depending on canvas hit-testing.
 */
const canvas = vi.hoisted(() => ({
  onSelectTextOverlay: undefined as ((id: string | null) => void) | undefined,
  onSelectCaption: undefined as ((id: string | null) => void) | undefined,
  onSelectFrame: undefined as (() => void) | undefined,
  selectedOverlayId: undefined as string | null | undefined,
  selectedCaptionId: undefined as string | null | undefined,
  onMoveCaption: undefined as ((id: string, y: number) => void) | undefined,
}));

vi.mock('@/features/edit/components/PreviewCompositor', () => ({
  PreviewCompositor: (props: {
    timeline: CompositionTimeline;
    selectedOverlayId?: string | null;
    selectedCaptionId?: string | null;
    onSelect?: (selection: { trackId: string; clipId: string | null }) => void;
    onSelectTextOverlay?: (id: string | null) => void;
    onSelectCaption?: (id: string | null) => void;
    onMoveCaption?: (id: string, y: number) => void;
  }) => {
    canvas.onSelectTextOverlay = props.onSelectTextOverlay;
    canvas.onSelectCaption = props.onSelectCaption;
    canvas.onMoveCaption = props.onMoveCaption;
    canvas.selectedOverlayId = props.selectedOverlayId;
    canvas.selectedCaptionId = props.selectedCaptionId;
    const emptyFrame = props.timeline.tracks.find((track) => track.kind === 'video');
    canvas.onSelectFrame = () => props.onSelect?.({ trackId: emptyFrame?.id ?? 'missing', clipId: null });
    return (
      <div data-testid="preview">
        {(props.timeline.textOverlays ?? []).map((overlay) => (
          <button key={overlay.id} type="button" onClick={() => props.onSelectTextOverlay?.(overlay.id)}>
            {`overlay:${overlay.text}`}
          </button>
        ))}
        {(props.timeline.captions ?? []).map((caption) => (
          <button key={caption.id} type="button" onClick={() => props.onSelectCaption?.(caption.id)}>
            {`caption:${caption.text}`}
          </button>
        ))}
      </div>
    );
  },
}));

function seedTimeline(overrides: Partial<CompositionTimeline> = {}): CompositionTimeline {
  const timeline = createDefaultTimeline();
  timeline.textOverlays = [{
    id: 'text-1',
    startMs: 0,
    endMs: 60_000,
    text: 'Hello world',
    x: 0.5,
    y: 0.5,
    fontSize: 40,
    fontFamily: 'Inter, sans-serif',
    color: '#ffffff',
    backgroundColor: 'transparent',
    fontWeight: 'bold',
    align: 'center',
    opacity: 1,
  }];
  timeline.captions = [{
    id: 'cap-1',
    startMs: 0,
    endMs: 60_000,
    text: 'Spoken words',
    style: { y: 0.85, fontSize: 32, color: '#ffffff' },
  }];
  return { ...timeline, ...overrides };
}

async function renderEditor(timeline: CompositionTimeline, id = 'local-layers') {
  const project: LocalProject = {
    id,
    name: 'Text layers',
    timeline,
    media: [],
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
  storage.getLocalProject.mockResolvedValue(project);
  const utils = render(<VideoEditor projectId={id} projectTitle="Text layers" guestMode />);
  // Flush the load effect.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return utils;
}

/** The rail is still rendered (it is the only explicit way in), but tapping a
 *  text layer must open its editor with no extra step — no rail tool owns the
 *  Clip panel. */
function expectRailHasNoClipTool() {
  const labels = Array.from(document.querySelectorAll('[aria-label="Editor tools"] button'))
    .map((button) => button.getAttribute('title'));
  expect(labels).not.toContain('Clip');
}

describe('VideoEditor text + caption layers', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    canvas.onSelectTextOverlay = undefined;
    canvas.onSelectCaption = undefined;
    canvas.selectedOverlayId = undefined;
    canvas.selectedCaptionId = undefined;
    canvas.onMoveCaption = undefined;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('selecting a text overlay on the canvas opens its editor in the Clip panel', async () => {
    const timeline = seedTimeline();
    await renderEditor(timeline);

    // Pointer hit-testing on the canvas is wired in both directions…
    expect(canvas.onSelectTextOverlay).toBeTypeOf('function');
    // …and nothing has been selected yet, so no editor is showing.
    expect(screen.queryByRole('textbox', { name: 'Text overlay text' })).not.toBeInTheDocument();
    expect(screen.getByTestId('inspector')).toHaveAttribute('inert');
    expectRailHasNoClipTool();

    fireEvent.click(within(screen.getByTestId('preview')).getByText('overlay:Hello world'));

    // Tapping the layer alone populates and reveals its editor.
    expect(canvas.selectedOverlayId).toBe('text-1');
    expect(screen.getByTestId('inspector')).not.toHaveAttribute('inert');
    expect(screen.getByRole('textbox', { name: 'Text overlay text' })).toHaveValue('Hello world');
  });

  it('edits a text overlay through the Clip panel (the previously dead callbacks)', async () => {
    const timeline = seedTimeline();
    await renderEditor(timeline);

    fireEvent.click(within(screen.getByTestId('preview')).getByText('overlay:Hello world'));
    const textarea = screen.getByRole('textbox', { name: 'Text overlay text' });
    fireEvent.change(textarea, { target: { value: 'Edited headline' } });

    // The canvas received the new text, i.e. the patch reached the timeline.
    expect(within(screen.getByTestId('preview')).getByText('overlay:Edited headline')).toBeInTheDocument();
    expect(canvas.selectedOverlayId).toBe('text-1');
  });

  it('moves a caption from the canvas and keeps the selection in sync', async () => {
    const timeline = seedTimeline();
    await renderEditor(timeline);

    fireEvent.click(within(screen.getByTestId('preview')).getByText('caption:Spoken words'));
    expect(canvas.selectedCaptionId).toBe('cap-1');
    expect(screen.getByRole('textbox', { name: 'Caption text' })).toHaveValue('Spoken words');

    // Dragging on the canvas must actually move the caption (the audit's dead
    // `onMoveCaption` branch).
    act(() => { canvas.onMoveCaption?.('cap-1', 0.5); });
    const slider = screen.getByRole('slider', { name: 'Caption vertical position' });
    expect(slider).toHaveValue('0.5');
  });

  it('deletes a caption and clears the selection', async () => {
    const timeline = seedTimeline();
    await renderEditor(timeline);

    fireEvent.click(within(screen.getByTestId('preview')).getByText('caption:Spoken words'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete caption' }));

    expect(screen.queryByRole('textbox', { name: 'Caption text' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('preview')).queryByText('caption:Spoken words')).not.toBeInTheDocument();
    expect(canvas.selectedCaptionId).toBeNull();
  });

  it('a frame selection replaces a text-layer selection (one panel, one target)', async () => {
    const timeline = seedTimeline();
    await renderEditor(timeline);

    fireEvent.click(within(screen.getByTestId('preview')).getByText('overlay:Hello world'));
    expect(screen.getByRole('textbox', { name: 'Text overlay text' })).toBeInTheDocument();

    // Tapping an empty frame afterwards reports a frame selection, which must
    // supersede the text layer (both used to live in the same panel).
    act(() => { canvas.onSelectFrame?.(); });
    expect(screen.queryByRole('textbox', { name: 'Text overlay text' })).not.toBeInTheDocument();
    expect(canvas.selectedOverlayId).toBeNull();
  });
});

describe('VideoEditor error overlay', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders a dismissible alert when the composition cannot be loaded', async () => {
    const id = 'local-load-failure';
    storage.getLocalProject.mockRejectedValue(new Error('Could not load project'));
    render(<VideoEditor projectId={id} projectTitle="Broken" guestMode />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load project');
    expect(alert).toHaveAttribute('aria-live', 'assertive');

    // Dismissible: the button closes it…
    const dismiss = screen.getByRole('button', { name: 'Dismiss error' });
    expect(dismiss).toHaveFocus();
    fireEvent.click(dismiss);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('closes the alert with Escape', async () => {
    const id = 'local-load-failure-esc';
    storage.getLocalProject.mockRejectedValue(new Error('Could not load project'));
    render(<VideoEditor projectId={id} projectTitle="Broken" guestMode />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load project');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the alert while a modal owns Escape', async () => {
    const id = 'local-load-failure-modal';
    storage.getLocalProject.mockRejectedValue(new Error('Could not load project'));
    render(<VideoEditor projectId={id} projectTitle="Broken" guestMode />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load project');

    // A dialog on top gets Escape first; dismissing the editor alert from under
    // it would close the wrong thing.
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    try {
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByRole('alert')).toBeInTheDocument();
    } finally {
      modal.remove();
    }
  });
});
