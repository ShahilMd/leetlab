import { credentials, Metadata } from "@grpc/grpc-js";
import {
  type CreatePatternRequest,
  type ListLinkedProblemsRequest,
  type ListPatternsRequest,
  PatternAuthoringServiceClient,
  type PatternRevision,
  PatternServiceClient,
  type UpdatePatternRequest,
} from "@leetlab/contracts";
import { invoke } from "./grpc-client";

export function createPatternClient(url: string) {
  const reader = new PatternServiceClient(url, credentials.createInsecure());
  const author = new PatternAuthoringServiceClient(url, credentials.createInsecure());
  function authorization(token: string) {
    const metadata = new Metadata();
    metadata.set("authorization", `Bearer ${token}`);
    return metadata;
  }
  return {
    list: (input: ListPatternsRequest) => invoke(reader.listPatterns.bind(reader), input, 500),
    detail: (slug: string) => invoke(reader.getPattern.bind(reader), { slug }, 500),
    linked: (input: ListLinkedProblemsRequest) =>
      invoke(reader.listLinkedProblems.bind(reader), input, 500),
    create: (input: CreatePatternRequest, token: string) =>
      invoke(author.createPattern.bind(author), input, 2000, authorization(token)),
    preview: (id: string, token: string) =>
      invoke(author.previewPattern.bind(author), { id }, 2000, authorization(token)),
    update: (input: UpdatePatternRequest, token: string) =>
      invoke(author.updatePattern.bind(author), input, 2000, authorization(token)),
    publish: (input: PatternRevision, token: string) =>
      invoke(author.publishPattern.bind(author), input, 2000, authorization(token)),
    close() {
      reader.close();
      author.close();
    },
  };
}

export type PatternClient = Omit<ReturnType<typeof createPatternClient>, "close">;
