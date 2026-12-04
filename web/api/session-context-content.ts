import type {NativeContextContent} from '../../src/domain/native-context';
export async function readSessionContextContent(base:string,signal:AbortSignal):Promise<NativeContextContent>{
  const response=await fetch(`${base}/context/content`,{signal,cache:'no-store'});
  const payload=await response.json();
  if(!response.ok)throw new Error(payload.error?.message??'无法读取当前上下文');
  return payload.data;
}
