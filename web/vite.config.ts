import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

// The preview answers with the same security rules as the live page, so the tests notice what they would block.
const vercel: { headers: { source: string; headers: { key: string; value: string }[] }[] } = JSON.parse(
  readFileSync(new URL("../vercel.json", import.meta.url), "utf-8"),
);
const everywhere = vercel.headers.find((rule) => rule.source === "/(.*)")!;

export default defineConfig({
  // An unknown address is a 404 and not the start page. Vercel shows 404.html there, the preview an empty page.
  appType: "mpa",
  // python -m trading_bot.server
  server: { proxy: { "/api": "http://127.0.0.1:5355" } },
  build: {
    target: "es2022",
    rolldownOptions: { input: ["index.html", "your-key.html", "404.html"] },
    // three.js alone is about 500 kB before compression.
    chunkSizeWarningLimit: 700,
  },
  preview: {
    headers: Object.fromEntries(everywhere.headers.map(({ key, value }) => [key, value])),
  },
});
