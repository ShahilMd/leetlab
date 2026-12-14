CREATE TABLE "catalog"."catalog_generation" (
    "id" INTEGER NOT NULL,
    "epoch" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "catalog_generation_pkey" PRIMARY KEY ("id")
);

INSERT INTO "catalog"."catalog_generation" ("id") VALUES (1);
