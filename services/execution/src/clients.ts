import {
  type CallOptions,
  type ClientUnaryCall,
  credentials,
  Metadata,
  type ServiceError,
} from "@grpc/grpc-js";
import { CatalogExecutionServiceClient, ExecutionJobServiceClient } from "@leetlab/contracts";

type Unary<Request, Response> = (
  request: Request,
  metadata: Metadata,
  options: CallOptions,
  callback: (error: ServiceError | null, result: Response) => void,
) => ClientUnaryCall;

export function createExecutionClients(practiceUrl: string, catalogUrl: string, secret: string) {
  const practice = new ExecutionJobServiceClient(practiceUrl, credentials.createInsecure());
  const catalog = new CatalogExecutionServiceClient(catalogUrl, credentials.createInsecure());
  function call<Request, Response>(method: Unary<Request, Response>, request: Request) {
    const metadata = new Metadata();
    metadata.set("x-leetlab-internal-token", secret);
    return new Promise<Response>((resolve, reject) => {
      method(request, metadata, { deadline: Date.now() + 2000 }, (error, result) =>
        error ? reject(error) : resolve(result),
      );
    });
  }
  return {
    claim: (id: string, delivery: number) => call(practice.claim.bind(practice), { id, delivery }),
    complete: (request: Parameters<ExecutionJobServiceClient["complete"]>[0]) =>
      call(practice.complete.bind(practice), request),
    getTestcases: (problemId: string, visibility: "PUBLIC" | "HIDDEN") =>
      call(catalog.getTestcasesForExecution.bind(catalog), { problemId, visibility }),
    close() {
      practice.close();
      catalog.close();
    },
  };
}

export type ExecutionClients = Omit<ReturnType<typeof createExecutionClients>, "close">;
