import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { Button } from '../../components/button';
import type { ToolCatalogItem } from '../../../src/domain/tool-options';

export function ToolPicker({ items, selected, disabled, error, onToggle }: {
  items: ToolCatalogItem[] | null;
  selected: string[];
  disabled: boolean;
  error: string;
  onToggle: (id: string, checked: boolean) => void;
}) {
  const [position, setPosition] = useState<{ left: number; bottom: number } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const open = Boolean(position) && !disabled;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useId();
  function placeMenu() {
    const anchor = trigger.current?.getBoundingClientRect();
    if (!anchor) return;
    const width = Math.min(288, window.innerWidth * 0.8);
    setPosition({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)), bottom: window.innerHeight - anchor.top + 8 });
  }
  useEffect(() => {
    if (disabled) setPosition(null);
  }, [disabled]);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
    function closeOutside(event: PointerEvent) {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) setPosition(null);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') { setPosition(null); trigger.current?.focus(); }
    }
    function moveMenu(event: Event) {
      if (event.target !== menu.current) placeMenu();
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', moveMenu);
    window.addEventListener('scroll', moveMenu, true);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', moveMenu);
      window.removeEventListener('scroll', moveMenu, true);
    };
  }, [open]);
  return <div className="shrink-0">
    <Button ref={trigger} type="button" variant="ghost" className="reference-picker__trigger" disabled={disabled} aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => open ? setPosition(null) : placeMenu()}>
      工具 <ChevronDown size={12} aria-hidden="true" />
    </Button>
    {open && createPortal(<div id={panel} ref={menu} style={position ?? undefined} role="group" aria-label="本轮工具" className="fixed z-50 max-h-[50vh] w-72 max-w-[80vw] overflow-auto rounded-md border border-slate-200 bg-white p-2 shadow-md">
      {error && <div role="status" className="p-2 text-xs text-red-700">{error}</div>}
      {!items && !error && <div role="status" className="p-2 text-xs text-slate-500">正在读取工具目录</div>}
      {items?.map(item => {
        const checked = selected.includes(item.id);
        const conflict = checked && item.incompatibleWith.some(id => selected.includes(id));
        return <label key={item.id} className="flex items-start gap-2 rounded px-2 py-1.5 text-xs hover:bg-slate-50">
          <input type="checkbox" className="mt-0.5" checked={checked} disabled={!item.available && !checked} onChange={event => onToggle(item.id, event.target.checked)} />
          <span className="min-w-0"><span className="block font-medium">{item.name}</span><span className="line-clamp-2 break-words text-slate-600" title={item.description}>{item.description}</span>
            {item.unavailableReason && <span className="block text-red-700">{item.unavailableReason}</span>}
            {conflict && <span className="block text-red-700">与本轮其他选项不兼容</span>}
          </span>
        </label>;
      })}
    </div>, document.body)}
  </div>;
}
