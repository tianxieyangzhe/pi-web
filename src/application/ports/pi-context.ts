import type {NativeContextContent,NativeContextInspection} from "@/domain/native-context";
import type {PiSessionHandle,SessionRuntimeInput} from "./pi-runtime";

/** Pi owns the model context window; the application exposes only its safe controls. */
export interface PiContextPort {
  inspect(input:SessionRuntimeInput):Promise<NativeContextInspection>;
  readContextContent?(sessionId:string):NativeContextContent;
  compact(handle:PiSessionHandle):Promise<void>;
  clearContext?(handle:PiSessionHandle):Promise<void>;
  cancelCompaction(handle:PiSessionHandle):void;
}
