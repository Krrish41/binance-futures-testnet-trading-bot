import { defineConfig } from "@playwright/test";

const PORT = 5354;

export default defineConfig({
  testDir: "tests/browser",
  outputDir: "test-results",
  fullyParallel: true,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env["CI"],
  reporter: "line",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    channel: process.env["CI"] ? "chromium" : "msedge",
    // The coin is drawn by the processor where there is no graphics card. NO_GPU=1 tries that on any computer.
    launchOptions: { args: ["--enable-unsafe-swiftshader", ...(process.env["NO_GPU"] ? ["--disable-gpu"] : [])] },
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    port: PORT,
  },
});
