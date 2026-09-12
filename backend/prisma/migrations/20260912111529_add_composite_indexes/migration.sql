-- CreateIndex: composite index on CheckResult for trend/modal queries
CREATE INDEX IF NOT EXISTS "CheckResult_queryId_checkedAt_idx" ON "CheckResult"("queryId", "checkedAt" DESC);

-- CreateIndex: composite index on SecondaryCheckResult for trend/modal queries (site-aware)
CREATE INDEX IF NOT EXISTS "SecondaryCheckResult_queryId_site_checkedAt_idx" ON "SecondaryCheckResult"("queryId", "site", "checkedAt" DESC);
