import { ChevronDown, ChevronRight, FolderKanban, Plus, Settings2 } from 'lucide-react';
import { Button } from '../../components/button';

export function NavigationHeading({ name, expanded, onToggle, onCreate }: {
  name: string;
  expanded: boolean;
  onToggle: () => void;
  onCreate?: () => void;
}) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return <div className="sidebar__label project-navigation__section-heading p-0!">
    <Button type="button" variant="ghost" size="row" aria-expanded={expanded} onClick={onToggle}>
      <Chevron size={14} />{name}
    </Button>
    {onCreate && <Button variant="ghost" size="icon" className="nav-icon" type="button" aria-label={`新建${name}`} title={`新建${name}`} onClick={onCreate}><Plus size={14}/></Button>}
  </div>;
}

export function NavigationRow({ name, expanded, selected, running, onToggle, onCreate, createLabel, disabled, onEdit }: {
  name: string;
  expanded: boolean;
  selected: boolean;
  running: string[] | null | undefined;
  onToggle: () => void;
  onCreate: () => void;
  createLabel: string;
  disabled?: boolean;
  onEdit?: () => void;
}) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return <div className="nav-row gap-0!">
    <Button variant="ghost" size="row" type="button" className={`project-link${selected ? ' active' : ''}`}
      aria-current={selected ? 'page' : undefined} aria-expanded={expanded} onClick={onToggle}>
      <FolderKanban size={15} className="shrink-0" />
      <span className="min-w-0 truncate">{name}</span>
      {running === null ? <span className="navigation-running-count">运行状态不可用</span> : !!running?.length && <span className="navigation-running-count">{running.length} 运行中</span>}
      <Chevron size={14} />
    </Button>
    <Button variant="ghost" size="icon" type="button" className="nav-icon" aria-label={createLabel} title={createLabel} disabled={disabled} onClick={onCreate}><Plus size={13}/></Button>
    {onEdit && <Button variant="ghost" size="icon" type="button" className="nav-icon" aria-label={`编辑 ${name}`} onClick={onEdit}><Settings2 size={13}/></Button>}
  </div>;
}
