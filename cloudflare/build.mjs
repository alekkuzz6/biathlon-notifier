import { copyFile, mkdir, writeFile } from "node:fs/promises";

const output = new URL("./.cloudflare/output/v1/", import.meta.url);
const target = new URL("workers/default/", output);
const name = "biathlon-notifier";
const databaseId = process.env.BIATHLON_D1_ID;
if (!databaseId) throw new Error("Set BIATHLON_D1_ID to the target database ID");
const config = {
  name,
  compatibilityDate: "2026-12-12",
  workersDev: false,
  previewUrls: false,
  observability: { enabled: true, traces: { enabled: true } },
  env: { DB: { type: "d1", id: databaseId } },
  triggers: [{ type: "scheduled", schedule: "* * * 1-4,11-12 *" }],
  manifest: { type: "complete", mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm" } } },
};

await mkdir(new URL("bundle/", target), { recursive: true });
await Promise.all([
  writeFile(new URL("config.json", output), JSON.stringify({ buildContext: { isPreview: false } })),
  writeFile(new URL("worker.config.json", target), JSON.stringify(config)),
  copyFile(new URL("./worker.mjs", import.meta.url), new URL("bundle/worker.mjs", target)),
]);
