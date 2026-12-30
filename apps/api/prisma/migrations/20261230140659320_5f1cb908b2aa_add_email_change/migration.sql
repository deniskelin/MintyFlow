-- CreateTable
CREATE TABLE "EmailChange" (
    "userId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "hash" TEXT NOT NULL,
    "expires" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "requestedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailChange_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "EmailChange" ADD CONSTRAINT "EmailChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
