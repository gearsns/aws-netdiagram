// docs/manual.md を見出しごとの HTML にして、virtual:manual として読み込めるようにする（画像は埋め込むので、CSP はそのまま厳しくできる）
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { marked } from "marked";
import type { Plugin } from "vite";

const ID = "virtual:manual";

function sections(add: (file: string) => void) {
  const source = resolve("docs/manual.md");
  add(source);
  // 最初の見出しより前は「はじめに」にする
  return readFileSync(source, "utf8").replace(/^# .*$/m, "## はじめに").split(/^(?=## )/m).filter((s) => s.trim()).map((part) => {
    const title = part.match(/^## (.*)$/m)![1].trim();
    const html = (marked.parse(part, { async: false }) as string).replace(/src="(images\/[^"]+\.png)"/g, (all, path) => {
      const file = resolve("docs", path); // 撮影前は画像がないので、そのまま残す
      if (!existsSync(file)) return all;
      add(file);
      return `src="data:image/png;base64,${readFileSync(file).toString("base64")}"`;
    });
    return { title, html };
  });
}

export const manual = (): Plugin => ({
  name: "manual",
  resolveId: (id) => (id === ID ? "\0" + ID : undefined),
  load(id) {
    if (id === "\0" + ID) return `export default ${JSON.stringify(sections((f) => this.addWatchFile(f)))};`;
  },
});
