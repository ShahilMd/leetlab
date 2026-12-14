import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  sourcemap: true,
  clean: true,
  banner: {
    js: 'import { createRequire as __leetlabCreateRequire } from "node:module"; const require = __leetlabCreateRequire(import.meta.url);',
  },
  // Workspace packages ship TypeScript source; bundle them into the artifact so
  // production does not depend on a build step per package.
  noExternal: [/^@leetlab\//],
});
