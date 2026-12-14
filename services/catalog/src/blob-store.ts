import { createHash } from "node:crypto";
import { PutObjectCommand, type S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { AppError } from "@leetlab/errors";

export interface BlobStore {
  put(
    value: string,
    deadline?: AbortSignal,
  ): Promise<{ key: string; hash: string; sizeBytes: number }>;
}

export function createBlobStore(client: S3Client, bucket: string): BlobStore {
  return {
    async put(value, deadline) {
      const body = Buffer.from(value, "utf8");
      if (body.length > 65_536) {
        throw new AppError({ code: "INVALID_ARGUMENT", message: "Blob exceeds 64 KiB" });
      }
      const hash = createHash("sha256").update(body).digest("hex");
      const key = `catalog/sha256/${hash}`;
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: body,
            ContentType: "application/octet-stream",
            IfNoneMatch: "*",
          }),
          {
            abortSignal: deadline
              ? AbortSignal.any([deadline, AbortSignal.timeout(5_000)])
              : AbortSignal.timeout(5_000),
          },
        );
      } catch (error) {
        if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412)) {
          throw new AppError({
            code: "UNAVAILABLE",
            message: "Catalog storage is unavailable",
            cause: error,
          });
        }
      }
      return { key, hash, sizeBytes: body.length };
    },
  };
}
