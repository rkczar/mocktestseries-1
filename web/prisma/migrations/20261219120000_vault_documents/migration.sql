-- CreateEnum
CREATE TYPE "VaultDocumentStatus" AS ENUM ('UPLOADING', 'UPLOADED', 'REJECTED', 'DELETED');

-- CreateTable
CREATE TABLE "VaultDocument" (
    "id" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "ext" TEXT NOT NULL,
    "mime" TEXT,
    "declaredBytes" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "sha256" TEXT,
    "storageKey" TEXT,
    "status" "VaultDocumentStatus" NOT NULL DEFAULT 'UPLOADING',
    "pageCount" INTEGER,
    "errorMessage" TEXT,
    "uploadedById" TEXT NOT NULL,
    "assemblingAt" TIMESTAMP(3),
    "uploadedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaultDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VaultDocument_status_createdAt_idx" ON "VaultDocument"("status", "createdAt");

-- CreateIndex
CREATE INDEX "VaultDocument_sha256_idx" ON "VaultDocument"("sha256");

-- CreateIndex
CREATE INDEX "VaultDocument_storageKey_idx" ON "VaultDocument"("storageKey");
