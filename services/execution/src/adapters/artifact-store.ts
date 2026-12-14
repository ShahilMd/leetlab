import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { AppError } from "@leetlab/errors";

export interface ArtifactStore {
  read(ref: string, signal: AbortSignal): Promise<string>;
}

export const artifactRef = /^catalog\/sha256\/([a-f0-9]{64})$/;

export function createArtifactStore(client: S3Client, bucket: string): ArtifactStore {
  return {
    async read(ref, signal) {
      const match = artifactRef.exec(ref);
      if (!match)
        throw new AppError({ code: "INVALID_ARGUMENT", message: "Invalid artifact reference" });
      try {
        const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: ref }), {
          abortSignal: signal,
        });
        if (!(result.Body instanceof Readable)) throw new Error("Artifact body is missing");
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of result.Body) {
          const bytes = Buffer.from(chunk);
          length += bytes.length;
          if (length > 65_536) throw new Error("Artifact exceeds byte limit");
          chunks.push(bytes);
        }
        const bytes = Buffer.concat(chunks);
        if (createHash("sha256").update(bytes).digest("hex") !== match[1]) {
          throw new Error("Artifact checksum failed");
        }
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        signal.throwIfAborted();
        throw new AppError({
          code: "UNAVAILABLE",
          message: "Could not read or verify catalog artifact",
        });
      }
    },
  };
}
