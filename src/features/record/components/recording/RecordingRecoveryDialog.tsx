'use client';

import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import type { RecordingChunkSessionMeta } from '@/features/record/lib/chunk-store';

interface RecordingRecoveryDialogProps {
  isOpen: boolean;
  session: RecordingChunkSessionMeta | null;
  busy?: boolean;
  onResume: () => void;
  onRecover: () => void;
  onDiscard: () => void;
  onStartNew: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Interrupted-take decision, not an automatic adoption. A crash copy is the
 * only remaining copy of the take, so writing it to the library or deleting it
 * must be the creator's explicit choice.
 */
export function RecordingRecoveryDialog({
  isOpen,
  session,
  busy = false,
  onResume,
  onRecover,
  onDiscard,
  onStartNew,
}: RecordingRecoveryDialogProps) {
  const seconds = Math.max(0, Math.round((session?.activeMs ?? 0) / 1000));
  return (
    <Modal
      isOpen={isOpen}
      onClose={onStartNew}
      title="Recover your last take?"
      maxWidth="max-w-md"
      role="alertdialog"
    >
      <p className="text-sm leading-relaxed text-text-secondary">
        Recording stopped unexpectedly. The captured part is still on this device
        {session ? ` (${seconds}s, ${formatBytes(session.totalBytes)})` : ''}.
      </p>
      <div className="mt-4 flex flex-col gap-2">
        <Button variant="primary" size="md" onClick={onRecover} disabled={busy} data-modal-initial-focus>
          {busy ? 'Recovering…' : 'Recover & review'}
        </Button>
        <Button
          variant="secondary"
          size="md"
          onClick={onResume}
          disabled
          title="A take can only resume in the tab where it was recording."
        >
          Resume recording
        </Button>
        <Button variant="secondary" size="md" onClick={onStartNew} disabled={busy}>
          Start new recording
        </Button>
        <Button variant="destructive" size="md" onClick={onDiscard} disabled={busy}>
          Discard recovered take
        </Button>
      </div>
      <p className="mt-3 text-xs text-text-muted">
        Resume is unavailable after a reload because the original capture stream is gone.
      </p>
    </Modal>
  );
}
