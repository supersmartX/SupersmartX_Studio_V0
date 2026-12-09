'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export type NavigationTarget = { href: string } | { back: true };

interface UnsavedChangesGuard {
  /** Returns true when the guard handled (blocked) the navigation. */
  request: (target: NavigationTarget) => boolean;
  dialog: React.ReactNode;
}

/**
 * One navigation guard for every way out of a dirty editor: link clicks,
 * programmatic navigation, browser back/forward, and tab close/reload.
 *
 * It stays inert until there is real unsaved work, and it owns exactly one
 * dialog, so two exit attempts can never stack two confirmations.
 */
export function useUnsavedChangesGuard(active: boolean): UnsavedChangesGuard {
  const router = useRouter();
  const activeRef = useRef(active);
  activeRef.current = active;
  const leavingRef = useRef(false);
  const [open, setOpen] = useState(false);
  const pendingRef = useRef<NavigationTarget | null>(null);

  const request = useCallback((target: NavigationTarget): boolean => {
    if (!activeRef.current || leavingRef.current) return false;
    pendingRef.current = target;
    setOpen(true);
    return true;
  }, []);

  useEffect(() => {
    if (!active) return;

    // Capture phase: runs before Next's Link handler, so the default
    // navigation never starts and only this dialog decides.
    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]');
      if (!anchor) return;
      if (anchor.hasAttribute('download')) return;
      if ((anchor.getAttribute('target') ?? '').toLowerCase() === '_blank') return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      let url: URL;
      try { url = new URL(href, window.location.href); } catch { return; }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      request({ href: url.pathname + url.search + url.hash });
    };

    // Cancel the browser back/forward move, then ask. Confirming replays the
    // same move with the guard disarmed.
    const handlePopState = () => {
      // Confirming "Leave" replays the move with the guard disarmed.
      if (!activeRef.current || leavingRef.current) return;
      window.history.pushState(window.history.state, '', window.location.href);
      request({ back: true });
    };

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!activeRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };

    document.addEventListener('click', handleClick, true);
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('click', handleClick, true);
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [active, request]);

  const stay = useCallback(() => {
    pendingRef.current = null;
    setOpen(false);
  }, []);

  const leave = useCallback(() => {
    const target = pendingRef.current;
    pendingRef.current = null;
    leavingRef.current = true;
    setOpen(false);
    if (!target) {
      leavingRef.current = false;
      return;
    }
    if ('href' in target) router.push(target.href);
    else window.history.back();
    // history.back() settles in a later task; keep the replay disarmed until
    // that popstate has definitely fired.
    window.setTimeout(() => { leavingRef.current = false; }, 2000);
  }, [router]);

  return {
    request,
    dialog: (
      <ConfirmDialog
        isOpen={open}
        title="Leave without saving?"
        message="This project has changes that have not been saved yet. Leaving now discards them."
        confirmLabel="Leave without saving"
        cancelLabel="Stay"
        onConfirm={leave}
        onCancel={stay}
      />
    ),
  };
}
