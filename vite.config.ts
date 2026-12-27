import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import pkg from "./package.json";
import { manual } from "./scripts/manual-plugin";

// ビルド版は CSP で外部通信を禁止する（開発時は HMR のため付けない）
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src data:; base-uri 'none'; form-action 'none'";

export default defineConfig({
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [solid(), manual(), {
    name: "csp",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: csp }, injectTo: "head-prepend" }],
  }],
});
