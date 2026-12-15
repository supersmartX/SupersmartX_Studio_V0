'use client';

import { useState, useId, useRef, useEffect, type CSSProperties, type ReactNode, type ReactElement, isValidElement, cloneElement } from 'react';
import { createPortal } from 'react-dom';

interface TooltipProps {
  content: string;
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
}

type TooltipSide = NonNullable<TooltipProps['side']>;

function tooltipStyle(rect: DOMRect, side: TooltipSide): CSSProperties {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  switch (side) {
    case 'top':
      return { left: cx, top: rect.top - 8, transform: 'translate(-50%, -100%)' };
    case 'bottom':
      return { left: cx, top: rect.bottom + 8, transform: 'translate(-50%, 0)' };
    case 'left':
      return { left: rect.left - 8, top: cy, transform: 'translate(-100%, -50%)' };
    case 'right':
      return { left: rect.right + 8, top: cy, transform: 'translate(0, -50%)' };
  }
}

export function Tooltip({ content, children, side = 'right' }: TooltipProps) {
  const [isVisible, setIsVisible] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [mounted, setMounted] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const tooltipId = useId();

  // The portaled bubble must not render during SSR or the first client
  // render: the server HTML has no portal target content, so rendering it
  // immediately is a hydration mismatch. Effects run post-hydration only.
  useEffect(() => { setMounted(true); }, []);

  const show = () => {
    setRect(anchorRef.current?.getBoundingClientRect() ?? null);
    setIsVisible(true);
  };
  const hide = () => setIsVisible(false);

  const child = isValidElement(children)
    ? cloneElement(children as ReactElement<{ 'aria-describedby'?: string }>, {
        'aria-describedby': [
          (children as ReactElement<{ 'aria-describedby'?: string }>).props['aria-describedby'],
          tooltipId,
        ]
          .filter(Boolean)
          .join(' '),
      })
    : children;

  // Portaled to <body> and fixed-positioned from the anchor's rect: rendered
  // inline, the (opacity-0) bubble still contributed scrollable overflow to
  // any `overflow-y-auto` ancestor (the collapsed rail), which surfaced as a
  // phantom horizontal scrollbar. In a portal it can neither create nor be
  // clipped by ancestor overflow.
  const bubble = (
    <div
      id={tooltipId}
      className="fixed z-[250] whitespace-nowrap bg-overlay text-text-primary text-xs font-medium px-2 py-1 rounded-md shadow-lg border border-border-subtle pointer-events-none transition-opacity duration-150"
      style={{ ...(rect ? tooltipStyle(rect, side) : { left: -9999, top: 0 }), opacity: isVisible && rect ? 1 : 0 }}
      role="tooltip"
    >
      {content}
    </div>
  );

  return (
    <div
      ref={anchorRef}
      className="relative inline-flex"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {child}
      {mounted && bubble ? createPortal(bubble, document.body) : null}
    </div>
  );
}
