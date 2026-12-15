import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { EditorToolbar } from '@/features/edit/components/EditorToolbar';
import { FramingLayoutBar } from '@/features/edit/components/FramingLayoutBar';

function baseProps() {
  return {
    canUndo: true,
    canRedo: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    exporting: false,
    onExport: vi.fn(),
    onCancelExport: vi.fn(),
  };
}

/**
 * The editor header was reduced to ONE row: the workspace header owns identity,
 * the toolbar owns actions. These tests protect both halves of that decision —
 * no duplicated product branding and the appearance control living in the
 * shared application header rather than in this editor-only action group.
 */
describe('EditorToolbar', () => {
  it('renders one labelled toolbar without repeating product branding', () => {
    render(<EditorToolbar {...baseProps()} />);
    const toolbar = screen.getByRole('toolbar', { name: 'Editor actions' });
    expect(toolbar).toBeInTheDocument();
    expect(toolbar.textContent).not.toMatch(/supersmartx/i);
    expect(screen.queryByTestId('theme-toggle')).not.toBeInTheDocument();
  });

  it('disables history actions that have nothing to do', () => {
    render(<EditorToolbar {...baseProps()} />);
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    expect(undo).toBeEnabled();
    expect(redo).toBeDisabled();
    expect(undo).not.toHaveClass('hidden');
    expect(redo).not.toHaveClass('hidden');
  });

  it('refuses export when there is nothing to render', () => {
    render(<EditorToolbar {...baseProps()} canExport={false} />);
    expect(screen.getByTestId('editor-export')).toBeDisabled();
  });

  it('replaces export with a cancel action while exporting', () => {
    const props = { ...baseProps(), exporting: true };
    render(<EditorToolbar {...props} />);
    expect(screen.queryByTestId('editor-export')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel export' }));
    expect(props.onCancelExport).toHaveBeenCalled();
  });
});

describe('FramingLayoutBar actions', () => {
  it('keeps layouts only and leaves media/inspector actions out', () => {
    render(
      <FramingLayoutBar
        layout="solo"
        framingPadding={0.08}
        onApplyLayout={vi.fn()}
        onSetPadding={vi.fn()}
      />,
    );

    expect(screen.getByRole('group', { name: 'Composition layout' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Canvas aspect ratio' })).toBeNull();
    expect(screen.queryByRole('button', { name: /\+ Add media/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open editor inspector' })).toBeNull();
  });

  it('centers the layout row and its container under the canvas', () => {
    render(
      <FramingLayoutBar
        layout="solo"
        framingPadding={0.08}
        onApplyLayout={vi.fn()}
        onSetPadding={vi.fn()}
      />,
    );

    const row = screen.getByRole('group', { name: 'Composition layout' }).parentElement;
    expect(row).toHaveClass('justify-center');
    expect(row?.parentElement).toHaveClass('mx-auto');
  });

  it('renders canvas ratio labels (Wide · 16:9, etc.)', async () => {
    const { CanvasRatioBar } = await import('@/features/edit/components/FramingLayoutBar');
    render(
      <CanvasRatioBar
        aspectRatio="16:9"
        onChangeAspectRatio={vi.fn()}
      />,
    );
    expect(screen.getByRole('group', { name: 'Canvas aspect ratio' })).toBeInTheDocument();
    expect(screen.getByText(/Wide · 16:9/)).toBeInTheDocument();
    expect(screen.getByText(/Vertical · 9:16/)).toBeInTheDocument();
    expect(screen.getByText(/Square · 1:1/)).toBeInTheDocument();
    expect(screen.getByText(/Portrait · 4:5/)).toBeInTheDocument();
  });
});
