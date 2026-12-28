import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
// @ts-expect-error type error without @types/node package
import { createHash } from "node:crypto";
// @ts-expect-error local build script has no declaration file
import { patchExcalidrawBold } from "./scripts/patch-excalidraw-bold.mjs";
// @ts-expect-error local build script has no declaration file
import { patchExcalidrawLinks } from "./scripts/patch-excalidraw-links.mjs";
const host = process.env.TAURI_DEV_HOST;
const canvasPatchVersion = createHash("sha256")
  .update(readFileSync(new URL("./scripts/patch-excalidraw-bold.mjs", import.meta.url)))
  .update(readFileSync(new URL("./scripts/patch-excalidraw-links.mjs", import.meta.url)))
  .digest("hex");

// https://vite.dev/config/
export default defineConfig(async ({ command, mode }) => {
  await patchExcalidrawBold();
  await patchExcalidrawLinks();
  return ({
  plugins: [react()],
  // Temporary development preview: expose only this flag, never the full .env.
  define: {
    "import.meta.env.ONBOARDING": JSON.stringify(command === "serve" && loadEnv(mode, process.cwd(), "ONBOARDING").ONBOARDING === "true"),
  },
  // Include local vendor patches in Vite's dependency cache fingerprint.
  // Otherwise an unchanged lockfile keeps serving the old canvas controls.
  optimizeDeps: {
    esbuildOptions: {
      define: { __OMS_CANVAS_PATCH_VERSION__: JSON.stringify(canvasPatchVersion) },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
});
});
