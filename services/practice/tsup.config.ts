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
  noExternal: [/^@leetlab\//],
  external: [
    "../node_modules/.prisma/practice-client/index.js",
    "../../node_modules/.prisma/practice-client/index.js",
  ],
});
