'use client';

import { useEffect } from 'react';

// Only inspect scroll containers, never every node in a long transcript.
const candidates = [
  '[class*="overflow-auto"]','[class*="overflow-y-auto"]','[class*="overflow-x-auto"]',
  '[class*="overflow-scroll"]','[class*="overflow-x-scroll"]','[class*="overflow-y-scroll"]',
  '[style*="overflow"]','textarea','dialog','pre',
  '.sidebar__nav','.project-sessions','.session-tabs','.surface__body','.conversation-user-content',
  '.inspector__body','.file-panel__body','.check-list','.resource-modal','.project-session-picker',
  '.file-preview-column__content','.memory-panel','.project-session-create','.memory-field__body',
  '.memory-field-dialog__body','.memory-rich-text__content','.activity-request__rounds',
  '.role-list-dialog__rows','.reference-picker__entries',
].join(',');

type Axis = 'x'|'y';
type Rail = { node:HTMLDivElement; offset:number; length:number; ratio:number };
type Surface = Partial<Record<Axis,Rail>>;

function createRail(owner:HTMLElement, axis:Axis) {
  const node=document.createElement('div');
  node.className='scroll-rail';
  node.dataset.axis=axis;
  node.setAttribute('aria-hidden','true');
  const rail={node,offset:0,length:0,ratio:0};
  const vertical=axis==='y';
  const position=(event:PointerEvent)=>vertical?event.clientY-node.getBoundingClientRect().top:event.clientX-node.getBoundingClientRect().left;
  let grab=0;
  function move(event:PointerEvent){
    if(!node.hasPointerCapture(event.pointerId))return;
    const value=(position(event)-grab)*rail.ratio;
    if(vertical)owner.scrollTop=value;else owner.scrollLeft=value;
  }
  node.onpointerdown=event=>{
    if(event.button!==0)return;
    event.preventDefault();event.stopPropagation();
    const delta=position(event)-rail.offset;
    grab=delta>=0&&delta<=rail.length?delta:rail.length/2;
    node.setPointerCapture(event.pointerId);
    move(event);
  };
  node.onpointermove=move;
  node.onwheel=event=>{
    if(event.ctrlKey)return;
    const unit=event.deltaMode===1?16:event.deltaMode===2?owner.clientHeight:1;
    const delta=(vertical?event.deltaY:event.deltaX||event.deltaY)*unit;
    if(!delta)return;
    for(let el:HTMLElement|null=owner;el;el=el.parentElement){
      const y=vertical||el!==owner;
      const max=y?el.scrollHeight-el.clientHeight:el.scrollWidth-el.clientWidth;
      const value=y?el.scrollTop:el.scrollLeft;
      if(max<=0||(delta>0?value>=max-0.5:value<=0))continue;
      const style=getComputedStyle(el);
      if(!/^(auto|scroll)$/.test(y?style.overflowY:style.overflowX))continue;
      event.preventDefault();
      if(y)el.scrollTop+=delta;else el.scrollLeft+=delta;
      return;
    }
  };
  return rail;
}

function install(){
  const surfaces=new Map<HTMLElement,Surface>();
  const visible=new Set<HTMLElement>();
  let frame=0;
  function schedule(){if(!frame)frame=requestAnimationFrame(paint);}
  const resize=new ResizeObserver(schedule);
  const intersection=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const el=entry.target as HTMLElement;
      if(!surfaces.has(el))continue;
      if(entry.isIntersecting)visible.add(el);
      else {visible.delete(el);clear(surfaces.get(el)!);}
    }
    schedule();
  });
  function clear(surface:Surface){surface.x?.node.remove();surface.y?.node.remove();}
  function watch(el:Element){
    if(!(el instanceof HTMLElement)||surfaces.has(el)||!el.isConnected||
      el.matches('.scroll-rail,.file-panel__absolute-path,.file-preview-column__path'))return;
    el.dataset.scrollSurface='';
    surfaces.set(el,{});resize.observe(el);intersection.observe(el);
  }
  function scan(el:Element){if(el.matches(candidates))watch(el);el.querySelectorAll(candidates).forEach(watch);}
  function paint(){
    frame=0;
    const updates:Array<()=>void>=[];
    const clips=new Map<HTMLElement,DOMRect|null>();
    for(const el of visible){
      const surface=surfaces.get(el)!;
      const style=getComputedStyle(el);
      const x=/^(auto|scroll)$/.test(style.overflowX),y=/^(auto|scroll)$/.test(style.overflowY);
      const w=el.clientWidth,h=el.clientHeight;
      const horizontal=x&&el.scrollWidth>w,vertical=y&&el.scrollHeight>h;
      if((!horizontal&&!vertical)||!w||!h||style.visibility==='hidden'||el.closest('[inert]')){
        if(surface.x?.node.isConnected||surface.y?.node.isConnected)updates.push(()=>clear(surface));
        continue;
      }
      const rect=el.getBoundingClientRect();
      const left=rect.left+el.clientLeft,top=rect.top+el.clientTop;
      const dialog=el.closest('dialog[open]');
      const host=dialog??document.body;
      const origin=dialog&&getComputedStyle(dialog).transform!=='none'?dialog.getBoundingClientRect():null;
      const dx=origin&&dialog?origin.left+dialog.clientLeft-dialog.scrollLeft:0;
      const dy=origin&&dialog?origin.top+dialog.clientTop-dialog.scrollTop:0;
      let clipTop=0,clipLeft=0,clipRight=innerWidth,clipBottom=innerHeight;
      for(let parent=el.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
        if(!clips.has(parent)){
          const css=getComputedStyle(parent);
          clips.set(parent,css.overflowX==='visible'&&css.overflowY==='visible'?null:parent.getBoundingClientRect());
        }
        const bounds=clips.get(parent);
        if(bounds){
          clipTop=Math.max(clipTop,bounds.top);clipBottom=Math.min(clipBottom,bounds.bottom);
          clipLeft=Math.max(clipLeft,bounds.left);clipRight=Math.min(clipRight,bounds.right);
        }
        if(parent===dialog)break;
      }
      for(const axis of ['x','y'] as const){
        const v=axis==='y';
        const old=surface[axis];
        if(!(v?vertical:horizontal)){if(old?.node.isConnected)updates.push(()=>old.node.remove());continue;}
        const size=v?h:w,total=v?el.scrollHeight:el.scrollWidth;
        const track=size-(horizontal&&vertical?8:0);
        if(track<=1){if(old?.node.isConnected)updates.push(()=>old.node.remove());continue;}
        const length=Math.min(track-1,Math.max(24,track*size/total));
        const ratio=(total-size)/(track-length);
        const offset=Math.max(0,Math.min(track-length,(v?el.scrollTop:el.scrollLeft)/ratio));
        const l=v?left+w-8:left,t=v?top:top+h-8;
        const width=v?8:track,height=v?track:8;
        const clip=`inset(${Math.max(0,clipTop-t)}px ${Math.max(0,l+width-clipRight)}px ${Math.max(0,t+height-clipBottom)}px ${Math.max(0,clipLeft-l)}px)`;
        updates.push(()=>{
          const rail=surface[axis]??=createRail(el,axis);
          Object.assign(rail,{offset,length,ratio});
          const css=`left:${l-dx}px;top:${t-dy}px;width:${width}px;height:${height}px;clip-path:${clip};--length:${length}px;--offset:${offset}px`;
          if(rail.node.getAttribute('style')!==css)rail.node.setAttribute('style',css);
          if(rail.node.parentElement!==host)host.append(rail.node);
        });
      }
    }
    updates.forEach(update=>update());
  }
  const changes=new MutationObserver(records=>{
    let dirty=false,removed=false;
    for(const record of records){
      const target=record.target;
      if(target instanceof Element&&target.classList.contains('scroll-rail'))continue;
      if(record.type==='childList'){
        for(const child of record.addedNodes){
          if(child instanceof Element&&child.classList.contains('scroll-rail'))continue;
          if(child instanceof Element)scan(child);
          dirty=true;
        }
        for(const child of record.removedNodes)if(!(child instanceof Element&&child.classList.contains('scroll-rail')))removed=dirty=true;
      }else{
        if(target instanceof Element&&target.matches(candidates)&&record.attributeName!=='hidden')watch(target);
        dirty=true;
      }
    }
    if(removed)for(const [el,surface] of surfaces)if(!el.isConnected){
      clear(surface);resize.unobserve(el);intersection.unobserve(el);visible.delete(el);surfaces.delete(el);delete el.dataset.scrollSurface;
    }
    if(dirty)schedule();
  });
  scan(document.body);
  changes.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','open','hidden','inert','data-switching']});
  const events=['scroll','input','load','resize','animationend','transitionend'];
  for(const name of events)window.addEventListener(name,schedule,true);
  return ()=>{
    changes.disconnect();resize.disconnect();intersection.disconnect();cancelAnimationFrame(frame);
    for(const name of events)window.removeEventListener(name,schedule,true);
    for(const [el,surface] of surfaces){clear(surface);delete el.dataset.scrollSurface;}
  };
}

export function Scrollbars(){
  useEffect(()=>{
    const forced=matchMedia('(forced-colors: active)');
    let dispose:(()=>void)|undefined;
    function sync(){dispose?.();dispose=forced.matches?undefined:install();}
    sync();forced.addEventListener('change',sync);
    return ()=>{forced.removeEventListener('change',sync);dispose?.();};
  },[]);
  return null;
}
