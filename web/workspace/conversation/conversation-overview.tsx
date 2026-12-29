import { memo, useEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

type Props = { viewport: RefObject<HTMLDivElement | null>; content: RefObject<HTMLDivElement | null> };
type Input = { row: HTMLElement; top: number; bottom: number; tick: number };
type Layout = { inputs: Input[]; end: number; total: number; capacity: number; offset: number };
const step = 10;
const inputColor = 'var(--overview-input, #00c853)';
const currentColor = 'var(--overview-current, #171717)';

// Store only user positions. Even a very long reply needs no array of intermediate ticks.
function measureLayout(node: HTMLElement, body: HTMLElement): Layout {
  const visible = node.clientHeight, height = node.scrollHeight;
  const capacity = height > visible + 1 ? Math.max(0, Math.floor((visible - 32) / step)) : 0;
  const inputs: Input[] = [];
  const unit = Math.min(120, height / Math.max(1, capacity - 1));
  let end = height;
  if (capacity) {
    const origin = body.getBoundingClientRect().top;
    const tail = body.querySelector('[data-conversation-rows]')?.lastElementChild;
    const lastRow = tail?.classList.contains('conversation-metrics') ? tail.previousElementSibling : tail;
    if (lastRow) end = lastRow.getBoundingClientRect().bottom - origin;
    for (const row of body.querySelectorAll<HTMLElement>('[data-overview-input]')) {
      const bounds = row.getBoundingClientRect();
      const top = bounds.top - origin, bottom = bounds.bottom - origin;
      const previous = inputs.at(-1);
      const tick = previous
        ? previous.tick + Math.max(3, Math.round((top - previous.bottom) / unit))
        : Math.round(top / unit);
      inputs.push({ row, top, bottom, tick });
    }
  }
  const last = inputs.at(-1);
  const total = last ? last.tick + Math.max(0, Math.round((end - last.bottom) / unit)) + 1 : 0;
  return { inputs, end, total, capacity, offset: (visible - Math.min(capacity, total) * step) / 2 };
}

function inputAt(inputs: Input[], key: 'top' | 'tick', position: number) {
  let low = 0, high = inputs.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (inputs[mid][key] <= position) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

function readingTick({ inputs, total, end }: Layout, position: number) {
  const index = inputAt(inputs, 'top', position);
  const start = inputs[index];
  if (!start) return 0;
  const beforeFirst = position < start.top;
  if (!beforeFirst && position <= start.bottom) return start.tick;
  const from = beforeFirst ? { bottom: 0, tick: 0 } : start;
  const to = beforeFirst ? start : inputs[index + 1] ?? { top: end, tick: total - 1 };
  const progress = Math.min(1, (position - from.bottom) / Math.max(1, to.top - from.bottom));
  return from.tick + Math.round(progress * (to.tick - from.tick));
}

export const ConversationOverview = memo(function ConversationOverview({ viewport, content }: Props) {
  const [view, setView] = useState<{ layout: Layout; current: number; selected: number } | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const node = viewport.current, body = content.current;
    if (!node || !body) return;
    let frame = 0, layout: Layout | undefined;
    function update() {
      frame = 0;
      if (!node || !body) return;
      const measured = layout ??= measureLayout(node, body);
      const height = node.scrollHeight;
      const maxTop = Math.max(1, height - node.clientHeight);
      const top = Math.max(0, Math.min(maxTop, node.scrollTop));
      // The reading point moves from the top of the first screen to the bottom of the last.
      const current = readingTick(measured, top / maxTop * height);
      const selected = inputAt(measured.inputs, 'tick', current);
      setView(old => old?.layout === measured && old.current === current && old.selected === selected
        ? old : { layout: measured, current, selected });
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(update); }
    function measure() { layout = undefined; schedule(); }
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    resize.observe(body);
    const changes = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes' || record.target === body ||
        Array.from(record.addedNodes).concat(Array.from(record.removedNodes)).some(child =>
          child instanceof HTMLElement && child.hasAttribute('data-overview-input')))) measure();
    });
    changes.observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-overview-input'] });
    node.addEventListener('scroll', schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener('scroll', schedule);
      resize.disconnect();
      changes.disconnect();
    };
  }, [viewport, content]);

  if (!view?.layout.inputs.length) return null;
  const { layout: { inputs, total, capacity, offset }, current, selected } = view;
  const count = Math.min(capacity, total);
  const first = Math.max(0, Math.min(total - count, current - Math.floor(count / 2)));
  const ticks: Array<{ input: number; user: boolean; active: boolean }> = [];
  let input = inputAt(inputs, 'tick', first);
  for (let index = 0; index < count; index++) {
    const tick = first + index;
    if (inputs[input + 1]?.tick === tick) input++;
    ticks.push({ input, user: inputs[input].tick === tick, active: tick === current });
  }
  function locate(event: React.MouseEvent<HTMLDivElement>) {
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    return Math.max(0, Math.min(count - 1, Math.floor(y / step)));
  }
  function jump(index: number) {
    const row = inputs[index].row, node = viewport.current;
    if (!node || !node.contains(row)) return;
    const entry = row.querySelector('[data-entry-id]') ?? row;
    flushSync(() => entry.dispatchEvent(new Event('session-entry-reveal')));
    node.scrollTop += row.getBoundingClientRect().top - node.getBoundingClientRect().top;
    setHover(null);
  }
  const text = hover !== null && ticks[hover] && inputs[ticks[hover].input].row.dataset.overviewInput;
  return <div className="sticky top-0 z-10 h-0" style={{ marginInlineStart: 'calc(-1 * var(--conversation-gutter))' }}>
    <div className="conversation-overview" style={{ top: offset }} role="slider" tabIndex={0}
      aria-label="按用户输入定位" aria-orientation="vertical" aria-valuemin={1} aria-valuemax={inputs.length}
      aria-valuenow={selected + 1} aria-valuetext={inputs[selected].row.dataset.overviewInput}
      onKeyDown={event => {
        const target = { ArrowUp: selected - 1, ArrowDown: selected + 1, Home: 0, End: inputs.length - 1 }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        jump(Math.max(0, Math.min(inputs.length - 1, target)));
      }}
      onMouseMove={event => setHover(locate(event))} onMouseLeave={() => setHover(null)}
      onClick={event => jump(ticks[locate(event)].input)}>
      {ticks.map(({ user, active }, index) => {
        const distance = Math.min(Math.abs(first + index - current), hover === null ? Infinity : Math.abs(index - hover));
        const fade = Math.min(first > 0 ? index + 1 : 5, first + count < total ? count - index : 5, 5);
        return <div key={index} className="pointer-events-none relative flex items-center" style={{ height: step, opacity: distance === 0 ? 1 : fade / 5 }}>
          {user && <span className="absolute -left-1 size-0.5 rounded-full" style={{ background: inputColor }} />}
          <span className="h-0.5 rounded-full transition-[width] duration-100 motion-reduce:transition-none" style={{
            width: distance === 0 ? 26 : distance === 1 ? 19 : distance === 2 ? 12 : 6,
            background: active && user ? `linear-gradient(to right, ${inputColor} 6px, ${currentColor} 6px)`
              : active ? currentColor : user ? inputColor : 'var(--overview-tick, #d4d4d4)',
          }} />
        </div>;
      })}
      {text && hover !== null && <div className="pointer-events-none absolute left-full ml-1 w-[min(20rem,70vw)] rounded-xl border border-zinc-200 bg-white p-3 text-sm leading-5 text-zinc-800 shadow-lg"
        style={{ top: `clamp(0px, ${(hover + 0.5) * step}px - 3rem, max(0px, 100% - 6.75rem))` }}>
        <div className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</div>
      </div>}
    </div>
  </div>;
});
