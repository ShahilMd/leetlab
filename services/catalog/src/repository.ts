import type {
  CatalogDraftContent,
  DraftRevision,
  ListProblemsResponse,
  ListVersionsResponse,
  PublicProblem,
  PublishedRevision,
  problemListQuerySchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { z } from "zod";

export type ListQuery = z.infer<typeof problemListQuerySchema>;

export interface CatalogRepository {
  list(query: ListQuery): Promise<ListProblemsResponse>;
  getPublic(id: string): Promise<PublicProblem | null>;
}

export interface DraftSnapshot {
  content: CatalogDraftContent;
  testcases: {
    ordinal: number;
    visibility: "PUBLIC" | "HIDDEN";
    inputRef: string;
    expectedRef: string;
    inputHash: string;
    expectedHash: string;
    sizeBytes: number;
    weight: number;
  }[];
  solutions: { language: string; codeRef: string; hash?: string; sizeBytes?: number }[];
}

export interface DraftRecord extends DraftSnapshot {
  id: string;
  revision: number;
  publishedVersion: number;
  publishedRevision: number;
}

export interface AuthoringRepository {
  find(id: string): Promise<DraftRecord>;
  create(content: CatalogDraftContent, actor: string): Promise<DraftRecord>;
  change(
    draft: DraftRevision,
    actor: string,
    changes: Partial<DraftSnapshot>,
  ): Promise<DraftRecord>;
  listVersions(
    id: string,
    beforeVersion: number | undefined,
    limit: number,
  ): Promise<ListVersionsResponse>;
  publish(
    draft: DraftRevision,
    row: DraftRecord,
    snapshot: DraftSnapshot,
    actor: string,
  ): Promise<PublishedRevision>;
  delete(draft: DraftRevision, row: DraftRecord, actor: string): Promise<PublishedRevision>;
}

export function draftConflict(
  message = "Draft revision changed. Retrieve the latest draft and retry.",
): AppError {
  return new AppError({ code: "CONFLICT", message });
}
