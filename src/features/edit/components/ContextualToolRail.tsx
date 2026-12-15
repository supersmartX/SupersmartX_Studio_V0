'use client';

import type { ReactNode } from 'react';
import { FilmIcon, GridIcon } from '@/components/icons';

/**
 * Editor tools that own an inspector panel. Clip remains a canvas-selection
 * context (opened by selecting a clip), never a rail tool.
 */
export type EditorTool = 'media' | 'brand' | 'templates';

function TemplatesIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <rect x="3" y="3" width="7" height="7" strokeWidth="2" rx="1" />
      <rect x="14" y="3" width="7" height="7" strokeWidth="2" rx="1" />
      <rect x="3" y="14" width="7" height="7" strokeWidth="2" rx="1" />
      <rect x="14" y="14" width="7" height="7" strokeWidth="2" rx="1" />
    </svg>
  );
}

interface ContextualToolRailProps {
  /** Null when the inspector shows a canvas-selection context (e.g. clip
   * properties) that no rail tool owns — no tool is then highlighted. */
  active: EditorTool | null;
  onSelect: (tool: EditorTool) => void;
  /** Vertical = desktop side rail; horizontal = compact inspector header. */
  orientation: 'vertical' | 'horizontal';
  className?: string;
}

const TOOLS: Array<{ id: EditorTool; label: string; icon: ReactNode }> = [
  { id: 'media', label: 'Media', icon: <FilmIcon className="h-4 w-4" /> },
  { id: 'brand', label: 'Brand', icon: <GridIcon className="h-4 w-4" /> },
  { id: 'templates', label: 'Templates', icon: <TemplatesIcon className="h-4 w-4" /> },
];

/**
 * The editor's contextual tool navigation. Selecting a tool opens the
 * matching panel in the WorkspaceInspector — it owns no state of its own and
 * never renders editor controls, so tool selection lives in exactly one
 * place at any viewport width (rail on lg+, compact strip below).
 */
export function ContextualToolRail({ active, onSelect, orientation, className = '' }: ContextualToolRailProps) {
  const vertical = orientation === 'vertical';
  return (
    <nav
      aria-label="Editor tools"
      data-testid="contextual-tool-rail"
      className={[
        vertical ? 'flex w-[76px] shrink-0 flex-col gap-1 border-r border-border-subtle bg-surface p-2' : 'flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      ].join(' ')}
    >
      {TOOLS.map((tool) => {
        const isActive = tool.id === active;
        return (
          <button
            key={tool.id}
            type="button"
            onClick={() => onSelect(tool.id)}
            aria-pressed={isActive}
            title={tool.label}
            className={[
              'inline-flex items-center rounded-xl font-medium transition-colors duration-150',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
              vertical
                ? 'flex-col gap-1 px-1 py-2.5 text-[10px]'
                : 'shrink-0 gap-1.5 px-2.5 py-2 text-[11px]',
              isActive
                ? 'bg-ivory text-ink shadow-sm'
                : 'text-text-secondary hover:bg-hover hover:text-text-primary',
            ].join(' ')}
          >
            {tool.icon}
            <span className={vertical ? 'leading-none' : ''}>{tool.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
