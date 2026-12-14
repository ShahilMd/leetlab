import { loadDotenv } from "@leetlab/config";
import { PrismaClient } from "../node_modules/.prisma/catalog-client/index.js";
import { patternSeeds } from "./pattern-seeds";

loadDotenv();

const db = new PrismaClient();
try {
  const result = await db.pattern.createMany({
    data: patternSeeds.map(({ slug, content, problemIds }) => ({
      slug,
      draft: content,
      draftProblemIds: problemIds,
    })),
    skipDuplicates: true,
  });
  console.log(`Created ${result.count} pattern drafts`);
} finally {
  await db.$disconnect();
}
