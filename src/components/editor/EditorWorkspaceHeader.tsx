'use client';

import { createElement, useLayoutEffect, useMemo } from 'react';
import { useShell } from '@/components/shell/ShellContext';
import { WorkspaceModeSwitcher } from '@/components/shell/WorkspaceModeSwitcher';
import { EditorToolbar, type EditorToolbarProps } from '@/components/editor/EditorToolbar';

export interface EditorWorkspaceHeaderProps extends EditorToolbarProps {
  projectTitle: string;
  projectId: string;
  isGuest?: boolean;
  saveStatus: 'idle' | 'saved' | 'saving' | 'unsaved' | 'offline' | 'error';
  onRetrySave?: () => void;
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
  onRetrySave,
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

  // Same project, two modes: the centred switcher jumps to the record
  // workspace with this project linked, never re-creating or re-targeting it.
  const modeSwitcher = useMemo(
    () => (
      <WorkspaceModeSwitcher
        mode="edit"
        recordHref={`/studio/record?project=${encodeURIComponent(projectId)}`}
        editHref={`/studio/editor/${encodeURIComponent(projectId)}`}
      />
    ),
    [projectId],
  );

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title,
      // The editor is a beta; the badge sits beside the project title in
      // the one shared workspace header.
      titleBadge: 'Beta',
      subtitle: isGuest ? 'On this device' : undefined,
      breadcrumbs: [{ label: 'Studio', href: '/studio' }, { label: title }],
      onTitleChange,
      titleEditLabel: 'Project name',
      saveStatus,
      onRetrySave,
      actions: toolbar,
      center: modeSwitcher,
    });
    // Signing in from the preview editor must come back to THIS project.
    setAuthCallbackUrl(projectId ? `/studio/editor/${projectId}` : '/projects');
  }, [title, isGuest, saveStatus, onRetrySave, onTitleChange, toolbar, modeSwitcher, projectId, setWorkspaceHeader, setAuthCallbackUrl]);

  // Leave the shell clean when the editor unmounts so the next workspace does
  // not inherit this project's header.
  useLayoutEffect(() => () => {
    setWorkspaceHeader(null);
  }, [setWorkspaceHeader]);

  return null;
}
