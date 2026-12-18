import {Button} from '../../components/button';
import { Bot, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { validateAttachments } from "./clipboard";
import { ErrorToast } from "./error-toast";
export function ReferencePicker({ selected, onChange, disabled, projectCount = 0 }: { selected: File[]; onChange: (files: File[]) => void; disabled?: boolean; projectCount?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  function add(files: FileList | null) {
    if (!files?.length) return;
    const next = [...selected, ...Array.from(files)];
    try { validateAttachments(next, projectCount); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "文件不可用"); return; }
    setError(""); onChange(next);
  }
  return <div className="reference-picker">
    <input ref={input} type="file" multiple hidden disabled={disabled} onChange={event => { add(event.target.files); event.target.value = ""; }} />
    <Button variant="ghost" type="button" className="reference-picker__trigger" title="点击上传或将文件拖入输入框；文件保存后供模型按需读取，图片直接识别" disabled={disabled} onClick={() => input.current?.click()}><Paperclip size={15}/> 上传文件</Button>
    <ErrorToast message={error} onDismiss={() => setError("")} />
  </div>;
}

export function AssistantPicker({disabled,onSelectAssistant,assistantName,projectId,workspaceId}:{assistantName?:string;disabled:boolean;onSelectAssistant:(id:string|null,signal:AbortSignal)=>Promise<void>;projectId?:string;workspaceId?:string}) {
  const [open,setOpen]=useState(false),[items,setItems]=useState<Array<{id:string;name:string;detail:string}>>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[choosing,setChoosing]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),abort=useRef<AbortController|null>(null);
  const title='引用助手';
  useEffect(()=>{if(!open)return;const controller=new AbortController();abort.current=controller;dialog.current?.showModal();setLoading(true);setError('');setItems([]);
    const work=api.listReferenceAgents({...(projectId?{projectId}:{}),...(workspaceId?{workspaceId}:{})},controller.signal).then(agents=>agents.map(a=>({id:a.id,name:a.name,detail:`${a.scope==='workspace'?'工作区助手':a.scope==='project'?'项目助手':'内置助手'}`})));
    void work.then(result=>{if(!controller.signal.aborted)setItems(result);}).catch(cause=>{if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'加载失败');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[open,projectId,workspaceId]);
  useEffect(()=>{if(disabled&&open&&!choosing){abort.current?.abort();setOpen(false);}},[disabled,open,choosing]);
  async function choose(id:string|null){
    if(choosing||disabled)return;const controller=abort.current;if(!controller||controller.signal.aborted)return;setChoosing(true);setError('');
    try{
      await onSelectAssistant(id,controller.signal);
      if(!controller.signal.aborted)setOpen(false);
    }catch(cause){if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'引用失败');}
    finally{setChoosing(false);}
  }
  return <div className="reference-picker">
    <Button variant="ghost" type="button" className="reference-picker__trigger" title={assistantName?assistantName:undefined} disabled={disabled} onClick={()=>{setChoosing(false);setOpen(true);}}><Bot size={15}/> <span className="max-w-40 truncate">{assistantName?assistantName:title}</span></Button>
    {open&&<dialog ref={dialog} className="reference-picker__dialog" aria-label={title} onClose={()=>setOpen(false)}>
      <header><b>{title}</b><Button variant="ghost" size="icon" type="button" aria-label="关闭" onClick={()=>dialog.current?.close()}><X size={16}/></Button></header>
      <div className="reference-picker__entries"><Button variant="ghost" size="row" type="button" disabled={choosing||disabled} onClick={()=>void choose(null)}>使用默认助手</Button>{loading?<p>正在加载…</p>:items.length?items.map(item=><Button variant="ghost" size="row" type="button" key={item.id} disabled={choosing||disabled} title={item.detail} onClick={()=>void choose(item.id)}>{item.name} · {item.detail}</Button>):<p>暂无可引用的助手</p>}</div>
      <ErrorToast message={error} onRetry={()=>setOpen(false)} onDismiss={()=>setError('')}/>
      <footer>{choosing?'正在应用助手…':'选择后用于当前会话的系统提示词，再次点击可更换助手或使用默认助手。'}</footer>
    </dialog>}
  </div>;
}

export function readReference(file: File): Promise<{name: string; data: string}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取上传文件，请重新选择"));
    reader.onabort = () => reject(new Error("读取上传文件已取消"));
    reader.onload = () => {
      if (typeof reader.result !== "string" || !reader.result.includes(",")) { reject(new Error("无法读取上传文件")); return; }
      resolve({name: file.name, data: reader.result.slice(reader.result.indexOf(",") + 1)});
    };
    reader.readAsDataURL(file);
  });
}
