import {Button} from '../components/button';
import { useLayoutEffect, useId, useRef, useState, type ReactNode, type PointerEvent } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
const resizeEdges = [
  {direction:'n',className:'inset-x-2 top-0 h-1.5 cursor-ns-resize'},
  {direction:'s',className:'inset-x-2 bottom-0 h-1.5 cursor-ns-resize'},
  {direction:'w',className:'inset-y-2 left-0 w-1.5 cursor-ew-resize'},
  {direction:'e',className:'inset-y-2 right-0 w-1.5 cursor-ew-resize'},
  {direction:'nw',className:'top-0 left-0 size-2.5 cursor-nwse-resize'},
  {direction:'ne',className:'top-0 right-0 size-2.5 cursor-nesw-resize'},
  {direction:'sw',className:'bottom-0 left-0 size-2.5 cursor-nesw-resize'},
  {direction:'se',className:'bottom-0 right-0 size-2.5 cursor-nwse-resize'},
] as const;
export function AuxiliaryDialog({title,onClose,children,centered=false,resizable=false}:{title:string;onClose:()=>void;children:ReactNode;centered?:boolean;resizable?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null),label=useId(),close=useRef(onClose);close.current=onClose;
  const [position,setPosition]=useState<{left:number;top:number}|null>(null);
  const [maximized,setMaximized]=useState(false);
  const maximizedRef=useRef(false);
  const restoreRect=useRef<{left:number;top:number;width:number;height:number}|null>(null);
  const positionRef=useRef(position);positionRef.current=position;
  const drag=useRef<{pointerId:number;x:number;y:number;left:number;top:number}|null>(null);
  const resizing=useRef<{pointerId:number;direction:string;x:number;y:number;left:number;top:number;right:number;bottom:number}|null>(null);
  function startResize(event:PointerEvent<HTMLElement>,direction:string){
    if(!resizable||maximizedRef.current||!event.isPrimary||event.button!==0||!ref.current)return;
    const rect=ref.current.getBoundingClientRect();
    event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);
    resizing.current={pointerId:event.pointerId,direction,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom};
  }
  function resize(event:PointerEvent<HTMLElement>){
    const current=resizing.current,dialog=ref.current;
    if(!current||current.pointerId!==event.pointerId||!dialog)return;
    const dx=event.clientX-current.x,dy=event.clientY-current.y;
    const minWidth=Math.min(360,window.innerWidth-16),minHeight=Math.min(240,window.innerHeight-16);
    let {left,top,right,bottom}=current;
    if(current.direction.includes('w'))left=Math.max(8,Math.min(left+dx,right-minWidth));
    if(current.direction.includes('e'))right=Math.min(window.innerWidth-8,Math.max(right+dx,left+minWidth));
    if(current.direction.includes('n'))top=Math.max(8,Math.min(top+dy,bottom-minHeight));
    if(current.direction.includes('s'))bottom=Math.min(window.innerHeight-8,Math.max(bottom+dy,top+minHeight));
    dialog.style.width=`${right-left}px`;dialog.style.height=`${bottom-top}px`;
    move(left,top);
  }
  function endResize(event:PointerEvent<HTMLElement>){
    if(resizing.current?.pointerId!==event.pointerId)return;
    resizing.current=null;
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function move(left:number,top:number){
    const dialog=ref.current;if(!dialog)return;
    const rect=dialog.getBoundingClientRect(),margin=8;
    const next={left:Math.max(margin,Math.min(left,window.innerWidth-rect.width-margin)),top:Math.max(margin,Math.min(top,window.innerHeight-rect.height-margin))};
    if(positionRef.current?.left===next.left&&positionRef.current?.top===next.top)return;
    positionRef.current=next;setPosition(next);
  }
  function toggleMaximize(){
    const dialog=ref.current;if(!dialog)return;
    if(!maximizedRef.current){
      const rect=dialog.getBoundingClientRect();restoreRect.current={left:rect.left,top:rect.top,width:rect.width,height:rect.height};
      dialog.style.width='calc(100vw - 16px)';dialog.style.height='calc(100dvh - 16px)';move(8,8);
    }else if(restoreRect.current){
      const rect=restoreRect.current;dialog.style.width=`${Math.min(rect.width,window.innerWidth-16)}px`;dialog.style.height=`${Math.min(rect.height,window.innerHeight-16)}px`;move(rect.left,rect.top);
    }
    maximizedRef.current=!maximizedRef.current;setMaximized(maximizedRef.current);
  }
  function startDrag(event:PointerEvent<HTMLElement>){
    if(maximizedRef.current||!event.isPrimary||event.button!==0||(event.target as HTMLElement).closest('button'))return;
    const rect=ref.current!.getBoundingClientRect();
    event.preventDefault();event.currentTarget.setPointerCapture(event.pointerId);
    drag.current={pointerId:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};
  }
  function endDrag(event:PointerEvent<HTMLElement>){
    if(drag.current?.pointerId!==event.pointerId)return;
    drag.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }
  useLayoutEffect(()=>{
    const constrain=()=>{
      const dialog=ref.current;if(!dialog)return;
      const rect=dialog.getBoundingClientRect();
      if(resizable&&!maximizedRef.current){
        if(rect.width>window.innerWidth-16)dialog.style.width=`${Math.max(0,window.innerWidth-16)}px`;
        if(rect.height>window.innerHeight-16)dialog.style.height=`${Math.max(0,window.innerHeight-16)}px`;
      }
      const current=positionRef.current;move(current?.left??rect.left,current?.top??rect.top);
    };
    window.addEventListener('resize',constrain);
    const observer=new ResizeObserver(constrain);if(ref.current)observer.observe(ref.current);
    return()=>{window.removeEventListener('resize',constrain);observer.disconnect();drag.current=null;resizing.current=null;};
  },[resizable]);
  useLayoutEffect(()=>{
    const dialog=ref.current!,previous=document.activeElement as HTMLElement|null;
    // show(), unlike showModal(), leaves the conversation and navigation interactive.
    if(typeof dialog.show==='function')dialog.show();else dialog.setAttribute('open','');
    const rect=dialog.getBoundingClientRect();
    move(centered?(window.innerWidth-rect.width)/2:rect.left,centered?(window.innerHeight-rect.height)/2:rect.top);
    previous?.focus?.({preventScroll:true});
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||event.keyCode===229)return;
      // A modal picker owns Escape until it closes; otherwise close this window before Composer can stop a run.
      if(document.querySelector('dialog:modal, [aria-modal="true"]'))return;
      event.preventDefault();event.stopPropagation();close.current();
    };
    document.addEventListener('keydown',escape,true);
    return ()=>{
      document.removeEventListener('keydown',escape,true);
      const restore=dialog.contains(document.activeElement);
      if(typeof dialog.close==='function'&&dialog.open)dialog.close();
      if(restore&&previous?.isConnected)previous.focus({preventScroll:true});
    };
  },[centered]);
  return <dialog ref={ref} style={{...(position?{left:position.left,top:position.top,right:'auto'}:{}),...(resizable?{resize:'none',minWidth:'min(360px, calc(100vw - 16px))',minHeight:'min(240px, calc(100dvh - 16px))'}:{})}} aria-labelledby={label} aria-modal="false" onCancel={event=>{event.preventDefault();close.current();}} className={`${resizable?'file-auxiliary-dialog ':''}fixed top-16 right-4 bottom-auto left-auto z-40 m-0 ${resizable?'h-[min(80dvh,760px)] max-h-[calc(100dvh-16px)]':'h-auto max-h-[calc(100dvh-16px)]'} w-[min(860px,calc(100vw-16px))] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl`}>
    <div className={`flex max-h-[inherit] min-h-0 flex-col ${resizable?'h-full':''}`}><header tabIndex={0} aria-label={`${title}标题栏，可拖动或使用方向键移动`} onPointerDown={startDrag} onPointerMove={event=>{const current=drag.current;if(current?.pointerId===event.pointerId)move(current.left+event.clientX-current.x,current.top+event.clientY-current.y);}} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={()=>{drag.current=null;}} onKeyDown={event=>{if(maximizedRef.current||event.target!==event.currentTarget||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();const rect=ref.current!.getBoundingClientRect(),step=event.shiftKey?48:16;move(rect.left+(event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0),rect.top+(event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0));}} className="flex shrink-0 touch-none select-none items-center justify-between border-b border-slate-200 px-5 py-3 cursor-grab active:cursor-grabbing outline-none focus-visible:[&>h2]:underline focus-visible:[&>h2]:underline-offset-4"><h2 id={label} className="font-semibold">{title}</h2><div className="flex items-center gap-1">{resizable&&<Button variant="ghost" size="icon" type="button" aria-label={`${maximized?'还原':'最大化'}${title}`} title={maximized?'还原':'最大化'} onClick={toggleMaximize}>{maximized?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</Button>}<Button variant="ghost" size="icon" type="button" aria-label={`关闭${title}`} onClick={onClose}><X size={18}/></Button></div></header><div className={`flex min-h-0 flex-1 flex-col ${resizable||title==='会话检查'?'overflow-hidden':'overflow-auto'}`}>{children}</div></div>
    {resizable&&!maximized&&resizeEdges.map(({direction,className})=><div key={direction} aria-hidden="true" className={`absolute z-10 touch-none select-none ${className}`} onPointerDown={event=>startResize(event,direction)} onPointerMove={resize} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={()=>{resizing.current=null;}}/>)}
  </dialog>;
}
