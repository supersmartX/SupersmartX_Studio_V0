'use client';

import { useTheme } from '@/components/theme/ThemeProvider';
import { Tooltip } from '@/components/ui/Tooltip';

export interface EditorHeaderProps {
  projectTitle: string;
  onProjectTitleChange?: (title: string) => void;
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  exporting: boolean;
  exportStage: string;
  exportProgress: number;
  onExport: () => void;
  onCancelExport: () => void;
}

/**
 * Editor top chrome: breadcrumb + title + save state, the Directing/Advanced
 * mode switch, undo/redo, export, and the quick-add toolbar row.
 */
export function EditorHeader({
  projectTitle,
  onProjectTitleChange,
  dirty,
  saving,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  exporting,
  exportStage,
  exportProgress,
  onExport,
  onCancelExport,
}: EditorHeaderProps) {
  const { resolvedTheme, setTheme } = useTheme();

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  return (
    <header className="shrink-0 border-b border-border-subtle bg-surface/95 backdrop-blur-xl">
      <div className="flex h-[72px] items-center gap-3 px-4 lg:px-7">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <div className="hidden shrink-0 items-center gap-2 border-r border-border-subtle pr-5 sm:flex">
            <img src="/brand/studio/logo/primary/studio-mark-approved-1024.png" alt="" className="h-8 w-8 object-contain" />
            <span className="text-sm font-semibold tracking-tight text-text-primary">SupersmartX Studio</span>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            {onProjectTitleChange ? (
              <input
                value={projectTitle || 'Untitled Project'}
                onChange={(event) => onProjectTitleChange(event.target.value)}
                aria-label="Project name"
                className="min-w-0 max-w-[280px] truncate bg-transparent text-sm font-semibold text-text-primary outline-none sm:text-base"
              />
            ) : <h1 className="truncate text-sm font-semibold text-text-primary sm:text-base">{projectTitle || 'Untitled Project'}</h1>}
            <span className={`hidden shrink-0 items-center gap-1.5 rounded-full bg-hover px-2.5 py-1 text-[11px] sm:inline-flex ${dirty ? 'text-warning' : 'text-success'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${saving || dirty ? 'bg-warning' : 'bg-success'}`} />
              {saving ? 'Saving…' : dirty ? 'Unsaved' : 'Saved'}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Tooltip content="Undo (Ctrl/Cmd+Z)" side="bottom">
            <button onClick={onUndo} disabled={!canUndo} aria-label="Undo" className="hidden h-9 w-9 items-center justify-center rounded-xl bg-hover text-lg text-text-secondary disabled:opacity-30 sm:inline-flex">↶</button>
          </Tooltip>
          <Tooltip content="Redo (Ctrl/Cmd+Shift+Z)" side="bottom">
            <button onClick={onRedo} disabled={!canRedo} aria-label="Redo" className="hidden h-9 w-9 items-center justify-center rounded-xl bg-hover text-lg text-text-secondary disabled:opacity-30 sm:inline-flex">↷</button>
          </Tooltip>
          <Tooltip content={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} side="bottom">
            <button onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme" className="hidden h-9 w-9 items-center justify-center rounded-xl bg-hover text-base text-text-primary sm:inline-flex">{resolvedTheme === 'dark' ? '☾' : '☀'}</button>
          </Tooltip>
          <Tooltip content="Toggle fullscreen" side="bottom">
            <button onClick={toggleFullscreen} aria-label="Toggle fullscreen" className="hidden h-9 w-9 items-center justify-center rounded-xl bg-hover text-base text-text-primary sm:inline-flex">⛶</button>
          </Tooltip>
          {exporting ? (
            <>
              <span className="hidden text-[11px] text-text-muted sm:inline" role="status">{exportStage || 'Exporting'}… {Math.round(exportProgress * 100)}%</span>
              <button onClick={onCancelExport} className="rounded-lg border border-border-default bg-elevated px-2.5 py-1.5 text-xs font-medium">Cancel</button>
            </>
          ) : (
            <button onClick={onExport} className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-accent/30">⇧&nbsp; Export</button>
          )}
        </div>
      </div>
    </header>
  );
}
