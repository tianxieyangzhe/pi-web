import { useIdentity } from '../../auth/login-gate';
import {Button} from '../../components/button';
import {SessionContextContent} from './session-context-content';
import { flushSync } from 'react-dom';
import { InspectionControlsRef } from './inspection-controls';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { SessionTree } from '../../domain/models';
function previewText(content:unknown):string {
  if(typeof content==='string')return content.replace(/\s+/g,' ').trim();
  if(!Array.isArray(content))return '';
  return content.flatMap(part=>part&&typeof part==='object'&&part.type==='text'&&typeof part.text==='string'?[part.text]:[]).join(' ').replace(/\s+/g,' ').trim();
}
function entryPreview(entry:SessionTree['entries'][number]['entry']) {
  const message=entry.message as {role?:string;content?:unknown;toolName?:string;command?:string;stopReason?:string;errorMessage?:string}|undefined;
  if(entry.type==='message'&&message){
    if(message.role==='user'||message.role==='assistant'){
      const blocks:Array<{type?:string;name?:string}>=Array.isArray(message.content)?message.content.filter(part=>part&&typeof part==='object'):[];
      const tools=blocks.filter(block=>block.type==='toolCall').map(block=>block.name||'tool');
      const types=[...new Set(blocks.filter(block=>block.type!=='text').map(block=>block.type==='thinking'?'思考':block.type==='image'?'图片':block.type||'未知内容'))];
      const fallback=message.stopReason==='aborted'?'(aborted)':message.errorMessage?'(error)':tools.length?`工具调用 · ${tools.join('、')}`:types.length?types.join('、'):'(无正文)';
      return {kind:`${message.role}: `,text:previewText(message.content)||fallback,tone:message.role==='user'?'text-sky-700':'text-emerald-700'};
    }
    if(message.role==='toolResult')return {kind:`[${message.toolName||'tool'}]`,text:'',tone:'text-slate-500'};
    if(message.role==='bashExecution')return {kind:'[bash]: ',text:previewText(message.command),tone:'text-slate-500'};
    return {kind:`[${message.role||'message'}]`,text:'',tone:'text-slate-500'};
  }
  switch(entry.type){
    case 'model_change':return {kind:`[model: ${entry.modelId??'unknown'}]`,text:'',tone:'text-slate-500'};
    case 'thinking_level_change':return {kind:`[thinking: ${entry.thinkingLevel??'unknown'}]`,text:'',tone:'text-slate-500'};
    case 'compaction':return {kind:typeof entry.tokensBefore==='number'?`[compaction: ${Math.round(entry.tokensBefore/1000)}k tokens]`:'[compaction]',text:'',tone:'text-sky-700'};
    case 'branch_summary':return {kind:'[branch summary]',text:'',tone:'text-amber-700'};
    case 'custom_message':return {kind:`[${entry.customType??'custom'}]: `,text:previewText(entry.content),tone:'text-slate-500'};
    case 'custom':return {kind:`[custom: ${entry.customType??'unknown'}]`,text:'',tone:'text-slate-500'};
    case 'label':return {kind:`[label: ${entry.label??'(cleared)'}]`,text:'',tone:'text-slate-500'};
    case 'session_info':return {kind:`[title: ${entry.name||'empty'}]`,text:'',tone:'text-slate-500'};
    default:return {kind:`[${entry.type}]`,text:'',tone:'text-slate-500'};
  }
}
export function SessionTreeNavigator({tree,onLocate,onSelect,selected}:{tree:SessionTree;onLocate:(entryId:string)=>void;onSelect:(entryId:string)=>void;selected:string|null}) {
  const [filter,setFilter]=useState<'all'|'user'|'dialogue'>('user');
  const visibleTree=useMemo(()=>{
    if(filter==='all')return tree;
    const all=new Map(tree.entries.map(item=>[item.entry.id,item]));
    const entries=tree.entries.filter(({entry})=>{
      const message=entry.message as {role?:string;content?:unknown;errorMessage?:unknown;stopReason?:string}|undefined;
      if(entry.type!=='message'||!message)return false;
      if(message.role==='user')return true;
      if(filter==='user')return false;
      if(message.role!=='assistant')return false;
      if(message.errorMessage||message.stopReason==='aborted'||previewText(message.content))return true;
      if(!Array.isArray(message.content)||message.content.some(block=>block?.type==='toolCall'))return false;
      return message.content.some(block=>block?.type==='thinking'||block?.type==='image');
    });
    const visible=new Set(entries.map(item=>item.entry.id));
    return {...tree,entries:entries.map(item=>{
      let parent=item.entry.parentId;const seen=new Set([item.entry.id]);
      while(parent&&!visible.has(parent)&&!seen.has(parent)){seen.add(parent);parent=all.get(parent)?.entry.parentId??null;}
      if(parent&&seen.has(parent))parent=null;
      return {...item,entry:{...item.entry,parentId:parent}};
    })};
  },[tree,filter]);
  const {rows,activePath}=useMemo(()=>{
    type Item=SessionTree['entries'][number];
    type Row={item:Item;indent:number;branched:boolean;connector:boolean;last:boolean;gutters:Array<{position:number;show:boolean}>;anomaly:boolean};
    const byId=new Map(tree.entries.map(item=>[item.entry.id,item])),children=new Map<string|null,Item[]>(),activePath=new Set<string>();
    let current=tree.activeLeafId;
    while(current&&!activePath.has(current)){activePath.add(current);current=byId.get(current)?.entry.parentId??null;}
    const visibleById=new Map(visibleTree.entries.map(item=>[item.entry.id,item]));
    for(const item of visibleTree.entries){const parent=visibleById.has(item.entry.parentId??'')?item.entry.parentId:null;const list=children.get(parent)??[];list.push(item);children.set(parent,list);}
    const result:Array<Row&{prefix:string}>=[],visited=new Set<string>();
    const root=(item:Item):Row=>({item,indent:0,branched:false,connector:false,last:true,gutters:[],anomaly:!!item.entry.parentId&&!visibleById.has(item.entry.parentId)});
    const stack=(children.get(null)??[]).map(root).reverse();
    const drain=()=>{while(stack.length){
      const next=stack.pop()!;if(visited.has(next.item.entry.id))continue;visited.add(next.item.entry.id);
      let prefix='';for(let level=0;level<next.indent;level++){
        const gutter=next.gutters.find(value=>value.position===level);
        prefix+=gutter?(gutter.show?'│  ':'   '):next.connector&&level===next.indent-1?(next.last?'└─ ':'├─ '):'   ';
      }
      result.push({...next,prefix});
      const descendants=children.get(next.item.entry.id)??[],branch=descendants.length>1;
      const indent=branch||next.branched&&next.indent>0?next.indent+1:next.indent;
      const gutters=next.connector?[...next.gutters,{position:next.indent-1,show:!next.last}]:next.gutters;
      for(let i=descendants.length-1;i>=0;i--)stack.push({item:descendants[i],indent,branched:branch,connector:branch,last:i===descendants.length-1,gutters,anomaly:false});
    }};
    drain();
    for(const item of visibleTree.entries)if(!visited.has(item.entry.id)){stack.push({...root(item),anomaly:true});drain();}
    return {rows:result,activePath};
  },[tree,visibleTree]);
  const selectedId=selected??tree.activeLeafId;
  const viewport=useRef<HTMLDivElement>(null);
  const [windowRange,setWindowRange]=useState({start:0,end:60});
  const [focusedId,setFocusedId]=useState<string|null>(null);
  const virtual=rows.length>200,rowHeight=32;
  const updateWindow=()=>{const node=viewport.current;if(!node)return;const start=Math.max(0,Math.floor(node.scrollTop/rowHeight)-12),end=Math.min(rows.length,Math.ceil((node.scrollTop+node.clientHeight)/rowHeight)+12);setWindowRange(current=>current.start===start&&current.end===end?current:{start,end});};
  useEffect(()=>{updateWindow();const node=viewport.current;if(!node)return;const observer=new ResizeObserver(updateWindow);observer.observe(node);return()=>observer.disconnect();},[rows]);
  function focusRow(index:number){
    const node=viewport.current;if(!node||index<0||index>=rows.length)return;
    const top=index*rowHeight;if(top<node.scrollTop)node.scrollTop=top;else if(top+rowHeight>node.scrollTop+node.clientHeight)node.scrollTop=top+rowHeight-node.clientHeight;
    updateWindow();setFocusedId(rows[index].item.entry.id);
    requestAnimationFrame(()=>{const target=Array.from(node.querySelectorAll<HTMLButtonElement>('[data-tree-entry-id]')).find(button=>button.dataset.treeEntryId===rows[index].item.entry.id);target?.focus({preventScroll:true});});
  }
  const start=virtual?Math.min(windowRange.start,Math.max(0,rows.length-1)):0,end=virtual?Math.min(rows.length,Math.max(start+1,windowRange.end)):rows.length;
  const visibleIndices=Array.from({length:end-start},(_,i)=>start+i);
  const focusedIndex=focusedId?rows.findIndex(row=>row.item.entry.id===focusedId):-1;
  if(virtual&&focusedIndex>=0&&!visibleIndices.includes(focusedIndex))visibleIndices.push(focusedIndex);
  return <nav aria-label={filter==='all'?'完整会话树':'会话树筛选结果'} className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden font-mono text-xs leading-6">
    <div className="flex shrink-0 flex-wrap gap-1 border-b border-slate-100 bg-white px-4 pt-4 pb-2" role="group" aria-label="会话树筛选">{(['all','user','dialogue'] as const).map(value=><Button key={value} type="button" variant="tab" selected={filter===value} aria-pressed={filter===value} onClick={()=>setFilter(value)}>{value==='all'?'显示全部':value==='user'?'用户输入':'输入/输出'}</Button>)}</div>
    <div ref={viewport} onScroll={virtual?updateWindow:undefined} className="min-h-0 min-w-0 flex-1 overflow-auto px-4 pt-2 pb-4">
    {!rows.length&&<p className="text-slate-500">{tree.entries.length?'当前筛选下没有节点。':'当前会话还没有节点。'}</p>}
    <div style={virtual?{position:"relative",height:rows.length*rowHeight}:undefined}>
    {visibleIndices.map(index=>{
      const {item,prefix,anomaly}=rows[index];
      const preview=entryPreview(item.entry),chosen=selectedId===item.entry.id,active=activePath.has(item.entry.id),leaf=tree.activeLeafId===item.entry.id;
      const title=`${item.label?`[${item.label}] `:''}${preview.kind}${preview.text}`;
      return <Button variant="ghost" size="session" selected={chosen} type="button" key={item.entry.id} data-tree-entry-id={item.entry.id} onKeyDown={event=>{if(!virtual||event.altKey||event.ctrlKey||event.metaKey)return;const next=event.key==='Home'?0:event.key==='End'?rows.length-1:event.key==='ArrowDown'?index+1:event.key==='ArrowUp'?index-1:event.key==='Tab'?index+(event.shiftKey?-1:1):null;if(next!==null&&next>=0&&next<rows.length){event.preventDefault();focusRow(next);}}} style={virtual?{position:"absolute",top:index*rowHeight,height:rowHeight,maxHeight:rowHeight}:undefined} onFocus={()=>setFocusedId(item.entry.id)} onBlur={()=>setFocusedId(null)} aria-current={chosen?'true':undefined} aria-label={`${title}${leaf?' · 当前叶子':active?' · 活动路径':''}${anomaly?' · 关系异常':''}`} title={`${title}\n${item.entry.id}`}  onClick={()=>{onSelect(item.entry.id);onLocate(item.entry.id);}}>
        <span aria-hidden="true" className="sticky left-0 w-[2ch] shrink-0 self-stretch text-emerald-700">{chosen?'›':' '}</span>
        <span className="min-w-0 flex-1 truncate"><span aria-hidden="true" className="whitespace-pre text-slate-400">{prefix}</span>{active&&<span aria-hidden="true" className="text-emerald-600">• </span>}{anomaly&&<span className="text-amber-700">[关系异常] </span>}{item.label&&<span className="text-amber-700">[{item.label}] </span>}<span className={preview.tone}>{preview.kind}</span>{preview.text}</span>
      </Button>;
    })}
    </div>
    <p className="mt-1 text-slate-400" aria-label="会话树节点计数">  ({Math.max(0,rows.findIndex(row=>row.item.entry.id===selectedId)+1)}/{rows.length})</p>
    </div>
  </nav>;
}
export function SessionInspection({tree,settings,onLocate,selected,onSelect,contextBase,assistantRevision}:{assistantRevision:number;contextBase:string|null;tree:SessionTree;settings:import('react').ReactNode;onLocate:(id:string)=>void;selected:string|null;onSelect:(id:string)=>void}) {
  const controlsRef = useContext(InspectionControlsRef);
  const canConfigureTools = useIdentity()?.permissions.canConfigureTools === true;
  const labels = { tree: '会话树', context: '当前上下文', settings: 'Session 设置', tools: '工具', search: '联网搜索' };
  type Tab = keyof typeof labels;
  const tabs: Tab[] = ['tree', 'context', 'settings'];
  if (canConfigureTools) tabs.push('tools');
  tabs.push('search');
  const [active, setTab] = useState<Tab>('tree'), id = useId();
  const tab = tabs.includes(active) ? active : 'tree';
  useEffect(()=>{if(selected&&!tree.entries.some(item=>item.entry.id===selected))onSelect('');},[tree,selected,onSelect]);
  return <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
    <div role="tablist" className="flex shrink-0 overflow-x-auto border-b border-slate-200 px-4 pt-2" aria-label="会话检查内容">
      {tabs.map(value => <Button variant="tab" selected={tab === value} key={value} id={`${id}-${value}-tab`} type="button"
        role="tab" aria-selected={tab === value} aria-controls={`${id}-${value}-panel`} tabIndex={tab === value ? 0 : -1}
        onClick={() => setTab(value)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1]
            : tabs[(tabs.indexOf(value) + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
          setTab(next);
          document.getElementById(`${id}-${next}-tab`)?.focus();
        }}>{labels[value]}</Button>)}
    </div>
    <div className="relative grid min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden">
      {(tab === 'tools' || tab === 'search') && <div key={tab} ref={controlsRef} data-control={tab} role="tabpanel"
        id={`${id}-${tab}-panel`} aria-labelledby={`${id}-${tab}-tab`} tabIndex={0} className="absolute inset-0 overflow-auto p-5" />}
      <div role="tabpanel" id={`${id}-settings-panel`} aria-labelledby={`${id}-settings-tab`} tabIndex={tab==='settings'?0:-1} aria-hidden={tab!=='settings'} inert={tab!=='settings'} className={`min-h-0 overflow-auto ${tab==='settings'?'visible':'invisible'}`}><div className="space-y-5 p-5 text-sm">{settings}</div></div>{tab==='context'&&<div role="tabpanel" id={`${id}-context-panel`} aria-labelledby={`${id}-context-tab`} tabIndex={0} className="absolute inset-0 overflow-auto">{contextBase?<SessionContextContent key={contextBase} base={contextBase} assistantRevision={assistantRevision}/>:<p className="p-4 text-xs text-slate-500">请先选择会话。</p>}</div>}{tab==='tree'&&<div role="tabpanel" id={`${id}-tree-panel`} aria-labelledby={`${id}-tree-tab`} tabIndex={0} className="absolute inset-0 overflow-hidden"><SessionTreeNavigator tree={tree} onLocate={onLocate} selected={selected} onSelect={onSelect}/></div>}</div></div>;
}
export function locateSessionEntry(id:string) {
  const findTarget=()=>[...document.querySelectorAll<HTMLElement>('[data-entry-id]')].find(element=>element.dataset.entryId===id);
  let target=findTarget();
  if (!target) {
    const group=[...document.querySelectorAll<HTMLDetailsElement>('details[data-group-entries]')]
      .find(element=>JSON.parse(element.dataset.groupEntries!).includes(id));
    if (!group) return false;
    // Native toggle is queued. Mount the group before looking for the entry.
    group.open=true;
    flushSync(()=>group.dispatchEvent(new Event('toggle')));
    target=findTarget();
  }
  if(!target)return false;
  let ancestor=target.parentElement;while(ancestor){if(ancestor instanceof HTMLDetailsElement)ancestor.open=true;ancestor=ancestor.parentElement;}
  flushSync(()=>target.dispatchEvent(new Event('session-entry-reveal')));
  target.scrollIntoView?.({block:'center',behavior:'smooth'});target.setAttribute('tabindex','-1');target.focus({preventScroll:true});
  target.classList.add('ring-2','ring-emerald-400');setTimeout(()=>target.classList.remove('ring-2','ring-emerald-400'),1800);
  return true;
}
