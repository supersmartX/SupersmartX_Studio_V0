'use client';

import { useState, useEffect, useCallback, useRef, memo } from 'react';
import { getAllRecordings, deleteRecording, renameRecording, type StoredRecording } from '@/lib/recording-store';
import { formatTime, formatDate, formatFileSize, formatRecordingFormat } from '@/lib/utils/format';
import { useDismissOnOutsideClick } from '@/hooks/useDismissOnOutsideClick';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { ArrowLeftIcon, CameraIcon, PlayIcon, SettingsIcon } from '@/components/icons';
import type { PlanType } from '@/types/db';
import type { ViewMode } from '@/components/ui/ViewToggle';

interface RecordingsPanelProps {
  onExportRecording?: (recording: StoredRecording) => void;
  isAuthenticated?: boolean;
  userPlan?: PlanType | 'free';
  refreshKey?: number;
  /** Changes identity each time a recording is finalized, so the list reloads
   *  without the panel having to be unmounted. */
  recordingsKey?: unknown;
  onAuthRequired?: () => void;
  /** Contextual opening (export flow, post-sign-in resume) lands the user on
   *  this panel from inside the Studio — give them the way back. */
  onBack?: () => void;
  /**
   * Library-page integration: render the recordings flat — no dashboard
   * header, no boxed two-column layout. The Library page owns the tab row and
   * the media-asset grid.
   */
  sectionOnly?: 'recordings' | 'all';
  /** Grid vs list arrangement of the flat (Library page) asset surfaces.
   *  The dashboard layout ignores it — it is already a stacked list. */
  viewMode?: ViewMode;
}

function RecordingThumbnail({ recording }: { recording: StoredRecording }) {
  const [hasError, setHasError] = useState(false);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(recording.blob);
    setSourceUrl(url);
    setHasError(false);
    return () => {
      URL.revokeObjectURL(url);
      setSourceUrl(null);
    };
  }, [recording.blob]);

  return (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-surface border border-border-subtle">
      {!hasError ? (
        <video
          src={sourceUrl || undefined}
          muted
          playsInline
          preload="metadata"
          onError={() => setHasError(true)}
          className="h-full w-full object-cover"
          aria-label={`Preview thumbnail for ${recording.name || 'video recording'}`}
        />
      ) : (
        <div className="flex h-full items-center justify-center text-text-muted" aria-label="Video thumbnail unavailable">
          <PlayIcon className="h-8 w-8 opacity-50" />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
      <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white">
        {formatTime(recording.duration)}
      </span>
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/20">
          <PlayIcon className="h-5 w-5" />
        </span>
      </span>
    </div>
  );
}

/**
 * Preview is a non-blocking, read-only look at an existing take. Export is a
 * separate one-click action on the card that opens the export sheet directly —
 * preview never stands between the user and an export.
 */
function ExistingRecordingModal({
  recording,
  onClose,
  onExport,
}: {
  recording: StoredRecording;
  onClose: () => void;
  onExport?: (recording: StoredRecording) => void;
}) {
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(recording.blob);
    setSourceUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setSourceUrl(null);
    };
  }, [recording.blob]);

  // No forced aspect class: object-contain preserves 16:9, 9:16, 1:1, 4:5.
  return (
    <Modal isOpen onClose={onClose} title="Preview" maxWidth="max-w-3xl">
      <video src={sourceUrl || undefined} controls preload="metadata" playsInline className="max-h-[60vh] w-full rounded-lg bg-black object-contain" />
      <p className="mt-3 text-xs text-text-secondary">
        Recorded {formatDate(recording.createdAt)} · {formatTime(recording.duration)} · {recording.width} × {recording.height} · {formatFileSize(recording.blob.size)}
      </p>
      {onExport && (
        <div className="mt-4 flex justify-end">
          <Button
            size="sm"
            variant="primary"
            onClick={() => onExport(recording)}
            aria-label="Export this video"
          >
            <PlayIcon className="h-3.5 w-3.5" /> Export
          </Button>
        </div>
      )}
    </Modal>
  );
}

/**
 * One original-recording card. Menu, inline rename and the details
 * disclosure are card-local state, so the same card renders unchanged in the
 * Studio dashboard and in the Library's tabbed grid. Deletion still asks
 * through the panel-level ConfirmDialog — the card never deletes directly.
 */
const RecordingCard = memo(function RecordingCard({
  recording,
  onPreview,
  onExport,
  onDeleteRequest,
  onRename,
}: {
  recording: StoredRecording;
  onPreview: (recording: StoredRecording) => void;
  onExport?: (recording: StoredRecording) => void;
  onDeleteRequest: (id: string) => void;
  onRename: (id: string, name: string) => Promise<void> | void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);
  const [showDetails, setShowDetails] = useState(false);

  // Dismiss the card menu on outside click or Escape — never for critical
  // dialogs (this menu only holds safe actions; deletion still confirms).
  useDismissOnOutsideClick(menuRef, menuOpen, () => setMenuOpen(false));

  useEffect(() => {
    if (editing && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editing]);

  const displayName = recording.name || 'Video recording';
  const itemLabel = recording.name || 'video';

  const startRename = (event: React.MouseEvent) => {
    event.stopPropagation();
    editSessionRef.current += 1;
    setEditing(true);
    setEditName(recording.name || `${recording.extension.toUpperCase()} Recording`);
  };

  const cancelRename = () => {
    editSessionRef.current += 1;
    setEditing(false);
    setEditName('');
  };

  const saveRenameInFlightRef = useRef(false);
  // Each open of the editor gets an id; a save's completion only closes the
  // session it was started from. Without this, Escape-during-save followed by
  // a new rename let the first save's `setEditing(false)` close the newer
  // session and clear the text the user had already typed into it.
  const editSessionRef = useRef(0);
  const saveRename = async () => {
    // onBlur and Enter can both fire while the first save is still in flight;
    // the guard keeps renameRecording to exactly one call per edit session.
    if (saveRenameInFlightRef.current) return;
    const trimmed = editName.trim();
    if (!trimmed) { setEditing(false); setEditName(''); return; }
    saveRenameInFlightRef.current = true;
    const session = editSessionRef.current;
    try {
      await onRename(recording.id, trimmed);
      if (editSessionRef.current !== session) return; // a newer session owns the editor now
      setEditing(false);
      setEditName('');
    } catch {
      // Keep the editor open so the user can retry or press Escape to cancel.
    } finally {
      saveRenameInFlightRef.current = false;
    }
  };

  return (
    <div className="group relative overflow-visible rounded-xl border border-border-subtle bg-elevated shadow-sm transition-colors hover:border-border-strong">
      <RecordingThumbnail recording={recording} />
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {editing ? (
              <input
                ref={editInputRef}
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onBlur={() => void saveRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveRename();
                  if (e.key === 'Escape') cancelRename();
                }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[220px] rounded-md border border-accent bg-canvas px-2 py-1 text-sm font-medium text-text-primary outline-none"
                maxLength={50}
              />
            ) : (
              <h3 className="truncate text-sm font-semibold text-text-primary">
                {displayName}
              </h3>
            )}
          </div>
          <div className="relative shrink-0" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((open) => !open)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-lg leading-none text-text-muted hover:bg-elevated hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              aria-label={`More actions for ${itemLabel}`}
              aria-expanded={menuOpen}
            >
              <span aria-hidden="true">•••</span>
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-9 z-20 min-w-40 rounded-lg border border-border-default bg-surface p-1 shadow-xl" role="menu">
                <button onClick={() => { onExport?.(recording); setMenuOpen(false); }} className="block w-full rounded-md px-3 py-2 text-left text-xs text-text-secondary hover:bg-elevated hover:text-text-primary" role="menuitem">Export recording</button>
                <button onClick={(event) => { startRename(event); setMenuOpen(false); }} className="block w-full rounded-md px-3 py-2 text-left text-xs text-text-secondary hover:bg-elevated hover:text-text-primary" role="menuitem">Rename</button>
                <button onClick={() => { setShowDetails((current) => !current); setMenuOpen(false); }} className="block w-full rounded-md px-3 py-2 text-left text-xs text-text-secondary hover:bg-elevated hover:text-text-primary" role="menuitem">Details</button>
                <button onClick={() => { onDeleteRequest(recording.id); setMenuOpen(false); }} className="block w-full rounded-md px-3 py-2 text-left text-xs text-recording hover:bg-red-500/10" role="menuitem">Delete</button>
              </div>
            )}
          </div>
        </div>
        <p className="mt-1 text-xs text-text-secondary">
          Recorded {formatDate(recording.createdAt)}
        </p>
        <p className="mt-0.5 text-xs text-text-secondary">
          {formatTime(recording.duration)} · {recording.width} × {recording.height} · {formatFileSize(recording.blob.size)}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" onClick={() => onPreview(recording)} aria-label={`Preview ${itemLabel}`}>
            <PlayIcon className="h-3.5 w-3.5" /> Preview
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onExport?.(recording)} aria-label={`Export ${itemLabel}`}>
            Export
          </Button>
        </div>
        {showDetails && (
          <div className="mt-3 rounded-md border border-border-subtle bg-elevated/50 p-3 text-overline text-text-secondary">
            <div className="flex items-center gap-1.5 font-medium text-text-primary"><SettingsIcon className="h-3 w-3" /> Recording details</div>
            <p className="mt-1">Format: {formatRecordingFormat(recording.mimeType, recording.extension)}</p>
            <p className="mt-0.5">Sound: {recording.hasAudio ? 'With sound' : 'Silent'}</p>
            <p className="mt-0.5">Saved: On this device · 24 hours</p>
          </div>
        )}
      </div>
    </div>
  );
});

/**
 * One column of the recordings dashboard. Both halves render their header and
 * body frame through this, so the two cards cannot drift apart in icon tile,
 * heading rhythm or internal padding the way two copies of the markup would.
 */
function LibrarySection({
  id,
  icon,
  title,
  description,
  children,
}: {
  id: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col rounded-2xl border border-border-subtle bg-surface shadow-sm"
    >
      <div className="flex items-start gap-3 border-b border-border-subtle px-4 py-3">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent"
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h3 id={id} className="text-body font-semibold text-text-primary">
            {title}
          </h3>
          <p className="mt-0.5 text-caption leading-snug text-text-secondary">{description}</p>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-3 sm:p-4">{children}</div>
    </section>
  );
}

/** Shared empty state for both sections — same weight, same vertical centring. */
function SectionEmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <div className="flex min-h-[168px] flex-1 flex-col items-center justify-center px-4 py-6 text-center">
      <p className="text-body-sm font-medium text-text-primary">{title}</p>
      {description && (
        <p className="mt-1.5 max-w-xs text-caption leading-relaxed text-text-secondary">{description}</p>
      )}
    </div>
  );
}

export function RecordingsPanel({
  onExportRecording,
  recordingsKey,
  onBack,
  sectionOnly,
  viewMode = 'grid',
}: RecordingsPanelProps) {
  const [recordings, setRecordings] = useState<StoredRecording[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [previewRecording, setPreviewRecording] = useState<StoredRecording | null>(null);

  // Monotonic sequence guard: overlapping loads (mount + recordingsKey races,
  // fast reopen) must never let a stale response overwrite a newer one.
  const recordingsLoadSeqRef = useRef(0);

  const loadRecordings = useCallback(async () => {
    const seq = ++recordingsLoadSeqRef.current;
    const all = await getAllRecordings();
    if (seq !== recordingsLoadSeqRef.current) return;
    setRecordings(all);
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    loadRecordings();
    // `recordingsKey` changes every time a take is finalized. Without it this
    // effect only ran on mount, so a take saved while this panel stayed mounted
    // (e.g. stop from the transport bar while the Library tab is open) never
    // appeared in the list until the tab was unmounted and re-entered.
  }, [loadRecordings, recordingsKey]);

  const handleDelete = useCallback(async (id: string) => {
    try {
      await deleteRecording(id);
      setRecordings((prev) => prev.filter((r) => r.id !== id));
    } catch {
      setDeleteError('Could not delete this recording. Please try again.');
    } finally {
      setConfirmDeleteId(null);
    }
  }, []);

  const handleRename = useCallback(async (id: string, name: string) => {
    await renameRecording(id, name);
    setRecordings((prev) => prev.map((r) => r.id === id ? { ...r, name } : r));
  }, []);

  // Recordings sit in the same responsive grid as media assets in the flat
  // layout; the dashboard keeps its stacked list inside its box.
  const recordingsGridClass = sectionOnly
    ? viewMode === 'list'
      ? 'flex flex-col gap-3'
      : 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'
    : 'flex flex-col gap-2';

  const deleteErrorBanner = deleteError ? (
    <div role="alert" className="flex flex-col gap-1 rounded-lg border border-recording/30 bg-recording/10 p-2.5 text-[12px] text-recording">
      <div className="flex items-center justify-between gap-2">
        <span>{deleteError}</span>
        <button
          type="button"
          aria-label="Dismiss delete error"
          onClick={() => setDeleteError('')}
          className="shrink-0 rounded px-1 text-recording/70 hover:text-recording"
        >
          ×
        </button>
      </div>
    </div>
  ) : null;

  const recordingsBody = !isLoaded ? (
    <div className={recordingsGridClass}>
      {[1, 2, 3].map((i) => (
        <div key={i} className="p-3 rounded-lg bg-elevated/50 animate-pulse">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <div className="h-3 w-24 bg-border-subtle rounded" />
                <div className="h-3 w-10 bg-border-subtle rounded" />
              </div>
              <div className="h-2.5 w-36 bg-border-subtle rounded mt-1.5" />
            </div>
          </div>
        </div>
      ))}
    </div>
  ) : (
    <>
      {deleteErrorBanner}
      {recordings.length === 0 ? (
        <SectionEmptyState
          title="No recordings yet"
          description="Your next recording will appear here for 24 hours. Start from New Video when you are ready."
        />
      ) : (
        <div className={recordingsGridClass}>
          {recordings.map((recording) => (
            <RecordingCard
              key={recording.id}
              recording={recording}
              onPreview={setPreviewRecording}
              onExport={onExportRecording}
              onDeleteRequest={setConfirmDeleteId}
              onRename={handleRename}
            />
          ))}
        </div>
      )}
    </>
  );

  // Preview is non-blocking; its Export action is the same one-click handoff
  // the card itself uses, never a second intermediate dialog.
  const overlays = (
    <>
      {previewRecording && (
        <ExistingRecordingModal
          recording={previewRecording}
          onClose={() => setPreviewRecording(null)}
          onExport={onExportRecording ? (recording) => {
            setPreviewRecording(null);
            onExportRecording(recording);
          } : undefined}
        />
      )}

      <ConfirmDialog
        isOpen={confirmDeleteId !== null}
        title="Delete this recording?"
        message="It will be removed from this browser and cannot be undone."
        confirmLabel="Delete recording"
        cancelLabel="Keep recording"
        onConfirm={() => {
          const id = confirmDeleteId;
          setConfirmDeleteId(null);
          if (id) void handleDelete(id);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </>
  );

  // --- Flat layout (Library page) -----------------------------------------
  if (sectionOnly) {
    return (
      <div className="flex flex-col gap-6">
        {sectionOnly === 'all' && (
          <LibrarySection
            id="library-originals-heading"
            icon={<CameraIcon className="h-4 w-4" />}
            title="Original recordings"
            description="Available for 24 hours"
          >
            {recordingsBody}
          </LibrarySection>
        )}
        {sectionOnly === 'recordings' && recordingsBody}
        {overlays}
      </div>
    );
  }

  // --- Dashboard layout (Studio) -------------------------------------------
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-4 pb-3 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between gap-4">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-elevated transition-colors self-center"
              data-testid="recordings-back-to-studio"
            >
              <ArrowLeftIcon className="w-3.5 h-3.5" />
              Back to studio
            </button>
          )}
          <h2 className="text-xl font-semibold tracking-tight text-text-primary">Recordings</h2>
          {isLoaded && (
            <span className="shrink-0 text-caption text-text-muted">{recordings.length} {recordings.length === 1 ? 'recording' : 'recordings'}</span>
          )}
        </div>
      </div>

      <div className="h-px bg-border-subtle" />

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 lg:px-8">
        <LibrarySection
          id="library-originals-heading"
          icon={<CameraIcon className="h-4 w-4" />}
          title="Original recordings"
          description="Available for 24 hours"
        >
          {recordingsBody}
        </LibrarySection>
      </div>

      {overlays}
    </div>
  );
}
