-- Migration: Create workspace_boards table (Notion BlockNote + Eraser Excalidraw Combo)
-- Supports private per-agent boards (with optional nested sub-pages via parent_id)
-- and org-wide read-only playbooks published by TL / Manager / Admin / CEO.

CREATE TABLE IF NOT EXISTS public.workspace_boards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES public.workspace_boards(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Untitled Board',
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'org')),
    view_mode TEXT NOT NULL DEFAULT 'split' CHECK (view_mode IN ('split', 'doc', 'canvas')),
    doc_content JSONB NOT NULL DEFAULT '[]'::jsonb,
    canvas_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for fast listing, org playbooks lookup, and nested sub-page tree queries
CREATE INDEX IF NOT EXISTS idx_workspace_boards_user_updated
    ON public.workspace_boards (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_boards_org_vis_updated
    ON public.workspace_boards (organization_id, visibility, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_boards_parent
    ON public.workspace_boards (parent_id);

-- Auto-update updated_at trigger
CREATE OR REPLACE FUNCTION public.set_workspace_boards_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_workspace_boards_updated_at ON public.workspace_boards;
CREATE TRIGGER trg_workspace_boards_updated_at
    BEFORE UPDATE ON public.workspace_boards
    FOR EACH ROW
    EXECUTE FUNCTION public.set_workspace_boards_updated_at();

-- Grants for Supabase Data API
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.workspace_boards TO authenticated;
GRANT ALL ON TABLE public.workspace_boards TO service_role;

-- Enable strict Row Level Security
ALTER TABLE public.workspace_boards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own boards or org playbooks" ON public.workspace_boards;
CREATE POLICY "Users can view own boards or org playbooks"
    ON public.workspace_boards
    FOR SELECT
    TO authenticated
    USING (
        (select auth.uid()) = user_id
        OR (
            visibility = 'org'
            AND organization_id IS NOT NULL
            AND EXISTS (
                SELECT 1
                FROM public.user_profiles up
                WHERE up.user_id = (select auth.uid())
                  AND up.organization_id = workspace_boards.organization_id
            )
        )
    );

DROP POLICY IF EXISTS "Users can create their own boards" ON public.workspace_boards;
CREATE POLICY "Users can create their own boards"
    ON public.workspace_boards
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own boards" ON public.workspace_boards;
CREATE POLICY "Users can update their own boards"
    ON public.workspace_boards
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own boards" ON public.workspace_boards;
CREATE POLICY "Users can delete their own boards"
    ON public.workspace_boards
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- Enable Realtime for live multi-tab & org playbook updates
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = 'workspace_boards'
       ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.workspace_boards;
    END IF;
END $$;
