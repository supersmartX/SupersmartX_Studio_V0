'use client';

import { createElement, useLayoutEffect, useMemo } from 'react';
import { useShell } from '@/components/shell/ShellContext';
import { EditorToolbar, type EditorToolbarProps } from '@/components/editor/EditorToolbar';

export interface EditorWorkspaceHeaderProps extends EditorToolbarProps {
  projectTitle: string;
  projectId: string;
  isGuest?: boolean;
  saveStatus: 'saved' | 'saving' | 'unsaved' | 'error';
  onTitleChange?: (title: string) => void;
}

/**
 * Wires the active project into the ONE application workspace header
 * (AppTopBar) instead of rendering a second, editor-owned header row.
 *
 * The header therefore carries: how to leave, WHICH project is open (title,
 * inline-editable), whether it is saved, and what to do next (undo/redo,
 * appearance, export). Product identity is not repeated here — the shell's
 * rail and top bar already own it.
 */
export function EditorWorkspaceHeader({
  projectTitle,
  projectId,
  isGuest = false,
  saveStatus,
  onTitleChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canExport,
  exporting,
  onExport,
  onCancelExport,
}: EditorWorkspaceHeaderProps) {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();
  const title = projectTitle || 'Untitled Project';

  // The toolbar is rebuilt only when one of its inputs actually changes, so a
  // playhead tick or an inspector toggle in the editor does not re-render it.
  const toolbar = useMemo(
    () => createElement(EditorToolbar, { canUndo, canRedo, onUndo, onRedo, canExport, exporting, onExport, onCancelExport }),
    [canUndo, canRedo, onUndo, onRedo, canExport, exporting, onExport, onCancelExport],
  );

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title,
      subtitle: isGuest ? 'On this device' : undefined,
      breadcrumbs: [{ label: 'Projects', href: '/projects' }, { label: title }],
      onTitleChange,
      titleEditLabel: 'Project name',
      saveStatus,
      actions: toolbar,
    });
    // Signing in from the preview editor must come back to THIS project.
    setAuthCallbackUrl(projectId ? `/studio/editor/${projectId}` : '/projects');
  }, [title, isGuest, saveStatus, onTitleChange, toolbar, projectId, setWorkspaceHeader, setAuthCallbackUrl]);

  // Leave the shell clean when the editor unmounts so the next workspace does
  // not inherit this project's header.
  useLayoutEffect(() => () => {
    setWorkspaceHeader(null);
  }, [setWorkspaceHeader]);

  return null;
}
