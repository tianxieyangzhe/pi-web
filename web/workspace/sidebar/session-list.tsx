import { useRef,useState } from 'react';
import { Archive,ArchiveRestore,LoaderCircle,Trash2 } from 'lucide-react';
import { Button } from '../../components/button';
import { ErrorToast } from '../conversation/error-toast';
import { sessionLabel,sessionActivity } from './session-label';
type Item={purpose:string;id:string;createdAt:string;archived:boolean;organizationETag:string;status:'open'|'closed';lastOpenedAt:string|null;lastUserInput:string|null;previewUnavailable:boolean};
/** Both sidebars project the same organization API; list order still comes from SQL. */
export function SessionList<T extends Item>({items,base,selectedId,isRunning,onSelect,onDelete,deleting,initialLimit}:{initialLimit?:number;items:T[];base:string;selectedId?:string;isRunning:(item:T)=>boolean;onSelect:(item:T)=>void;onDelete:(item:T)=>void;deleting:boolean}){
  const [showArchived,setShowArchived]=useState(false),[showAll,setShowAll]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false),drag=useRef<{id:string;archived:boolean}|null>(null);
  async function change(item:T,body:{archived:boolean}|{beforeId:string|null}){
    if(lock.current||deleting)return;lock.current=true;setBusy(true);setError('');
    try{
      const response=await fetch(`${base}/${encodeURIComponent(item.id)}/organization`,{method:'PATCH',headers:{'content-type':'application/json','if-match':item.organizationETag},body:JSON.stringify(body)});
      const result=await response.json();if(!response.ok)throw Error(result.error?.message??'会话整理失败');
      // Existing shared SSE delivers authoritative ordering and archive state.
    }catch(cause){setError(cause instanceof Error?cause.message:'会话整理失败');}
    finally{lock.current=false;setBusy(false);}
  }
  const descending=[...items].reverse(),archived=descending.filter(item=>item.archived),unarchivedCount=descending.length-archived.length;
  function group(archivedGroup:boolean){
    const rows=descending.filter(item=>!!item.archived===archivedGroup);
    const visibleRows=!archivedGroup&&!showAll&&initialLimit!==undefined?rows.slice(0,initialLimit):rows;
    return <div role="group" aria-label={archivedGroup?'已归档会话':'未归档会话'} onDragOver={event=>{if(drag.current?.archived===archivedGroup&&!busy){event.preventDefault();event.dataTransfer.dropEffect='move';}}} onDrop={event=>{
      if(!drag.current||drag.current.archived!==archivedGroup)return;event.preventDefault();const item=rows.find(row=>row.id===drag.current?.id);drag.current=null;if(item)void change(item,{beforeId:null});
    }}>
      {visibleRows.map((session,index)=>{
        const label=sessionLabel(session),running=isRunning(session),active=selectedId===session.id;
        return <div key={session.id} draggable={!busy&&!deleting&&!!session.organizationETag} onDragStart={event=>{drag.current={id:session.id,archived:archivedGroup};event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',session.id);}} onDragEnd={()=>{drag.current=null;}} onDragOver={event=>{if(drag.current?.archived===archivedGroup&&!busy){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';}}} onDrop={event=>{
          if(!drag.current||drag.current.archived!==archivedGroup)return;event.preventDefault();event.stopPropagation();const item=rows.find(row=>row.id===drag.current?.id);drag.current=null;if(item)void change(item,{beforeId:session.id});
        }} onKeyDown={event=>{
          if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.repeat||!['ArrowUp','ArrowDown'].includes(event.key))return;
          event.preventDefault();if(event.key==='ArrowUp'&&index>0)void change(session,{beforeId:rows[index-1].id});else if(event.key==='ArrowDown'&&index<rows.length-1)void change(session,{beforeId:rows[index+2]?.id??null});
        }} className="grid min-w-0 grid-cols-[minmax(0,1fr)_28px_28px] items-center gap-1" aria-busy={busy}>
          <Button variant="ghost" size="session" className={`project-session-link${active?' active':''}`} title={`${label}\n拖动调整顺序，或按 Alt+↑/↓`} aria-current={active?'page':undefined} onClick={()=>onSelect(session)}>
            {running?<LoaderCircle size={12} className="spin shrink-0 text-sky-700" aria-hidden="true"/>:<span className={`project-session-link__dot project-session-link__dot--${session.status==='open'?'idle':'not_started'}`} aria-hidden="true"/>}
            <span className="min-w-0 flex-1 text-left"><span className="block truncate leading-4">{label}</span><span className="block truncate text-[10px] leading-3 font-normal text-slate-400" title={session.lastOpenedAt?new Date(session.lastOpenedAt).toLocaleString():undefined}>{sessionActivity(session)}</span></span>{running&&<span className="navigation-running-count">运行中</span>}
          </Button>
          <Button variant="ghost" size="icon" type="button" className="nav-icon" title={session.archived?'取消归档':'归档会话'} aria-label={`${session.archived?'取消归档':'归档会话'}：${label}`} disabled={busy||deleting||!session.organizationETag} onClick={()=>void change(session,{archived:!session.archived})}>{session.archived?<ArchiveRestore size={13}/>:<Archive size={13}/>}</Button>
          <Button variant="ghost" size="icon" type="button" className="nav-icon" aria-label={`删除会话：${label}`} title="删除会话" disabled={deleting||busy} onClick={()=>onDelete(session)}><Trash2 size={13}/></Button>
        </div>;
      })}
      {rows.length>0&&<div className="h-2" aria-hidden="true"/>}
    </div>;
  }
  return <><ErrorToast message={error} onDismiss={()=>setError('')}/>{group(false)}{initialLimit!==undefined&&unarchivedCount>initialLimit&&<Button variant="ghost" size="row" type="button" aria-expanded={showAll} onClick={()=>setShowAll(value=>!value)}>{showAll?`收起 · 显示${initialLimit}条`:`显示全部 · ${unarchivedCount}条`}</Button>}{archived.length>0&&<><Button variant="ghost" size="row" type="button" aria-expanded={showArchived} onClick={()=>setShowArchived(value=>!value)}>已归档 · {archived.length}{showArchived?' · 收起':' · 展开'}</Button>{showArchived&&group(true)}</>}</>;
}
