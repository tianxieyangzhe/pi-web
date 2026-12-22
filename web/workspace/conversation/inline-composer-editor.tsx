import { useEffect, useLayoutEffect, useImperativeHandle, useRef, type Ref, type ClipboardEvent, type KeyboardEvent } from "react";
import { readComposer } from "./inline-composer-document";

export type InlineEditorHandle = {
  pasteText: (text: string) => void;
  focus: () => void;
  focusEnd: () => void;
  canRecallHistory: (browsing: boolean, direction: 'ArrowUp' | 'ArrowDown') => boolean;
};
export function InlineComposerEditor({ value, onChange, onPaste, onKeyDown, onCompositionStart, onCompositionEnd, placeholder, disabled, editorRef }: {
  value: string; onChange: (event: {target: {value: string}}) => void;
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void; onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onCompositionStart: () => void; onCompositionEnd: () => void; placeholder: string; disabled: boolean; editorRef: Ref<InlineEditorHandle>;
}) {
  const root = useRef<HTMLDivElement>(null), saved = useRef<Range | null>(null);
  const composing = useRef(false), focusEnd = useRef(false);
  const latest = useRef({onChange, disabled}); latest.current = {onChange, disabled};
  function save() {
    const selection = window.getSelection();
    if (selection?.rangeCount && root.current?.contains(selection.anchorNode) && root.current.contains(selection.focusNode)) saved.current = selection.getRangeAt(0).cloneRange();
  }
  function syncTail() {
    const editor=root.current;
    if(!editor)return;
    const text=readComposer(editor),tail=editor.querySelector('[data-editor-tail]');
    if(text.endsWith('\n')){
      if(!tail||tail!==editor.lastChild){tail?.remove();const br=document.createElement('br');br.dataset.editorTail='';editor.append(br);}
    }else tail?.remove();
    if (!text && editor.childNodes.length) editor.replaceChildren();
  }
  function place(node: Node, atEnd = true) {
    const selected=document.createRange(); selected.selectNodeContents(node);selected.collapse(!atEnd);
    root.current?.focus();const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(selected);save();
  }
  function emit() { if (root.current) { if (!composing.current) syncTail(); latest.current.onChange({target:{value:readComposer(root.current)}}); save(); } }
  function range() {
    const editor = root.current!;
    const selection = window.getSelection();
    if (selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)) return selection.getRangeAt(0);
    if (saved.current && editor.contains(saved.current.startContainer) && editor.contains(saved.current.endContainer)) return saved.current;
    const end = document.createRange(); end.selectNodeContents(editor); end.collapse(false); return end;
  }
  function pasteText(text: string) {
    if (!text || !root.current || latest.current.disabled) return;
    const selected = range();
    selected.deleteContents();
    const node = document.createTextNode(text);
    selected.insertNode(node);
    place(node);
    emit();
  }
  useImperativeHandle(editorRef, () => ({pasteText, focus() {
    if (!root.current || latest.current.disabled) return;
    const selected = range();
    root.current.focus({ preventScroll: true });
    const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(selected);save();
  }, focusEnd() { focusEnd.current=true; }, canRecallHistory(browsing, direction) {
    const selection=window.getSelection(), editor=root.current;
    if (!editor || !selection?.rangeCount || !selection.isCollapsed || !editor.contains(selection.anchorNode)) return false;
    if (!browsing) return !readComposer(editor);
    const boundary = selection.getRangeAt(0).cloneRange();
    boundary.selectNodeContents(editor);
    if (direction === 'ArrowUp') boundary.setEnd(selection.anchorNode!, selection.anchorOffset);
    else boundary.setStart(selection.anchorNode!, selection.anchorOffset);
    const remaining = document.createElement('div');
    remaining.append(boundary.cloneContents());
    return readComposer(remaining).length === 0;
  }}));
  useLayoutEffect(() => {
    const editor = root.current;
    if (!editor || composing.current) return;
    if (readComposer(editor) !== value) {
      saved.current = null;
      editor.textContent = value;
    }
    syncTail();
  }, [value]);
  useLayoutEffect(() => {
    if (!root.current || !focusEnd.current) return;
    focusEnd.current = false;
    place(root.current);
  });
  useEffect(() => {
    for (const button of root.current?.querySelectorAll<HTMLButtonElement>('button') ?? []) button.disabled = disabled;
  }, [disabled]);
  return <div ref={root} role="textbox" aria-label={placeholder} aria-multiline="true" aria-disabled={disabled} data-placeholder={placeholder}
    contentEditable={!disabled} suppressContentEditableWarning
    className="min-h-[calc(3lh+12px)] max-h-[calc(6lh+12px)] w-full min-w-0 flex-none overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] px-4 py-[6px] text-base leading-6 outline-none empty:before:pointer-events-none empty:before:text-zinc-400 empty:before:content-[attr(data-placeholder)]"
    onInput={emit} onBlur={save} onMouseUp={save} onKeyUp={save} onKeyDown={event => {
      if ((event.target as HTMLElement).closest("button")) return;
      onKeyDown(event);
      if (!event.defaultPrevented && event.key === "Enter" && event.shiftKey && !composing.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
        event.preventDefault(); pasteText("\n");
      }
    }}
    onCompositionStart={() => {composing.current=true;onCompositionStart();}} onCompositionEnd={() => {composing.current=false;emit();onCompositionEnd();}}
    onPaste={event => {
      onPaste(event); if (event.defaultPrevented) return;
      event.preventDefault();
      pasteText(event.clipboardData.getData('text/plain'));
    }} />;
}
