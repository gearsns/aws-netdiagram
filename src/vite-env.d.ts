/// <reference types="vite/client" />

/** package.json の version（vite.config.ts の define で埋め込む） */
declare const __APP_VERSION__: string;

/** docs/manual.md（scripts/manual-plugin.ts が作る） */
declare module "virtual:manual" {
  const sections: { title: string; html: string }[];
  export default sections;
}
