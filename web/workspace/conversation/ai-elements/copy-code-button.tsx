import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../../../components/button';

export function CopyCodeButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), result.ok ? 1800 : 4000);
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ text, ok: true });
    } catch {
      setResult({ text, ok: false });
    }
  }

  if (!text.trim()) return null;
  const status = result?.text === text ? result.ok : undefined;
  return <div className="flex shrink-0 flex-col items-end gap-1 p-1.5 select-none">
    <Button type="button" variant="ghost" size="icon" title={status ? '已复制' : label} aria-label={label} onClick={copy}>
      {status ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
    <span role="status" className={status === false ? 'max-w-24 text-xs text-red-700' : 'sr-only'}>
      {status === false ? '复制失败，请手动复制' : status ? '已复制' : ''}
    </span>
  </div>;
}
