'use client';

import { useRouter } from 'next/navigation';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { CameraIcon, FilmIcon } from '@/components/icons';
import { useShellOptional } from '@/components/shell/ShellContext';

export type WorkspaceMode = 'record' | 'edit';

interface WorkspaceModeSwitcherProps {
  mode: WorkspaceMode;
  /** Where the Record mode lives for THIS project (record workspace URL). */
  recordHref: string;
  /** Where the Edit mode lives for THIS project (editor URL). */
  editHref: string;
  /** True when there is no editable project yet (fresh record session). */
  editDisabled?: boolean;
  /**
   * Called instead of navigating when Edit is selected but no project is
   * linked yet (e.g. create a project on demand). When provided, Edit is
   * always clickable even without `editHref` pointing at a real editor.
   */
  onEditFallback?: () => void;
}

/**
 * The Record/Edit selector for the shared project workspace header. Both
 * modes are views over the SAME project: switching navigates between the
 * record workspace and the editor for that project, so neither engine is
 * remounted into the other and project identity is preserved.
 */
export function WorkspaceModeSwitcher({
  mode,
  recordHref,
  editHref,
  editDisabled = false,
  onEditFallback,
}: WorkspaceModeSwitcherProps) {
  const router = useRouter();
  const shell = useShellOptional();
  // Switching modes is a route change: it must pass through the editor's
  // unsaved-work guard instead of replacing the page outright.
  const navigate = (href: string) => {
    if (shell) shell.requestNavigation({ href });
    else router.push(href);
  };

  return (
    <SegmentedControl<WorkspaceMode>
      ariaLabel="Workspace mode"
      // Icons only on phones: the labels cost ~80px in a header that also
      // carries the project title, undo/redo and Export at 320–430px.
      compact
      value={mode}
      onChange={(next) => {
        if (next === mode) return;
        if (next === 'edit') {
          // A fallback means Edit is clickable even with no linked project
          // (the caller creates one on demand) — check it before the
          // editDisabled bail-out or the click is silently swallowed.
          if (editDisabled && !onEditFallback) return;
          if (onEditFallback) {
            onEditFallback();
            return;
          }
          navigate(editHref);
          return;
        }
        navigate(recordHref);
      }}
      options={[
        {
          value: 'record',
          label: 'Record',
          icon: <CameraIcon className="h-3.5 w-3.5" />,
        },
        {
          value: 'edit',
          label: 'Edit',
          icon: <FilmIcon className="h-3.5 w-3.5" />,
          // The editor ships as a beta: the tag rides the Edit segment in
          // every workspace (record and editor) so users see the status
          // before they enter.
          badge: 'Beta',
          disabled: editDisabled && !onEditFallback,
          // Only override the name when it must explain a disabled state;
          // otherwise the accessible name is "Edit Beta" (label + badge).
          ariaLabel:
            editDisabled && !onEditFallback
              ? 'Edit — no project linked yet'
              : undefined,
        },
      ]}
    />
  );
}
