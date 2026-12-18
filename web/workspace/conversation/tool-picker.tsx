import type { ToolCatalogItem } from '../../../src/domain/tool-options';

export function ToolPicker({ items, selected, disabled, error, onToggle }: {
  items: ToolCatalogItem[] | null;
  selected: string[];
  disabled: boolean;
  error: string;
  onToggle: (id: string, checked: boolean) => void;
}) {
  return <div role="group" aria-label="本轮工具" className="space-y-1">
      {error && <div role="status" className="p-2 text-xs text-red-700">{error}</div>}
      {!items && !error && <div role="status" className="p-2 text-xs text-slate-500">正在读取工具目录</div>}
      {items?.map(item => {
        const checked = selected.includes(item.id);
        const conflict = checked && item.incompatibleWith.some(id => selected.includes(id));
        return <label key={item.id} className="flex items-start gap-2 rounded px-2 py-1.5 text-xs hover:bg-slate-50">
          <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled || (!item.available && !checked)} onChange={event => onToggle(item.id, event.target.checked)} />
          <span className="min-w-0"><span className="block font-medium">{item.name}</span><span className="line-clamp-2 break-words text-slate-600" title={item.description}>{item.description}</span>
            {item.unavailableReason && <span className="block text-red-700">{item.unavailableReason}</span>}
            {conflict && <span className="block text-red-700">与本轮其他选项不兼容</span>}
          </span>
        </label>;
      })}
  </div>;
}
