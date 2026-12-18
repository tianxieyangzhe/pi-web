import {useEffect,useState} from 'react';
import {Button} from '../../components/button';
import {api} from '../../api/client';
import {ErrorToast} from '../conversation/error-toast';
import {settingsSelect} from '../settings-page';
import type {Agent} from '../../domain/models';
import type {AssistantSelection} from '../../../src/application/ports/session-assistant';
async function request(url:string,init?:RequestInit):Promise<AssistantSelection>{const response=await fetch(url,{cache:'no-store',...init});const body=await response.json();if(!response.ok)throw Error(body.error?.message??'读取助手失败');return body.data;}
export function SessionAssistantSettings({base,workspaceId,projectId,leaseId,running,eventRevision}:{base:string;scope:'project'|'workspace';workspaceId?:string;projectId?:string;leaseId:string|null;running:boolean;eventRevision:number}){
 const [agents,setAgents]=useState<Agent[]>([]),[view,setView]=useState<AssistantSelection|null>(null),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let live=true;setView(null);setError('');Promise.all([api.listReferenceAgents({...(projectId?{projectId}:{}),...(workspaceId?{workspaceId}:{})}),request(`${base}/assistant`)]).then(([items,value])=>{if(live){setAgents(items);setView(value);setSelected(value.assistantId);}}).catch(cause=>{if(live)setError(cause.message);});return()=>{live=false;};},[base,projectId,workspaceId,eventRevision]);
 async function apply(){if(!view||!leaseId||busy)return;setBusy(true);setError('');try{const next=await api.selectSessionAssistant(base,selected,leaseId,new AbortController().signal);setView(next);}catch(cause){setError(cause instanceof Error?cause.message:'更新失败');}finally{setBusy(false);}}
 return <section className="space-y-2 border-t border-slate-100 pt-4"><h3 className="font-semibold">助手</h3><p className="text-xs text-slate-500">{view?.name??'正在读取…'}{view&&!view.available?'（不可用，请重新选择）':''}</p><div className="flex gap-2"><select className={settingsSelect} aria-label="选择助手" value={selected} disabled={!view||busy||running} onChange={e=>setSelected(e.target.value)}>{view&&!agents.some(a=>a.id===view.assistantId)&&<option value={view.assistantId}>{view.name}（不可用）</option>}{agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select><Button type="button" disabled={!view||busy||running||!leaseId||!agents.some(a=>a.id===selected)} onClick={()=>void apply()}>应用</Button></div><ErrorToast message={error} onDismiss={()=>setError('')}/></section>;
}
