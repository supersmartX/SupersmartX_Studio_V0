'use client';

import { ExportsIcon } from '@/components/icons';
import { Tooltip } from '@/components/ui/Tooltip';

export interface EditorToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Export is refused while there is nothing to render yet. */
  canExport?: boolean;
  exporting: boolean;
  onExport: () => void;
  onCancelExport: () => void;
}

/**
 * The Remix workspace's action cluster, rendered inside the ONE application workspace
 * header (AppTopBar) rather than as a second header row.
 *
 * Deliberately absent: the product mark and product name. Global identity is
 * owned by the application shell (rail / top bar); repeating it inside a
 * workspace consumed editing space and diluted the project's identity. The
 * project title, its save status and navigation live in the same header row.
 */
export function EditorToolbar({ canUndo, canRedo, onUndo, onRedo, canExport = true, exporting, onExport, onCancelExport }: EditorToolbarProps) {
  return (
    <div className="flex items-center gap-1.5" role="toolbar" aria-label="Remix actions">
      {/* Undo/redo are progressive disclosures: with no history to step through
          on a phone they are dead pixels in a row sized for the mode switcher
          and Export. Appearance deliberately stays in the shared application
          header — this group is actions only. */}
      <div className="max-sm:hidden flex items-center gap-1.5">
        <Tooltip content="Undo (Ctrl/Cmd+Z)" side="bottom">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo"
            className="touch-target inline-flex h-8 w-8 items-center justify-center rounded-xl text-base text-text-secondary transition-colors hover:bg-hover hover:text-text-primary disabled:pointer-events-none disabled:opacity-30 sm:h-9 sm:w-9"
          >
            ↶
          </button>
        </Tooltip>
        <Tooltip content="Redo (Ctrl/Cmd+Shift+Z)" side="bottom">
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo"
            className="touch-target inline-flex h-8 w-8 items-center justify-center rounded-xl text-base text-text-secondary transition-colors hover:bg-hover hover:text-text-primary disabled:pointer-events-none disabled:opacity-30 sm:h-9 sm:w-9"
          >
            ↷
          </button>
        </Tooltip>
      </div>
      {exporting ? (
        <button
          type="button"
          onClick={onCancelExport}
          className="rounded-lg border border-border-default bg-elevated px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:text-text-primary"
        >
          Cancel export
        </button>
      ) : (
        <button
          type="button"
          onClick={onExport}
          disabled={!canExport}
          aria-label="Export"
          className="touch-target inline-flex items-center gap-1.5 rounded-xl bg-accent px-2.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 sm:px-4 xl:rounded-lg"
          data-testid="editor-export"
        >
          <ExportsIcon className="h-4 w-4" />
          {/* The icon keeps the action; the word waits until there is room. */}
          <span className="hidden sm:inline">Export</span>
        </button>
      )}
    </div>
  );
}
