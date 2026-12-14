import { credentials } from "@grpc/grpc-js";
import {
  CatalogServiceClient,
  type ListProblemsRequest,
  type ListProblemsResponse,
  type PublicProblem,
} from "@leetlab/contracts";
import { invoke } from "./grpc-client";

export interface CatalogClient {
  listProblems(input: ListProblemsRequest): Promise<ListProblemsResponse>;
  getProblem(id: string): Promise<PublicProblem>;
}

export function createCatalogClient(url: string): CatalogClient & { close(): void } {
  const client = new CatalogServiceClient(url, credentials.createInsecure());
  return {
    listProblems: (input) => invoke(client.listProblems.bind(client), input, 300),
    getProblem: (id) => invoke(client.getProblemPublic.bind(client), { id }, 300),
    close: () => client.close(),
  };
}
