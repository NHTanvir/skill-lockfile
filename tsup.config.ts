import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cli: "src/cli.ts" },
  format: ["esm"],
  outDir: "lib",
  target: "node22",
  clean: true,
  banner: { js: "#!/usr/bin/env node" },
});
