// コメントの右クリックメニュー
import { For, Show } from "solid-js";
import { NOTE_COLORS } from "../io/export";

export type NoteAction = "edit" | "copy" | "cut" | "duplicate" | "paste" | "front" | "forward" | "backward" | "back" | "delete";
type Item = [NoteAction, string, string];
const GROUPS: Item[][] = [
  [["edit", "文字を編集", "Enter"]],
  [["copy", "コピー", "Ctrl+C"], ["cut", "切り取り", "Ctrl+X"], ["duplicate", "複製", "Ctrl+D"], ["paste", "貼り付け", "Ctrl+V"]],
  [["front", "最前面へ", "Ctrl+Shift+]"], ["forward", "前面へ", "Ctrl+]"], ["backward", "背面へ", "Ctrl+["], ["back", "最背面へ", "Ctrl+Shift+["]],
];

/** onNote はコメントの上で開いたか（そうでなければ貼り付けだけ） */
export function NoteMenu(p: { x: number; y: number; onNote: boolean; color?: string; canPaste: boolean; onAction: (a: NoteAction) => void; onColor: (c: string) => void }) {
  const item = ([action, label, key]: Item) => <button role="menuitem" disabled={action === "paste" && !p.canPaste} onClick={() => p.onAction(action)}><span>{label}</span><kbd>{key}</kbd></button>;
  return <div class="context" role="menu" onContextMenu={(e) => e.preventDefault()}
    // 画面の端では、内側に収める
    ref={(el) => queueMicrotask(() => { el.style.left = `${Math.max(4, Math.min(p.x, innerWidth - el.offsetWidth - 4))}px`; el.style.top = `${Math.max(4, Math.min(p.y, innerHeight - el.offsetHeight - 4))}px`; })}>
    <Show when={p.onNote} fallback={item(GROUPS[1][3])}>
      <For each={GROUPS}>{(g) => <div class="group">{g.map(item)}</div>}</For>
      <div class="group swatches">
        <For each={Object.entries(NOTE_COLORS)}>{([id, c]) =>
          <button role="menuitemradio" aria-label={c.label} title={c.label} aria-checked={(p.color ?? "default") === id} style={{ background: c.fill }} onClick={() => p.onColor(id)}>{id === "default" ? "標" : ""}</button>}</For>
      </div>
      <div class="group">{item(["delete", "削除", "Delete"])}</div>
    </Show>
  </div>;
}
