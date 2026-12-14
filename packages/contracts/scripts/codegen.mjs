import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const protoRoot = join(packageRoot, "proto");
const outDir = join(packageRoot, "src/generated");
const plugin = join(packageRoot, "node_modules/.bin/protoc-gen-ts_proto");

function walkProtoFiles(dir) {
  const entries = readdirSync(dir);

  return entries.flatMap((entry) => {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      return walkProtoFiles(fullPath);
    }
    return entry.endsWith(".proto") ? [fullPath] : [];
  });
}

mkdirSync(outDir, { recursive: true });

const protoFiles = walkProtoFiles(protoRoot).map((file) => relative(protoRoot, file));

execFileSync(
  "protoc",
  [
    `-I${protoRoot}`,
    `--plugin=protoc-gen-ts_proto=${plugin}`,
    `--ts_proto_out=${outDir}`,
    "--ts_proto_opt=outputServices=grpc-js,esModuleInterop=true,useOptionals=messages,env=node",
    ...protoFiles,
  ],
  { stdio: "inherit" },
);

console.log(`Generated ${protoFiles.length} proto file(s) into ${outDir}`);
