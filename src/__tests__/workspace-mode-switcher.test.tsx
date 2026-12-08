import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WorkspaceModeSwitcher } from '@/components/shell/WorkspaceModeSwitcher';

/**
 * The Record/Edit header switcher must never swallow a click: with no
 * project linked, Edit stays clickable and the caller's onEditFallback
 * (create-project-on-demand) runs; without a fallback a disabled Edit is
 * inert; with a project it navigates.
 */

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

describe('WorkspaceModeSwitcher', () => {
  beforeEach(() => {
    push.mockClear();
  });

  it('calls onEditFallback when Edit is clicked with no project linked', () => {
    const onEditFallback = vi.fn();
    render(
      <WorkspaceModeSwitcher
        mode="record"
        recordHref="/studio/record"
        editHref="/studio/record"
        editDisabled
        onEditFallback={onEditFallback}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Beta' }));
    expect(onEditFallback).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it('stays inert when disabled and no fallback exists', () => {
    render(
      <WorkspaceModeSwitcher mode="record" recordHref="/studio/record" editHref="/studio/editor/p1" editDisabled />,
    );
    const edit = screen.getByRole('button', { name: 'Edit — no project linked yet' });
    expect(edit.hasAttribute('disabled')).toBe(true);
  });

  it('navigates to the editor when a project is linked', () => {
    render(
      <WorkspaceModeSwitcher mode="record" recordHref="/studio/record?project=p1" editHref="/studio/editor/p1" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Beta' }));
    expect(push).toHaveBeenCalledWith('/studio/editor/p1');
  });

  it('navigates back to the record workspace from edit mode', () => {
    render(
      <WorkspaceModeSwitcher mode="edit" recordHref="/studio/record?project=p1" editHref="/studio/editor/p1" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    expect(push).toHaveBeenCalledWith('/studio/record?project=p1');
  });

  it('marks the Edit segment as Beta and leaves Record plain', () => {
    render(
      <WorkspaceModeSwitcher mode="record" recordHref="/studio/record" editHref="/studio/editor/p1" />,
    );
    const edit = screen.getByTestId('segmented-option-edit');
    expect(edit.textContent).toContain('Beta');
    expect(screen.getByTestId('segmented-option-record').textContent).not.toContain('Beta');
    // The tag is part of what the button announces, not visual decoration.
    expect(edit.getAttribute('aria-label')).toBe('Edit Beta');
  });
});
