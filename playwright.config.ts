import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: "http://localhost:4173", viewport: { width: 1600, height: 1000 }, trace: "retain-on-failure" },
  // CSP 込みのビルド版を対象にする
  webServer: { command: "pnpm build && pnpm preview --port 4173 --strictPort", url: "http://localhost:4173", reuseExistingServer: false },
});
