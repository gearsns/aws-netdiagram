// 資源・枠・余白の右クリックメニュー
import { For } from "solid-js";

export type MenuItem = { label: string; key?: string; disabled?: boolean; run: () => void };

export function ObjectMenu(p: { x: number; y: number; groups: MenuItem[][]; onClose: () => void }) {
  return <div class="context" role="menu" onContextMenu={(e) => e.preventDefault()}
    ref={(el) => queueMicrotask(() => { el.style.left = `${Math.max(4, Math.min(p.x, innerWidth - el.offsetWidth - 4))}px`; el.style.top = `${Math.max(4, Math.min(p.y, innerHeight - el.offsetHeight - 4))}px`; })}>
    <For each={p.groups}>{(g) => <div class="group"><For each={g}>{(i) =>
      <button role="menuitem" disabled={i.disabled} onClick={() => { p.onClose(); i.run(); }}><span>{i.label}</span><kbd>{i.key}</kbd></button>}</For></div>}</For>
  </div>;
}
