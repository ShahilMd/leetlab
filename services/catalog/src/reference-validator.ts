import { credentials, Metadata, status } from "@grpc/grpc-js";
import {
  ReferenceValidationServiceClient,
  type ValidateReferenceSolutionsRequest,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";

export interface ReferenceValidator {
  validate(request: ValidateReferenceSolutionsRequest): Promise<boolean>;
  close(): void;
}

export function createReferenceValidator(url?: string, secret?: string): ReferenceValidator {
  const client = url && new ReferenceValidationServiceClient(url, credentials.createInsecure());
  return {
    async validate(request) {
      if (!client) {
        throw new AppError({
          code: "UNAVAILABLE",
          message: "Reference validation requires an execution service",
        });
      }
      const metadata = new Metadata();
      if (secret) metadata.set("x-leetlab-execution-token", secret);
      return new Promise((resolve, reject) => {
        client.validateReferenceSolutions(
          request,
          metadata,
          { deadline: Date.now() + 20_000 },
          (error, result) => {
            if (error) {
              reject(
                new AppError({
                  code:
                    error.code === status.DEADLINE_EXCEEDED ? "DEADLINE_EXCEEDED" : "UNAVAILABLE",
                  message: "Reference validation did not complete",
                  cause: error,
                }),
              );
              return;
            }
            resolve(result?.passed === true);
          },
        );
      });
    },
    close() {
      if (client) client.close();
    },
  };
}
