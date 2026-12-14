import type { PrismaClient } from "../../node_modules/.prisma/catalog-client/index.js";

export function createCatalogOutbox(db: PrismaClient) {
  return {
    pending: () =>
      db.catalogOutbox.findMany({
        where: { deliveredAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, problemId: true, version: true, operation: true, subject: true },
        take: 50,
      }),
    markDelivered: (id: string) =>
      db.catalogOutbox.updateMany({
        where: { id, deliveredAt: null },
        data: { deliveredAt: new Date() },
      }),
  };
}

export type CatalogOutbox = ReturnType<typeof createCatalogOutbox>;
