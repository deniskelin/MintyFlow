ALTER TABLE "Operation" ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "OperationTemplate" (
    "id" UUID NOT NULL,
    "portfolioId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "OperationTemplate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CategorySplit" (
    "operationId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "amount" BIGINT NOT NULL,

    CONSTRAINT "CategorySplit_pkey" PRIMARY KEY ("operationId","categoryId")
);

CREATE UNIQUE INDEX "OperationTemplate_portfolioId_name_key" ON "OperationTemplate"("portfolioId", "name");

ALTER TABLE "OperationTemplate" ADD CONSTRAINT "OperationTemplate_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CategorySplit" ADD CONSTRAINT "CategorySplit_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "Operation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CategorySplit" ADD CONSTRAINT "CategorySplit_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "CategorySplit" ADD CONSTRAINT "CategorySplit_positive" CHECK ("amount" > 0);
