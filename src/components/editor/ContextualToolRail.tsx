'use client';

import type { ReactNode } from 'react';
import {
  AudioIcon,
  FileTextIcon,
  FilmIcon,
  FontSizeIcon,
  GridIcon,
  SparkleIcon,
} from '@/components/icons';

export type EditorTool = 'media' | 'captions' | 'text' | 'templates' | 'background' | 'audio' | 'stickers';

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
  { id: 'captions', label: 'Captions', icon: <FileTextIcon className="h-4 w-4" /> },
  { id: 'text', label: 'Text', icon: <FontSizeIcon className="h-4 w-4" /> },
  { id: 'templates', label: 'Templates', icon: <GridIcon className="h-4 w-4" /> },
  // Background renders a colour-chip glyph — the tool IS a colour surface.
  {
    id: 'background',
    label: 'Background',
    icon: (
      <span
        aria-hidden="true"
        className="block h-3.5 w-3.5 rounded-[4px] border-2 border-current bg-gradient-to-br from-current to-transparent opacity-80"
      />
    ),
  },
  { id: 'audio', label: 'Audio', icon: <AudioIcon className="h-4 w-4" /> },
  { id: 'stickers', label: 'Stickers', icon: <SparkleIcon className="h-4 w-4" /> },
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
