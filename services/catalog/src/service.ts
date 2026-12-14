import type {
  AdminDraft,
  CatalogDraftContent,
  CatalogSolutions,
  CatalogTestcases,
  DraftRevision,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { BlobStore } from "./blob-store";
import type { ReferenceValidator } from "./reference-validator";
import {
  type AuthoringRepository,
  type CatalogRepository,
  type DraftRecord,
  type DraftSnapshot,
  draftConflict,
} from "./repository";

function adminDraft(row: DraftRecord): AdminDraft {
  const { content, testcases, solutions } = row;
  return {
    id: row.id,
    revision: row.revision,
    publishedVersion: row.publishedVersion,
    content,
    testcaseCount: testcases.length,
    solutionLanguages: solutions.map(({ language }) => language),
  };
}

function enforceUploadSize(value: unknown) {
  if (Buffer.byteLength(JSON.stringify(value)) > 768 * 1024) {
    throw new AppError({ code: "INVALID_ARGUMENT", message: "Artifact request exceeds 768 KiB" });
  }
}

export function createCatalogAuthoring(
  repository: AuthoringRepository,
  blobs: BlobStore,
  validator: ReferenceValidator,
) {
  async function current({ id, expectedRevision }: DraftRevision) {
    const row = await repository.find(id);
    if (row.revision !== expectedRevision) throw draftConflict();
    return row;
  }

  return {
    async get(id: string) {
      return adminDraft(await repository.find(id));
    },
    listVersions: repository.listVersions,
    async create(content: CatalogDraftContent, actor: string) {
      return adminDraft(await repository.create(content, actor));
    },
    async update(draft: DraftRevision, content: CatalogDraftContent, actor: string) {
      await current(draft);
      return adminDraft(await repository.change(draft, actor, { content }));
    },
    async setTestcases(draft: DraftRevision, testcases: CatalogTestcases, actor: string) {
      enforceUploadSize(testcases);
      await current(draft);
      const records: DraftSnapshot["testcases"] = [];
      const deadline = AbortSignal.timeout(20_000);
      const batchSize = 8;
      for (let start = 0; start < testcases.length; start += batchSize) {
        const batch = await Promise.all(
          testcases.slice(start, start + batchSize).map(async (testcase, index) => {
            const [input, expected] = await Promise.all([
              blobs.put(testcase.input, deadline),
              blobs.put(testcase.expectedOutput, deadline),
            ]);
            return {
              ordinal: start + index,
              visibility: testcase.visibility,
              weight: testcase.weight,
              inputRef: input.key,
              inputHash: input.hash,
              expectedRef: expected.key,
              expectedHash: expected.hash,
              sizeBytes: input.sizeBytes + expected.sizeBytes,
            };
          }),
        );
        records.push(...batch);
      }
      return adminDraft(await repository.change(draft, actor, { testcases: records }));
    },

    async setSolutions(draft: DraftRevision, solutions: CatalogSolutions, actor: string) {
      enforceUploadSize(solutions);
      await current(draft);
      const records = await Promise.all(
        solutions.map(async ({ code, language }) => {
          const { key, hash, sizeBytes } = await blobs.put(code);
          return { language, codeRef: key, hash, sizeBytes };
        }),
      );
      return adminDraft(await repository.change(draft, actor, { solutions: records }));
    },

    async publish(draft: DraftRevision, actor: string) {
      const row = await repository.find(draft.id);
      if (
        row.publishedRevision === row.revision &&
        (draft.expectedRevision === row.revision || draft.expectedRevision === row.revision - 1)
      ) {
        return { id: row.id, version: row.publishedVersion, revision: row.revision };
      }
      if (row.revision !== draft.expectedRevision) throw draftConflict();
      const { content, testcases, solutions } = row;
      if (!testcases.some(({ visibility }) => visibility === "HIDDEN") || solutions.length === 0) {
        throw new AppError({
          code: "INVALID_ARGUMENT",
          message: "Publishing requires a hidden testcase and a reference solution",
        });
      }
      if (
        !(await validator.validate({
          problemId: row.id,
          draftRevision: row.revision,
          testcases: testcases.map(
            ({ ordinal, inputRef, expectedRef, inputHash, expectedHash }) => ({
              ordinal,
              inputRef,
              expectedRef,
              inputHash,
              expectedHash,
            }),
          ),
          solutions: solutions.map(({ language, codeRef }) => ({ language, codeRef })),
        }))
      ) {
        throw new AppError({
          code: "INVALID_ARGUMENT",
          message: "Reference solutions failed validation",
        });
      }

      return repository.publish(draft, row, { content, testcases, solutions }, actor);
    },
    async delete(draft: DraftRevision, actor: string) {
      return repository.delete(draft, await current(draft), actor);
    },
  };
}

export type CatalogAuthoring = ReturnType<typeof createCatalogAuthoring>;

export class CatalogService {
  constructor(
    private readonly repository: CatalogRepository,
    readonly authoring: CatalogAuthoring,
  ) {}

  listProblems(query: Parameters<CatalogRepository["list"]>[0]) {
    return this.repository.list(query);
  }

  async getProblemPublic(id: string) {
    const problem = await this.repository.getPublic(id);
    if (!problem) throw new AppError({ code: "NOT_FOUND", message: "Problem not found" });
    return problem;
  }
}
