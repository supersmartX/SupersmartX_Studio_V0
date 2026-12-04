'use client';

import { useRouter } from 'next/navigation';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { CameraIcon, FilmIcon } from '@/components/icons';

export type WorkspaceMode = 'record' | 'edit';

interface WorkspaceModeSwitcherProps {
  mode: WorkspaceMode;
  /** Where the Record mode lives for THIS project (record workspace URL). */
  recordHref: string;
  /** Where the Edit mode lives for THIS project (editor URL). */
  editHref: string;
  /** True when there is no editable project yet (fresh record session). */
  editDisabled?: boolean;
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
}: WorkspaceModeSwitcherProps) {
  const router = useRouter();

  return (
    <SegmentedControl<WorkspaceMode>
      ariaLabel="Workspace mode"
      value={mode}
      onChange={(next) => {
        if (next === mode) return;
        router.push(next === 'record' ? recordHref : editHref);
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
          disabled: editDisabled,
          ariaLabel: editDisabled ? 'Edit — no project linked yet' : 'Edit',
        },
      ]}
    />
  );
}
