-- Migration: Create agent_spreadsheets table (Phase 1 - Private per-agent spreadsheets)
-- Each authenticated agent/user can create and manage multiple private spreadsheets
-- scoped to their own user_id and organization_id with strict RLS and live auto-save.

CREATE TABLE IF NOT EXISTS public.agent_spreadsheets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Untitled Spreadsheet',
    workbook_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    sheet_count INTEGER NOT NULL DEFAULT 1,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for fast per-agent listing and org-scoped foreign key lookups
CREATE INDEX IF NOT EXISTS idx_agent_spreadsheets_user_updated
    ON public.agent_spreadsheets (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_spreadsheets_org
    ON public.agent_spreadsheets (organization_id);

-- Auto-update updated_at trigger
CREATE OR REPLACE FUNCTION public.set_agent_spreadsheets_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agent_spreadsheets_updated_at ON public.agent_spreadsheets;
CREATE TRIGGER trg_agent_spreadsheets_updated_at
    BEFORE UPDATE ON public.agent_spreadsheets
    FOR EACH ROW
    EXECUTE FUNCTION public.set_agent_spreadsheets_updated_at();

-- Grants for Supabase Data API
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_spreadsheets TO authenticated;
GRANT ALL ON TABLE public.agent_spreadsheets TO service_role;

-- Enable strict Row Level Security (Phase 1: strictly private per user_id)
ALTER TABLE public.agent_spreadsheets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own spreadsheets" ON public.agent_spreadsheets;
CREATE POLICY "Users can view their own spreadsheets"
    ON public.agent_spreadsheets
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can create their own spreadsheets" ON public.agent_spreadsheets;
CREATE POLICY "Users can create their own spreadsheets"
    ON public.agent_spreadsheets
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own spreadsheets" ON public.agent_spreadsheets;
CREATE POLICY "Users can update their own spreadsheets"
    ON public.agent_spreadsheets
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own spreadsheets" ON public.agent_spreadsheets;
CREATE POLICY "Users can delete their own spreadsheets"
    ON public.agent_spreadsheets
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- Enable Realtime for live multi-tab sync
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = 'agent_spreadsheets'
       ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.agent_spreadsheets;
    END IF;
END $$;
