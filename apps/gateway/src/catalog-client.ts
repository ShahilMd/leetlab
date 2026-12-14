import { credentials } from "@grpc/grpc-js";
import {
  CatalogServiceClient,
  HealthServiceClient,
  type ListProblemsRequest,
  type ListProblemsResponse,
  type PingResponse,
  type PublicProblem,
} from "@leetlab/contracts";
import { invoke } from "./grpc-client";

export interface CatalogClient {
  ping?(message: string): Promise<PingResponse>;
  listProblems(input: ListProblemsRequest): Promise<ListProblemsResponse>;
  getProblem(id: string): Promise<PublicProblem>;
}

export function createCatalogClient(url: string): CatalogClient & { close(): void } {
  const client = new CatalogServiceClient(url, credentials.createInsecure());
  const health = new HealthServiceClient(url, credentials.createInsecure());
  return {
    ping: (message) => invoke(health.ping.bind(health), { message }, 300),
    listProblems: (input) => invoke(client.listProblems.bind(client), input, 300),
    getProblem: (id) => invoke(client.getProblemPublic.bind(client), { id }, 300),
    close: () => {
      client.close();
      health.close();
    },
  };
}
