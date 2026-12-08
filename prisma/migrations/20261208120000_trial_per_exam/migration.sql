-- One Premium Trial per student PER EXAM (was: one per student for life).
-- Index-only change: no row is inserted, updated or deleted. Every existing row
-- already satisfies the new keys (old keys were stricter), so the new unique
-- indexes always build. New keys are created before the old ones are dropped.
CREATE UNIQUE INDEX "StudentPremiumTrial_studentId_examId_key" ON "StudentPremiumTrial"("studentId", "examId");
CREATE UNIQUE INDEX "StudentPremiumTrial_mobile_examId_key" ON "StudentPremiumTrial"("mobile", "examId");
DROP INDEX "StudentPremiumTrial_studentId_key";
DROP INDEX "StudentPremiumTrial_mobile_key";
