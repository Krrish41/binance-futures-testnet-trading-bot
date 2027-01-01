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
    // With NO_GPU=1 the processor draws and says it was a graphics card, as on the computers of GitHub.
    launchOptions: { args: ["--enable-unsafe-swiftshader", ...(process.env["NO_GPU"] ? ["--use-angle=swiftshader"] : [])] },
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    port: PORT,
    // Building takes a second, and much longer while other programs keep the computer busy.
    timeout: 240_000,
  },
});
