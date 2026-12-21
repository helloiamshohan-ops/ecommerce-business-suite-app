import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Shared portal dropdown menu (v0.3.0 print-menu fix).
 *
 * Menus that live inside scrolling/clipping containers (orders table,
 * CRUD filter bar, modals) must not be absolutely positioned inside
 * them — they clip at the container edge. PortalMenu renders into
 * document.body with position:fixed, flips above the anchor when there
 * is not enough room below, clamps horizontally/vertically into the
 * viewport, and closes on outside click, Escape, scroll or resize.
 * Keyboard: ArrowUp/Down, Home/End move between items; Escape closes
 * and returns focus to the anchor.
 */
export function PortalMenu({ anchorRef, open, onClose, align = 'end', className, ariaLabel, matchAnchorWidth, menuRef: externalRef, children }: {
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  align?: 'start' | 'end';
  className?: string;
  ariaLabel?: string;
  matchAnchorWidth?: boolean;
  menuRef?: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const menuRef = externalRef ?? innerRef;
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; width?: number } | null>(null);

  const place = useCallback(() => {
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const a = anchor.getBoundingClientRect();
    const mw = matchAnchorWidth ? Math.max(menu.offsetWidth, a.width) : menu.offsetWidth;
    const mh = menu.scrollHeight;
    const gap = 7;
    const pad = 8;
    const spaceBelow = window.innerHeight - a.bottom - gap - pad;
    const spaceAbove = a.top - gap - pad;
    const flip = mh > spaceBelow && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, flip ? spaceAbove : spaceBelow);
    const height = Math.min(mh, maxHeight);
    const top = flip ? Math.max(pad, a.top - gap - height) : a.bottom + gap;
    const rawLeft = align === 'end' ? a.right - mw : a.left;
    const left = Math.min(Math.max(pad, rawLeft), Math.max(pad, window.innerWidth - mw - pad));
    setPos({ top, left, maxHeight, width: matchAnchorWidth ? mw : undefined });
  }, [anchorRef, align, matchAnchorWidth]);

  useLayoutEffect(() => { if (open) place(); }, [open, place, children]);

  useEffect(() => {
    if (!open) { setPos(null); return; }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        onClose(); anchorRef.current?.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [role="menuitem"]:not([aria-disabled="true"])') ?? []);
      if (!items.length) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'Home' ? 0
        : e.key === 'End' ? items.length - 1
        : e.key === 'ArrowDown' ? (idx + 1) % items.length
        : (idx - 1 + items.length) % items.length;
      items[next]?.focus();
    };
    const onScrollOrResize = () => place();
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, onClose, anchorRef, place]);

  if (!open) return null;
  return createPortal(
    <div ref={menuRef} role="menu" aria-label={ariaLabel}
      className={`menu portal-menu${className ? ` ${className}` : ''}`}
      style={pos
        ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight, width: pos.width, visibility: 'visible' }
        : { top: -9999, left: -9999, visibility: 'hidden' }}>
      {children}
    </div>,
    document.body,
  );
}
