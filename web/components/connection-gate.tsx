"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { connectionRefreshRequired, subscribeConnectionRefresh } from '../api/connection-state';
import { Button } from './button';

const serverSnapshot = () => false;
export function ConnectionGate({ children }: { children: ReactNode }) {
  const blocked = useSyncExternalStore(subscribeConnectionRefresh, connectionRefreshRequired, serverSnapshot);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // Capture at document level to include portals and already open dialogs.
    // Read the store synchronously, including before React renders the gate.
    const preventInteraction = (event: Event) => {
      if (!connectionRefreshRequired()) return;
      if (event instanceof KeyboardEvent && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (event.composedPath().includes(dialog.current as EventTarget)) return;
      if (event instanceof KeyboardEvent && (event.key === 'F5' || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const events = ['click', 'dblclick', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'submit', 'beforeinput', 'input', 'change', 'paste', 'cut', 'drop', 'dragstart', 'contextmenu', 'wheel', 'touchmove'];
    for (const name of events) document.addEventListener(name, preventInteraction, { capture: true, passive: false });
    return () => { for (const name of events) document.removeEventListener(name, preventInteraction, true); };
  }, []);
  useEffect(() => {
    if (!blocked || !dialog.current) return;
    const element = dialog.current;
    if (!element.open) element.showModal();
    return () => { element.close(); };
  }, [blocked]);
  return <>
    <div className="contents" inert={blocked} aria-hidden={blocked || undefined}>{children}</div>
    {blocked && createPortal(<dialog ref={dialog} aria-labelledby="connection-refresh-title" aria-describedby="connection-refresh-description" onCancel={event => event.preventDefault()} className="m-auto w-[min(26rem,90vw)] rounded-xl border border-slate-200 bg-white p-6 text-slate-700 shadow-xl backdrop:bg-slate-900/40">
      <h2 id="connection-refresh-title" className="text-base font-semibold">连接已断开</h2>
      <p id="connection-refresh-description" className="mt-3 text-sm leading-6 text-slate-500">请刷新页面后继续操作。</p>
      <div className="mt-5 flex justify-end"><Button autoFocus type="button" variant="primary" onClick={() => window.location.reload()}>刷新页面</Button></div>
    </dialog>, document.body)}
  </>;
}
