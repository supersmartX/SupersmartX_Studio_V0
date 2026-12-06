'use client';

import { useState, useEffect, useCallback, useRef, memo } from 'react';
import { getAllRecordings, deleteRecording, renameRecording, type StoredRecording } from '@/lib/recording-store';
import { getAllLocalExports, deleteLocalExport, LOCAL_EXPORTS_CHANGED_EVENT, type LocalExport } from '@/lib/local-exports-store';
import { formatTime, formatRelativeTime, formatDate, formatFileSize, formatQualityLabel, formatRecordingFormat, exportStatusLabel, platformDisplayName } from '@/utils/format';
import { isCreatorPlan } from '@/lib/entitlements';
import { setPendingDownload, stashPendingDownloadExportId } from '@/lib/auth-guard';
import { useDismissOnOutsideClick } from '@/hooks/useDismissOnOutsideClick';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { PlatformPreviewSwitcher } from '@/components/studio/PlatformPreviewSwitcher';
import { LAUNCH_PLATFORM_PRESETS } from '@/constants';
import type { PlanType } from '@/types/db';
import type { PlatformId } from '@/types';
import { ArrowLeftIcon, CameraIcon, DownloadIcon, PlayIcon, SettingsIcon } from '@/components/icons';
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
  /**
   * Platform preview state is owned by the Studio, not by this panel: an
   * existing recording and a freshly recorded one must share one selection, and
   * the panel must not grow a second selector of its own.
   */
  previewPlatformId?: PlatformId;
  onPreviewPlatformChange?: (id: PlatformId) => void;
  isPlatformLocked?: (id: PlatformId) => boolean;
  onLockedPlatformClick?: (id: PlatformId) => void;
  /** Contextual opening (export flow, post-sign-in resume) lands the user on
   *  this panel from inside the Studio — give them the way back. */
  onBack?: () => void;
  /**
   * Library-page integration: render this group's content flat — no dashboard
   * header, no boxed two-column layout. The Library page owns the tab row and
   * the media-asset grid, so original recordings and saved exports live under
   * the SAME tabs as every other asset type instead of separate boxes.
   * 'all' renders both groups (recordings first, then exports).
   */
  sectionOnly?: 'recordings' | 'exports' | 'all';
  /** Grid vs list arrangement of the flat (Library page) asset surfaces.
   *  The dashboard layout ignores it — it is already a stacked list. */
  viewMode?: ViewMode;
}

export type DownloadOutcome =
  | { kind: 'download'; url: string }
  | { kind: 'reauth' }
  | { kind: 'error'; message: string };

const GENERIC_DOWNLOAD_ERROR = 'Download failed. Please try again.';

// Maps a /api/download response to a UI action. 401 (missing, expired, or
// revoked session) always becomes an explicit re-auth action — never silent,
// never a raw server string.
export function classifyDownloadResponse(status: number, body: { url?: unknown; error?: unknown }): DownloadOutcome {
  if (status === 200 && typeof body.url === 'string' && body.url.length > 0) {
    return { kind: 'download', url: body.url };
  }
  if (status === 401) {
    return { kind: 'reauth' };
  }
  const message = typeof body.error === 'string' && body.error.length > 0 ? body.error : GENERIC_DOWNLOAD_ERROR;
  return { kind: 'error', message };
}

/** Accept only http(s) absolute or same-origin relative URLs from the server.
 *  Rejects data:, blob:, javascript:, protocol-relative, etc. before anything
 *  is assigned to an href or a video src. */
function validateMediaUrl(url: string): string | null {
  if (typeof url !== 'string' || url.length === 0) return null;
  try {
    const parsed = new URL(url, window.location.href);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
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
 * Workflow B — the user opened a recording that already exists.
 *
 * Deliberately NOT a creation surface: there is no script, no camera, no
 * "Record again". What it says is "this is your existing video, pick an export
 * target for it", and the platform row is the SAME `PlatformPreviewSwitcher`
 * the Studio review uses, so changing platform here cannot fork the master —
 * it only moves the export target of the one recording being worked on.
 */
function ExistingRecordingModal({
  recording,
  onClose,
  onExport,
  previewPlatformId,
  onPreviewPlatformChange,
  isPlatformLocked,
  onLockedPlatformClick,
}: {
  recording: StoredRecording;
  onClose: () => void;
  onExport: (recording: StoredRecording) => void;
  previewPlatformId?: PlatformId;
  onPreviewPlatformChange?: (id: PlatformId) => void;
  isPlatformLocked?: (id: PlatformId) => boolean;
  onLockedPlatformClick?: (id: PlatformId) => void;
}) {
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  // Collapsed by default: the current target is stated in words, and the chips
  // appear on request. One selector either way — never two.
  const [isChoosingPlatform, setIsChoosingPlatform] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(recording.blob);
    setSourceUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setSourceUrl(null);
    };
  }, [recording.blob]);

  const selected = LAUNCH_PLATFORM_PRESETS.find((p) => p.id === previewPlatformId);
  const isSelectable = Boolean(onPreviewPlatformChange);

  // No forced aspect class: object-contain preserves 16:9, 9:16, 1:1, 4:5.
  return (
    <Modal isOpen onClose={onClose} title="Existing video" maxWidth="max-w-3xl">
      <video src={sourceUrl || undefined} controls preload="metadata" playsInline className="max-h-[50vh] w-full rounded-lg bg-black object-contain" />
      <p className="mt-3 text-xs text-text-secondary">
        Recorded {formatDate(recording.createdAt)} · {formatTime(recording.duration)} · {recording.width} × {recording.height} · {formatFileSize(recording.blob.size)}
      </p>

      <div className="mt-5 rounded-lg border border-border-subtle bg-elevated/40 p-4">
        <p className="text-sm font-medium text-text-primary">Export this video</p>
        <p className="mt-1 text-xs text-text-secondary">
          Exporting creates a new copy for the chosen platform. Your original recording stays the same.
        </p>

        <p className="mt-3 text-[12px] text-text-secondary">
          {selected ? `Preview as: ${selected.label} · ${selected.sublabel}` : 'Preview as: YouTube · 16:9 landscape'}
        </p>

        {isSelectable && isChoosingPlatform && (
          <div className="-mx-4">
            <PlatformPreviewSwitcher
              label="Preview as"
              selectedPlatformId={previewPlatformId ?? 'youtube-landscape'}
              onSelect={(id) => {
                onPreviewPlatformChange?.(id);
                setIsChoosingPlatform(false);
              }}
              isLocked={isPlatformLocked}
              onLockedClick={onLockedPlatformClick}
            />
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setIsChoosingPlatform((open) => !open)}
            aria-expanded={isChoosingPlatform}
          >
            Change Platform
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => onExport(recording)}
            aria-label={`Export this video${selected ? ` as ${selected.label}` : ''}`}
          >
            <PlayIcon className="h-3.5 w-3.5" /> Export
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function CloudPreviewModal({ url, title, meta, onClose }: { url: string; title: string; meta: string; onClose: () => void }) {
  return (
    <Modal isOpen onClose={onClose} title={title} maxWidth="max-w-3xl" ariaLabel="Export preview">
      <video src={url} controls preload="metadata" playsInline className="max-h-[70vh] w-full rounded-lg bg-black object-contain" />
      <p className="mt-3 text-xs text-text-secondary">{meta}</p>
    </Modal>
  );
}

/** Shared chrome for local + cloud export rows — identical header, meta row
 *  and action slot; the variants only fill title, extra meta and buttons. */
function ExportRowShell({
  title,
  outputWidth,
  outputHeight,
  fileSize,
  createdAt,
  extraMeta,
  actions,
}: {
  title: React.ReactNode;
  outputWidth: number;
  outputHeight: number;
  fileSize: number;
  createdAt: string;
  extraMeta?: React.ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <div className="p-2.5 rounded-lg bg-elevated border border-border-subtle flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-caption font-medium text-text-primary truncate">{title}</span>
        <span className="text-overline text-text-secondary">{outputWidth}×{outputHeight}</span>
      </div>
      <div className="flex items-center gap-2 text-overline text-text-secondary">
        <span>{formatFileSize(fileSize)}</span>
        <span>·</span>
        <span>{formatRelativeTime(createdAt)}</span>
        {extraMeta}
      </div>
      <div className="flex gap-1.5 mt-1 items-center">{actions}</div>
    </div>
  );
}

/**
 * A locally stored export row. One definition for the Creator and Free
 * branches below — the two were verbatim duplicates that drifted apart the
 * moment one of them changed.
 */
const LocalExportRow = memo(function LocalExportRow({
  exp,
  onDownload,
  onAskDelete,
}: {
  exp: LocalExport;
  onDownload: (exp: LocalExport) => void;
  onAskDelete: (id: string) => void;
}) {
  return (
    <ExportRowShell
      title={`${exp.platform} (local)`}
      outputWidth={exp.outputWidth}
      outputHeight={exp.outputHeight}
      fileSize={exp.fileSize}
      createdAt={exp.createdAt}
      actions={
        <>
          <Button size="sm" variant="primary" onClick={() => onDownload(exp)}>Download</Button>
          <Button size="sm" variant="destructive" className="ml-auto" onClick={() => onAskDelete(exp.id)}>Delete</Button>
        </>
      }
    />
  );
});

/**
 * A cloud (Creator library) export row. Same shape as the local row so the
 * two read as one list wherever they render together.
 */
function CloudExportRow({
  exp,
  previewLoading,
  onPreview,
  onDownload,
  onAskDelete,
}: {
  exp: { id: string; platform: string; outputWidth: number; outputHeight: number; fileSize: number; createdAt: string; status: string };
  previewLoading: boolean;
  onPreview: (id: string) => void;
  onDownload: (id: string) => void;
  onAskDelete: (id: string) => void;
}) {
  const quality = formatQualityLabel(exp.outputHeight);
  return (
    <ExportRowShell
      title={<>{platformDisplayName(exp.platform)}{quality ? ` · ${quality}` : ''}</>}
      outputWidth={exp.outputWidth}
      outputHeight={exp.outputHeight}
      fileSize={exp.fileSize}
      createdAt={exp.createdAt}
      extraMeta={
        <>
          <span>·</span>
          <span>{exportStatusLabel(exp.status)}</span>
        </>
      }
      actions={
        <>
          <Button size="sm" variant="secondary" onClick={() => onPreview(exp.id)} disabled={previewLoading}>Preview</Button>
          <Button size="sm" variant="primary" onClick={() => onDownload(exp.id)}>Download</Button>
          <Button size="sm" variant="destructive" className="ml-auto" onClick={() => onAskDelete(exp.id)}>Delete</Button>
        </>
      }
    />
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

/** Small group label used in the flat (Library tab) layout. */
function FlatGroupHeading({ id, title }: { id: string; title: string }) {
  return (
    <h3 id={id} className="mb-3 text-sm font-semibold text-text-primary">
      {title}
    </h3>
  );
}

export function RecordingsPanel({
  onExportRecording,
  isAuthenticated,
  userPlan = 'free',
  refreshKey,
  recordingsKey,
  onAuthRequired,
  previewPlatformId,
  onPreviewPlatformChange,
  isPlatformLocked,
  onLockedPlatformClick,
  onBack,
  sectionOnly,
  viewMode = 'grid',
}: RecordingsPanelProps) {
  // Cloud library is a Creator entitlement — Free is local-first.
  const canUseCloudLibrary = isCreatorPlan(userPlan);
  const [recordings, setRecordings] = useState<StoredRecording[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');

  // Cloud + local exports
  const [cloudExports, setCloudExports] = useState<Array<{ id: string; r2Key: string; platform: string; outputWidth: number; outputHeight: number; fileSize: number; createdAt: string; status: string }>>([]);
  const [localExports, setLocalExports] = useState<LocalExport[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  // Keyed per operation: a delete failure must not wipe the list the way the
  // old single-string error did (`error ? <error> : rows` hid everything).
  type CloudErrorKey = 'load' | 'delete' | 'preview' | 'download';
  const [cloudErrors, setCloudErrors] = useState<Partial<Record<CloudErrorKey, string>>>({});
  const setCloudError = useCallback((key: CloudErrorKey, message: string) => {
    setCloudErrors((prev) => ({ ...prev, [key]: message || undefined }));
  }, []);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewCloudMeta, setPreviewCloudMeta] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRecording, setPreviewRecording] = useState<StoredRecording | null>(null);
  // Inline confirm for export deletion — deleting an export used to happen on
  // the first stray click while recordings got a confirm step.
  const [confirmDeleteExportKey, setConfirmDeleteExportKey] = useState<string | null>(null);

  // Monotonic sequence guards: overlapping loads (mount + recordingsKey /
  // refreshKey races, fast reopen) must never let a stale response overwrite
  // a newer one.
  const recordingsLoadSeqRef = useRef(0);
  const cloudLoadSeqRef = useRef(0);
  const localLoadSeqRef = useRef(0);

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

  const loadCloudExports = useCallback(async () => {
    if (!isAuthenticated) { setCloudExports([]); return; }
    const seq = ++cloudLoadSeqRef.current;
    setCloudLoading(true); setCloudError('load', '');
    try {
      const res = await fetch('/api/exports');
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      if (seq !== cloudLoadSeqRef.current) return;
      // The route normally returns { exports: [...] }; a proxy or error page
      // can answer 200 with HTML/JSON of a different shape, and rendering that
      // as a list crashes the whole panel.
      setCloudExports(Array.isArray(data?.exports) ? data.exports : []);
    } catch {
      if (seq !== cloudLoadSeqRef.current) return;
      setCloudError('load', 'Could not load cloud exports');
    } finally {
      if (seq === cloudLoadSeqRef.current) setCloudLoading(false);
    }
  }, [isAuthenticated, setCloudError]);

  const loadLocalExports = useCallback(async () => {
    const seq = ++localLoadSeqRef.current;
    const locals = await getAllLocalExports();
    if (seq !== localLoadSeqRef.current) return;
    setLocalExports(locals);
  }, []);

  useEffect(() => {
    loadCloudExports();
    loadLocalExports();
  }, [loadCloudExports, loadLocalExports, refreshKey]);

  // A Free export is saved from the export dialog while this panel stays
  // mounted underneath it, so the panel must listen for the store's write
  // instead of relying on a remount to see the row it just created.
  useEffect(() => {
    const refreshLocalExports = () => { void loadLocalExports(); };
    window.addEventListener(LOCAL_EXPORTS_CHANGED_EVENT, refreshLocalExports);
    return () => window.removeEventListener(LOCAL_EXPORTS_CHANGED_EVENT, refreshLocalExports);
  }, [loadLocalExports]);

  const handleDeleteCloud = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/exports/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setCloudExports(prev => prev.filter(e => e.id !== id));
      } else {
        // Never fail silently — the row stays and the user must learn why.
        setCloudError('delete', 'Could not delete this export. Please try again.');
      }
    } catch {
      setCloudError('delete', 'Could not delete this export. Please try again.');
    } finally {
      setConfirmDeleteExportKey(null);
    }
  }, [setCloudError]);

  const handleDeleteLocal = useCallback(async (id: string) => {
    try {
      await deleteLocalExport(id);
      setLocalExports(prev => prev.filter(e => e.id !== id));
    } catch {
      setCloudError('delete', 'Could not delete this export. Please try again.');
    } finally {
      setConfirmDeleteExportKey(null);
    }
  }, [setCloudError]);

  const handlePreviewCloud = useCallback(async (id: string) => {
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/exports/${id}/preview`);
      if (!res.ok) throw new Error('Preview failed');
      const data = await res.json();
      const safeUrl = validateMediaUrl(data.url);
      if (!safeUrl) throw new Error('Preview failed');
      const exp = cloudExports.find((e) => e.id === id);
      setPreviewCloudMeta(
        exp
          ? `${platformDisplayName(exp.platform)} · ${exp.outputWidth} × ${exp.outputHeight} · ${formatFileSize(exp.fileSize)}`
          : '',
      );
      setPreviewUrl(safeUrl);
    } catch { setCloudError('preview', 'Preview failed'); }
    finally { setPreviewLoading(false); }
  }, [cloudExports, setCloudError]);

  const handleDownloadCloud = useCallback(async (id: string) => {
    setCloudError('download', '');
    try {
      const res = await fetch(`/api/download?exportId=${encodeURIComponent(id)}`);
      const data = await res.json().catch(() => ({}));
      const outcome = classifyDownloadResponse(res.status, data);
      if (outcome.kind === 'download') {
        const safeUrl = validateMediaUrl(outcome.url);
        if (!safeUrl) {
          setCloudError('download', GENERIC_DOWNLOAD_ERROR);
          return;
        }
        const a = document.createElement('a');
        a.href = safeUrl;
        a.download = '';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
      if (outcome.kind === 'reauth') {
        setCloudError('download', 'Your session expired. Sign in again to download.');
        // Resume the download after login (closure for credentials logins,
        // sessionStorage intent for OAuth reloads — see studio page).
        setPendingDownload(() => { void handleDownloadCloud(id); });
        stashPendingDownloadExportId(id);
        onAuthRequired?.();
        return;
      }
      setCloudError('download', outcome.message);
    } catch {
      setCloudError('download', 'Download failed. Please try again.');
    }
  }, [onAuthRequired, setCloudError]);

  const handleDownloadLocal = useCallback((exp: LocalExport) => {
    const url = URL.createObjectURL(exp.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exp.platform}-${exp.outputWidth}x${exp.outputHeight}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Defer revoke until the browser has started fetching the blob —
    // synchronous revoke can abort the download and orphan in-flight blob GETs.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, []);

  // Stable callback so the memoized LocalExportRow can actually short-circuit.
  const askDeleteLocalExport = useCallback((id: string) => setConfirmDeleteExportKey(`local:${id}`), []);

  const renderLocalRow = (exp: LocalExport) => (
    <LocalExportRow
      key={exp.id}
      exp={exp}
      onDownload={handleDownloadLocal}
      onAskDelete={askDeleteLocalExport}
    />
  );

  // --- Shared bodies -------------------------------------------------------
  // The dashboard (Studio) renders these inside the boxed two-column layout;
  // the flat mode (Library tabs) renders them full-width in card grids, so
  // recordings and exports use the same arrangement as every other asset type.

  // Dismissible error banner: failures render ABOVE the rows instead of
  // replacing them, so a transient delete/preview/download error can never
  // hide the list itself.
  const activeCloudErrors = (['load', 'delete', 'preview', 'download'] as const)
    .map((key) => ({ key, message: cloudErrors[key] }))
    .filter((e): e is { key: CloudErrorKey; message: string } => Boolean(e.message));

  const errorBanner = (errors: Array<{ key: string; message: string }>, onDismiss: (key: string) => void) =>
    errors.length > 0 ? (
      <div role="alert" className="flex flex-col gap-1 rounded-lg border border-recording/30 bg-recording/10 p-2.5 text-[12px] text-recording">
        {errors.map(({ key, message }) => (
          <div key={key} className="flex items-center justify-between gap-2">
            <span>{message}</span>
            <button
              type="button"
              aria-label={`Dismiss ${key} error`}
              onClick={() => onDismiss(key)}
              className="shrink-0 rounded px-1 text-recording/70 hover:text-recording"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    ) : null;

  const cloudErrorBanner = errorBanner(activeCloudErrors, (key) => setCloudError(key as CloudErrorKey, ''));

  // Recordings sit in the same responsive grid as media assets in the flat
  // layout; the dashboard keeps its stacked list inside its box.
  const recordingsGridClass = sectionOnly
    ? viewMode === 'list'
      ? 'flex flex-col gap-3'
      : 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'
    : 'flex flex-col gap-2';
  const exportRowsClass = sectionOnly
    ? viewMode === 'list'
      ? 'flex flex-col gap-3'
      : 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'
    : 'flex flex-col gap-3';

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
      {errorBanner(deleteError ? [{ key: 'delete', message: deleteError }] : [], () => setDeleteError(''))}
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

  const cloudRows = cloudExports.map((exp) => (
    <CloudExportRow
      key={exp.id}
      exp={exp}
      previewLoading={previewLoading}
      onPreview={handlePreviewCloud}
      onDownload={handleDownloadCloud}
      onAskDelete={(id) => setConfirmDeleteExportKey(`cloud:${id}`)}
    />
  ));
  const localRows = localExports.map(renderLocalRow);

  const exportsBody = isAuthenticated && canUseCloudLibrary ? (
    <>
      {cloudErrorBanner}
      {cloudLoading ? (
        <div className={exportRowsClass} role="status" aria-label="Loading cloud exports">
          {[1, 2].map((i) => (
            <div key={i} className="p-2.5 rounded-lg bg-elevated/50 border border-border-subtle animate-pulse">
              <div className="h-3 w-32 bg-border-subtle rounded" />
              <div className="h-2.5 w-40 bg-border-subtle rounded mt-2" />
              <div className="flex gap-1.5 mt-3">
                <div className="h-7 w-16 bg-border-subtle rounded" />
                <div className="h-7 w-20 bg-border-subtle rounded" />
                <div className="h-7 w-16 bg-border-subtle rounded ml-auto" />
              </div>
            </div>
          ))}
        </div>
      ) : cloudExports.length === 0 ? (
        <SectionEmptyState title="No cloud exports yet." description="Export a recording and your finished video will appear here." />
      ) : (
        <div className={exportRowsClass}>{cloudRows}</div>
      )}
      {localRows.length > 0 && <div className={exportRowsClass}>{localRows}</div>}
    </>
  ) : localExports.length === 0 ? (
    <>
      {/* Local deletion failures report through the same keyed state as cloud
          deletions, so the banner must render here too — the local-only
          (Free/guest) view is where those deletions actually happen. */}
      {cloudErrorBanner}
      <SectionEmptyState
        title="No saved exports yet"
        description="Export a recording and your finished video will appear here for download."
      />
    </>
  ) : (
    <>
      {cloudErrorBanner}
      <div className={exportRowsClass}>{localRows}</div>
    </>
  );

  // Centered preview modals (recordings + cloud exports) and the two confirm
  // dialogs are shared by both layouts.
  const overlays = (
    <>
      {previewRecording && (
        <ExistingRecordingModal
          recording={previewRecording}
          onClose={() => setPreviewRecording(null)}
          onExport={(recording) => {
            setPreviewRecording(null);
            onExportRecording?.(recording);
          }}
          previewPlatformId={previewPlatformId}
          onPreviewPlatformChange={onPreviewPlatformChange}
          isPlatformLocked={isPlatformLocked}
          onLockedPlatformClick={onLockedPlatformClick}
        />
      )}
      {previewUrl && (
        <CloudPreviewModal
          url={previewUrl}
          title="Export preview"
          meta={previewCloudMeta}
          onClose={() => { setPreviewUrl(null); setPreviewCloudMeta(''); }}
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

      <ConfirmDialog
        isOpen={confirmDeleteExportKey !== null}
        title="Delete this export?"
        message="The exported file will be removed. The recording itself stays in your library."
        confirmLabel="Delete export"
        onConfirm={() => {
          const key = confirmDeleteExportKey;
          setConfirmDeleteExportKey(null);
          if (!key) return;
          const id = key.slice(key.indexOf(':') + 1);
          if (key.startsWith('cloud:')) void handleDeleteCloud(id);
          else void handleDeleteLocal(id);
        }}
        onCancel={() => setConfirmDeleteExportKey(null)}
      />
    </>
  );

  // --- Flat layout (Library page tabs) -------------------------------------
  // No dashboard header and no boxed columns: the requested group renders as
  // plain content under the page's own tab. Group labels appear only when both
  // groups share one tab ('all'), where they are the only orientation cue.
  if (sectionOnly) {
    const showRecordings = sectionOnly !== 'exports';
    const showExports = sectionOnly !== 'recordings';
    const showLabels = showRecordings && showExports;

    return (
      <div className="flex flex-col gap-6">
        {showRecordings && (
          <div {...(showLabels ? { 'aria-labelledby': 'library-originals-flat-heading' } : {})}>
            {showLabels && <FlatGroupHeading id="library-originals-flat-heading" title="Original recordings" />}
            {recordingsBody}
          </div>
        )}
        {showExports && (
          <div {...(showLabels ? { 'aria-labelledby': 'library-exports-flat-heading' } : {})}>
            {showLabels && <FlatGroupHeading id="library-exports-flat-heading" title="Saved exports" />}
            {exportsBody}
          </div>
        )}
        {overlays}
      </div>
    );
  }

  // --- Dashboard layout (Studio) -------------------------------------------
  return (
    <div className="flex h-full flex-col">
      {/* Header — the page title names the whole dashboard. The two cards below
          carry their own headings and descriptions, so neither half has to be
          inferred from its position in a vertical stack. */}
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
          {/* Only show a count once the list has loaded — "0 recordings"
              during load was a lie the skeleton below immediately contradicted. */}
          {isLoaded && (
            <span className="shrink-0 text-caption text-text-muted">{recordings.length} {recordings.length === 1 ? 'recording' : 'recordings'}</span>
          )}
        </div>
      </div>

      <div className="h-px bg-border-subtle" />

      {/* One dashboard, two equal columns. The grid's default stretch makes
          both cards as tall as the taller one, so the empty state never reads
          as lopsided. Tablets keep two columns; phones collapse to one. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 lg:px-8">
        <div className="grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 md:gap-5">
          <LibrarySection
            id="library-originals-heading"
            icon={<CameraIcon className="h-4 w-4" />}
            title="Original recordings"
            description="Available for 24 hours"
          >
            {recordingsBody}
          </LibrarySection>

          <LibrarySection
            id="library-exports-heading"
            icon={<DownloadIcon className="h-4 w-4" />}
            title="Saved exports"
            description={
              isAuthenticated && canUseCloudLibrary
                ? 'Videos you\'ve exported · Saved in your Creator library'
                : 'Videos you\'ve exported · Saved for 7 days on this device'
            }
          >
            {exportsBody}
          </LibrarySection>
        </div>
      </div>

      {overlays}
    </div>
  );
}
