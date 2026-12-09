-- CreateTable
CREATE TABLE "MobileRetiredRefreshToken" (
    "tokenHash" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "retiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MobileRetiredRefreshToken_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "MobileRateEvent" (
    "id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MobileRateEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MobilePushToken" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "MobilePushToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreTransaction" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "originalTransactionId" TEXT,
    "storeProductId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "entitlementId" TEXT,
    "environment" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MobileRetiredRefreshToken_sessionId_idx" ON "MobileRetiredRefreshToken"("sessionId");

-- CreateIndex
CREATE INDEX "MobileRateEvent_bucket_key_createdAt_idx" ON "MobileRateEvent"("bucket", "key", "createdAt");

-- CreateIndex
CREATE INDEX "MobileRateEvent_createdAt_idx" ON "MobileRateEvent"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MobilePushToken_token_key" ON "MobilePushToken"("token");

-- CreateIndex
CREATE INDEX "MobilePushToken_studentId_revokedAt_idx" ON "MobilePushToken"("studentId", "revokedAt");

-- CreateIndex
CREATE INDEX "MobilePushToken_deviceId_idx" ON "MobilePushToken"("deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreTransaction_entitlementId_key" ON "StoreTransaction"("entitlementId");

-- CreateIndex
CREATE INDEX "StoreTransaction_studentId_idx" ON "StoreTransaction"("studentId");

-- CreateIndex
CREATE INDEX "StoreTransaction_originalTransactionId_idx" ON "StoreTransaction"("originalTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreTransaction_platform_transactionId_key" ON "StoreTransaction"("platform", "transactionId");

-- AddForeignKey
ALTER TABLE "MobileRetiredRefreshToken" ADD CONSTRAINT "MobileRetiredRefreshToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StudentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilePushToken" ADD CONSTRAINT "MobilePushToken_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilePushToken" ADD CONSTRAINT "MobilePushToken_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "StudentDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransaction" ADD CONSTRAINT "StoreTransaction_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransaction" ADD CONSTRAINT "StoreTransaction_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransaction" ADD CONSTRAINT "StoreTransaction_entitlementId_fkey" FOREIGN KEY ("entitlementId") REFERENCES "StudentEntitlement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

