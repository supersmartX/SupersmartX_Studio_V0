'use client';

import type { RecordingBackupState } from '@/features/record/lib/chunk-store';
import { projectSaveCloudChipLabel, reviewBackupLabel, type ProjectSaveStatus } from '@/lib/studio/project-save';

interface ReviewStatusLineProps {
  /** Real state of the local recovery copy — same source the in-flight RecordingStatusLine uses. */
  backupState: RecordingBackupState;
  /** Real outcome of the project save's cloud portion, if a save happened. */
  projectSaveStatus: ProjectSaveStatus | null;
}

/**
 * IA §3.2 — review-time status pill. The capture-time RecordingStatusLine
 * unmounts when the take finishes, and review used to show NO status at all
 * (its only line, "Saved in this browser", sat in the tray and could lie
 * after a cloud upload). This pill keeps the same honest reporting alive
 * through review: the local recovery state and the cloud save state are
 * shown together, and each only claims what actually happened.
 */
export function ReviewStatusLine({ backupState, projectSaveStatus }: ReviewStatusLineProps) {
  const showBackup = backupState !== 'inactive';
  if (!showBackup && !projectSaveStatus) return null;

  return (
    <div
      className="absolute bottom-2 left-2 sm:bottom-3 sm:left-3 z-20"
      role="status"
      aria-live="off"
    >
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/45 backdrop-blur-md ring-1 ring-ring-faint text-white/65 text-[10px] font-medium">
        {showBackup && <span>{reviewBackupLabel(backupState)}</span>}
        {showBackup && projectSaveStatus && (
          <span aria-hidden="true" className="opacity-30">·</span>
        )}
        {projectSaveStatus && (
          projectSaveStatus.cloud === 'uploaded' ? (
            <span className="flex items-center gap-1">
              <span aria-hidden="true" className="text-emerald-400">✓</span>
              <span>{projectSaveCloudChipLabel('uploaded')}</span>
            </span>
          ) : projectSaveStatus.cloud === 'failed' ? (
            <span className="flex items-center gap-1">
              <span aria-hidden="true" className="text-amber-400">!</span>
              <span>{projectSaveCloudChipLabel('failed')}</span>
            </span>
          ) : (
            <span className="flex items-center gap-1">
              <span aria-hidden="true" className="text-white/40">•</span>
              <span>{projectSaveCloudChipLabel('device-only')}</span>
            </span>
          )
        )}
      </div>
    </div>
  );
}
