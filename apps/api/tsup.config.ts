import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const core = JSON.parse(readFileSync(new URL("../../packages/core/package.json", import.meta.url), "utf8")) as { dependencies: Record<string, string> };

// @vaani/core ships TypeScript source, so it is bundled in. Its npm dependencies stay external
// and are resolved from node_modules at runtime.
export default defineConfig({
  entry: ["src/server.ts", "src/worker.ts", "src/migrate.ts"],
  format: ["esm"],
  target: "node20",
  clean: true,
  noExternal: ["@vaani/core"],
  external: Object.keys(core.dependencies),
});
