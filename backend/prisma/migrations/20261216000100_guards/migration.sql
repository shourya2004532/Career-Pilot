-- Rules that Prisma's schema language cannot express.

-- 1. Single-user safeguard --------------------------------------------------
INSERT INTO "AppConfig" ("id", "appMode", "updatedAt")
VALUES (1, 'single-user', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "AppConfig" ADD CONSTRAINT "AppConfig_single_row" CHECK ("id" = 1);
ALTER TABLE "AppConfig" ADD CONSTRAINT "AppConfig_mode" CHECK ("appMode" IN ('single-user', 'multi-user'));

-- The advisory lock serialises concurrent inserts. Each statement in a volatile
-- function takes a fresh snapshot, so the second insert sees the first one's row.
CREATE FUNCTION "enforce_single_user"() RETURNS trigger AS $$
DECLARE
  mode text;
BEGIN
  PERFORM pg_advisory_xact_lock(727001);
  SELECT "appMode" INTO mode FROM "AppConfig" WHERE "id" = 1;
  IF COALESCE(mode, 'single-user') = 'single-user' AND EXISTS (SELECT 1 FROM "User") THEN
    RAISE EXCEPTION 'SINGLE_USER_MODE: an account already exists'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql VOLATILE;

CREATE TRIGGER "User_single_user"
BEFORE INSERT ON "User"
FOR EACH ROW EXECUTE FUNCTION "enforce_single_user"();

-- 2. At most one live, verified or uncertain submission per application ------
CREATE UNIQUE INDEX "ApplicationSubmissionAttempt_one_open"
ON "ApplicationSubmissionAttempt" ("applicationId")
WHERE "status" IN ('STARTED', 'FILLED', 'SUBMITTING', 'VERIFIED', 'UNCERTAIN');

-- 3. At most one default original resume per user ----------------------------
CREATE UNIQUE INDEX "Resume_one_default" ON "Resume" ("userId") WHERE "isDefault";

-- 4. Value checks --------------------------------------------------------------
ALTER TABLE "JobMatch" ADD CONSTRAINT "JobMatch_score_range" CHECK ("score" BETWEEN 0 AND 100);
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_time_order" CHECK ("endsAt" >= "startsAt");
ALTER TABLE "UserBudget" ADD CONSTRAINT "UserBudget_not_negative" CHECK ("monthlyLimit" >= 0);
ALTER TABLE "AutomationJob" ADD CONSTRAINT "AutomationJob_attempts" CHECK ("attempts" >= 0 AND "maxAttempts" > 0);
