-- Mobile push M4: per-student push preferences, delivery log (idempotency key = studentId+eventKey), Expo tickets.
-- Additive only. Applied to scratch mts_mobile_flows; production needs owner approval.

-- CreateTable
CREATE TABLE "MobilePushPreference" (
    "studentId" TEXT NOT NULL,
    "examAnnouncements" BOOLEAN NOT NULL DEFAULT true,
    "testReminders" BOOLEAN NOT NULL DEFAULT true,
    "results" BOOLEAN NOT NULL DEFAULT true,
    "premiumAccess" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MobilePushPreference_pkey" PRIMARY KEY ("studentId")
);

-- CreateTable
CREATE TABLE "MobilePushDelivery" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "skipReason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MobilePushDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MobilePushTicket" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "ticketId" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "receiptCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MobilePushTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MobilePushDelivery_status_nextAttemptAt_idx" ON "MobilePushDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "MobilePushDelivery_studentId_createdAt_idx" ON "MobilePushDelivery"("studentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MobilePushDelivery_studentId_eventKey_key" ON "MobilePushDelivery"("studentId", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "MobilePushTicket_ticketId_key" ON "MobilePushTicket"("ticketId");

-- CreateIndex
CREATE INDEX "MobilePushTicket_status_createdAt_idx" ON "MobilePushTicket"("status", "createdAt");

-- CreateIndex
CREATE INDEX "MobilePushTicket_deliveryId_idx" ON "MobilePushTicket"("deliveryId");

-- AddForeignKey
ALTER TABLE "MobilePushPreference" ADD CONSTRAINT "MobilePushPreference_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilePushDelivery" ADD CONSTRAINT "MobilePushDelivery_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilePushTicket" ADD CONSTRAINT "MobilePushTicket_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "MobilePushDelivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
