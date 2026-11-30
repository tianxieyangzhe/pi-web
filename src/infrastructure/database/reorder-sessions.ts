import type Database from 'better-sqlite3';
import { DomainError } from '@/domain/errors';
/** Called only with a fixed table/where clause from a repository, never HTTP input. */
export function reorderSessionRows(db:Database.Database,table:'sessions'|'workspace_sessions'|'guest_sessions',where:string,bindings:string[],id:string,beforeId:string|null,eligibleIds:string[]){
  db.transaction(()=>{
    const eligible=new Set(eligibleIds);
    const rows=(db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY created_at DESC,id DESC`).all(...bindings) as Record<string,unknown>[]).filter(row=>eligible.has(String(row.id)));
    const from=rows.findIndex(row=>row.id===id);
    if(from<0||beforeId!==null&&!rows.some(row=>row.id===beforeId))throw new DomainError('NOT_FOUND','会话不存在',404,true);
    if(beforeId===id)return;
    const moved=rows.splice(from,1)[0],to=beforeId===null?rows.length:rows.findIndex(row=>row.id===beforeId);rows.splice(to,0,moved);
    if(to===from)return;
    const upper=to===0?null:Date.parse(String(rows[to-1].created_at)),lower=to===rows.length-1?null:Date.parse(String(rows[to+1].created_at));
    const time=upper===null?lower!+1:lower===null?upper-1:Math.floor((upper+lower)/2);
    let changed:Array<{row:Record<string,unknown>;time:number}>;
    if(Number.isFinite(time)&&(upper===null||time<upper)&&(lower===null||time>lower))changed=[{row:moved,time}];
    else{const latest=rows.reduce((latest,row)=>Math.max(latest,Date.parse(String(row.created_at))),-Infinity);changed=rows.map((row,index)=>({row,time:latest-index}));}
    for(const {row,time:nextTime} of changed){
      const createdAt=new Date(nextTime).toISOString();if(createdAt===row.created_at)continue;
      const next:Record<string,unknown>={...row,created_at:createdAt},columns=Object.keys(next),quoted=columns.map(column=>'"'+column.replaceAll('"','""')+'"');
      // Retain existing immutability triggers and all historical columns; no REPLACE/cascade or schema writes.
      db.prepare(`DELETE FROM ${table} WHERE id=? AND ${where}`).run(String(row.id),...bindings);
      db.prepare(`INSERT INTO ${table} (${quoted.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...columns.map(column=>next[column]));
    }
  }).immediate();
}
