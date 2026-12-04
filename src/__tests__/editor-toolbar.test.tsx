import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { EditorToolbar } from '@/components/editor/EditorToolbar';
import { FramingLayoutBar } from '@/components/editor/FramingLayoutBar';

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
  it('exposes accessible add-media and inspector actions', () => {
    const onAddMedia = vi.fn();
    const onOpenInspector = vi.fn();
    render(
      <FramingLayoutBar
        layout="solo"
        aspectRatio="16:9"
        framingPadding={0.08}
        onApplyLayout={vi.fn()}
        onChangeAspectRatio={vi.fn()}
        onSetPadding={vi.fn()}
        onAddMedia={onAddMedia}
        onOpenInspector={onOpenInspector}
        inspectorOpen={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /\+ Add media/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open editor inspector' }));
    expect(onAddMedia).toHaveBeenCalledOnce();
    expect(onOpenInspector).toHaveBeenCalledOnce();
  });
});
