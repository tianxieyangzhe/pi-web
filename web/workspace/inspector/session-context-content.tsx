import {useEffect,useRef,useState} from 'react';
import type {NativeContextContent} from '../../../src/domain/native-context';
import {readSessionContextContent} from '../../api/session-context-content';
import {Button} from '../../components/button';
import {Disclosure} from '../conversation/project-session/conversation';
import {ErrorToast} from '../conversation/error-toast';

function ContextItem({title,value,onCopy}:{title:string;value:unknown;onCopy:(text:string)=>void}){
  return <Disclosure title={title}><ContextBody value={value} onCopy={onCopy}/></Disclosure>;
}
function ContextBody({value,onCopy}:{value:unknown;onCopy:(text:string)=>void}){
  const text=typeof value==='string'?value:JSON.stringify(value,null,2);
  return <div><Button type="button" variant="ghost" onClick={()=>onCopy(text)}>复制原文</Button><pre className="m-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-slate-600">{text}</pre></div>;
}
export function SessionContextContent({base,assistantRevision}:{base:string;assistantRevision:number}){
  const [value,setValue]=useState<NativeContextContent|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [page,setPage]=useState(0),[selected,setSelected]=useState<number|null>(null);
  const pageSize=10;
  const request=useRef<AbortController|null>(null);
  const mounted=useRef(false);
  async function refresh(){
    request.current?.abort();const controller=new AbortController();request.current=controller;
    setLoading(true);setError('');setNotice('');
    try{const result=await readSessionContextContent(base,controller.signal);if(!controller.signal.aborted){setValue(result);setPage(Math.max(0,Math.ceil(result.messages.length/pageSize)-1));setSelected(null);}}
    catch(cause){if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'无法读取当前上下文');}
    finally{if(!controller.signal.aborted)setLoading(false);}
  }
  useEffect(()=>{mounted.current=true;setValue(null);void refresh();return()=>{mounted.current=false;request.current?.abort();};},[base,assistantRevision]);
  async function copy(text:string){
    try{
      if(!navigator.clipboard?.writeText)throw new Error('当前浏览器不支持复制，请展开正文后手动选择复制');
      await navigator.clipboard.writeText(text);if(mounted.current)setNotice('已复制');
    }catch(cause){if(mounted.current)setError(cause instanceof Error?cause.message:'复制失败，请手动选择正文复制');}
  }
  return <section className="min-w-0 space-y-3 p-4 text-xs text-slate-600" aria-label="当前上下文">
    <div className="flex flex-wrap items-center gap-2"><Button type="button" disabled={loading} onClick={()=>void refresh()}>{loading?'读取中…':'刷新'}</Button><Button type="button" disabled={!value} onClick={()=>value&&void copy(JSON.stringify(value,null,2))}>复制全部</Button><span role="status">{notice}</span></div>
    <p>当前 Pi 会话的只读快照，包含已完成消息；实际模型调用前仍可能调整。运行中内容会继续变化，可手动刷新。</p>
    {value&&<>
      <p>{error?'上次快照':'读取时间'}：{new Date(value.readAt).toLocaleString()} · {value.activity==='idle'?'空闲':value.activity==='compacting'?'压缩中':'运行中'}</p>
      <ContextItem title="当前系统提示词" value={value.systemPrompt} onCopy={text=>void copy(text)}/>
      <h3 className="font-semibold">激活工具（{value.tools.length}）</h3>
      {value.tools.length?value.tools.map((tool,index)=><ContextItem key={`${index}:${tool.name}`} title={tool.name} value={tool} onCopy={text=>void copy(text)}/>):<p>当前未声明工具。</p>}
      <h3 className="font-semibold">消息上下文（{value.messages.length}）</h3>
      {value.messages.length?<>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={page===0} onClick={()=>{setPage(page-1);setSelected(null);}}>上一页</Button>
          <span role="status">{page*pageSize+1}–{Math.min((page+1)*pageSize,value.messages.length)} / {value.messages.length}</span>
          <Button type="button" disabled={(page+1)*pageSize>=value.messages.length} onClick={()=>{setPage(page+1);setSelected(null);}}>下一页</Button>
        </div>
        <div className="space-y-1" aria-label="上下文消息目录">{value.messages.slice(page*pageSize,(page+1)*pageSize).map((message,offset)=>{
          const index=page*pageSize+offset;
          const item=message&&typeof message==='object'?message as {role?:unknown;content?:unknown;toolName?:unknown}:{};
          const content=typeof item.content==='string'?item.content:Array.isArray(item.content)?item.content.find(part=>part?.type==='text')?.text:'';
          const preview=typeof content==='string'?content.slice(0,120).replace(/\s+/g,' '):'';
          return <Button key={index} type="button" variant="ghost" size="session" selected={selected===index} aria-pressed={selected===index} onClick={()=>setSelected(selected===index?null:index)}><span className="truncate">{index+1} · {String(item.role??'消息')}{item.toolName?` · ${String(item.toolName)}`:''}{preview?` · ${preview}`:''}</span></Button>;
        })}</div>
        {selected===null?<p>选择一条消息查看完整原文。</p>:<div className="min-w-0 border-t border-slate-100 pt-3"><h4 className="mb-2 font-semibold">消息 {selected+1}</h4><ContextBody value={value.messages[selected]} onCopy={text=>void copy(text)}/></div>}
      </>:<p>当前没有消息。</p>}
    </>}
    <ErrorToast message={error} onDismiss={()=>setError('')}/>
  </section>;
}
