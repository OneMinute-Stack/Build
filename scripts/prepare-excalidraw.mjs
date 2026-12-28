import { patchExcalidrawBold } from "./patch-excalidraw-bold.mjs";
import { patchExcalidrawLinks } from "./patch-excalidraw-links.mjs";
import { cp, mkdir, rm } from "node:fs/promises";

// Keep the package's fonts local in both Vite development and Tauri builds.
const destination = new URL("../public/excalidraw/fonts/", import.meta.url);
await mkdir(destination, { recursive: true });
await cp(new URL("../node_modules/@excalidraw/excalidraw/dist/prod/fonts/", import.meta.url), destination, { recursive: true });
// The canvas never offers this server-side font, and its version 1 is under the GPL.
await rm(new URL("Liberation/", destination), { recursive: true, force: true });

await patchExcalidrawBold();
await patchExcalidrawLinks();
