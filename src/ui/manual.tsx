import { createResource, For, onMount, Show } from "solid-js";

/** docs/manual.md をアプリ内に表示する。本文は開いたときに読み込む */
export function Manual(p: { close: () => void }) {
  let dialog!: HTMLDialogElement, body!: HTMLDivElement;
  const [sections] = createResource(() => import("virtual:manual").then((m) => m.default));
  onMount(() => dialog.showModal());
  return (
    <dialog ref={dialog} class="manual" aria-label="使い方マニュアル" onClose={p.close}>
      <div class="manual-head">
        <h2>使い方マニュアル</h2>
        <button class="icon" aria-label="閉じる" title="閉じる (Esc)" onClick={() => dialog.close()}>×</button>
      </div>
      <div class="manual-main">
        <div class="manual-toc">
          <For each={sections()}>{(s, i) => <button onClick={() => body.children[i()].scrollIntoView()}>{s.title}</button>}</For>
        </div>
        <div class="manual-body" ref={body}>
          <Show when={sections()} fallback={<p>読み込んでいます…</p>}>
            <For each={sections()}>{(s) => <section innerHTML={s.html} />}</For>
          </Show>
        </div>
      </div>
    </dialog>
  );
}
