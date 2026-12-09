-- Migration: Employee Resignation & Exit Management (resignations)
-- Run in Supabase SQL Editor or via Supabase CLI migrations

CREATE TABLE IF NOT EXISTS public."resignations" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee_id TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public."resignations" ENABLE ROW LEVEL SECURITY;

-- Service role full access & organization-scoped read policy
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'resignations' AND policyname = 'resignations_service_role_all'
  ) THEN
    CREATE POLICY "resignations_service_role_all"
      ON public."resignations"
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_resignations_org" ON public."resignations" (organization);
CREATE INDEX IF NOT EXISTS "idx_resignations_status" ON public."resignations" (status);
CREATE INDEX IF NOT EXISTS "idx_resignations_doc_gin" ON public."resignations" USING GIN (doc);
CREATE INDEX IF NOT EXISTS "idx_resignations_org_status" ON public."resignations" (organization, status, created_at DESC);

NOTIFY pgrst, 'reload schema';
