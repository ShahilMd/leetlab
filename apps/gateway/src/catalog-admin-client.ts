import { credentials, Metadata } from "@grpc/grpc-js";
import {
  type AdminDraft,
  CatalogAdminServiceClient,
  type CatalogDraftContent,
  type CatalogSolutions,
  type CatalogTestcases,
  type DraftRevision,
  type ListVersionsRequest,
  type ListVersionsResponse,
  type PublishedRevision,
} from "@leetlab/contracts";
import { invoke } from "./grpc-client";

export interface CatalogAdminClient {
  listVersions(input: ListVersionsRequest, token: string): Promise<ListVersionsResponse>;
  get(id: string, token: string): Promise<AdminDraft>;
  create(content: CatalogDraftContent, token: string): Promise<AdminDraft>;
  update(draft: DraftRevision, content: CatalogDraftContent, token: string): Promise<AdminDraft>;
  setTestcases(
    draft: DraftRevision,
    testcases: CatalogTestcases,
    token: string,
  ): Promise<AdminDraft>;
  setSolutions(
    draft: DraftRevision,
    solutions: CatalogSolutions,
    token: string,
  ): Promise<AdminDraft>;
  publish(draft: DraftRevision, token: string): Promise<PublishedRevision>;
  delete(draft: DraftRevision, token: string): Promise<PublishedRevision>;
}

function authorization(token: string) {
  const metadata = new Metadata();
  metadata.set("authorization", `Bearer ${token}`);
  return metadata;
}

export function createCatalogAdminClient(url: string): CatalogAdminClient & { close(): void } {
  const client = new CatalogAdminServiceClient(url, credentials.createInsecure());
  return {
    listVersions: (input, token) =>
      invoke(client.listVersions.bind(client), input, 2_000, authorization(token)),
    get: (id, token) => invoke(client.getDraft.bind(client), { id }, 2_000, authorization(token)),
    create: (content, token) =>
      invoke(client.createDraft.bind(client), { content }, 2_000, authorization(token)),
    update: (draft, content, token) =>
      invoke(client.updateDraft.bind(client), { draft, content }, 2_000, authorization(token)),
    setTestcases: (draft, testcases, token) =>
      invoke(client.setTestcases.bind(client), { draft, testcases }, 30_000, authorization(token)),
    setSolutions: (draft, solutions, token) =>
      invoke(
        client.setReferenceSolutions.bind(client),
        { draft, solutions },
        10_000,
        authorization(token),
      ),
    publish: (draft, token) =>
      invoke(client.publish.bind(client), draft, 25_000, authorization(token)),
    delete: (draft, token) =>
      invoke(client.delete.bind(client), draft, 2_000, authorization(token)),
    close: () => client.close(),
  };
}
