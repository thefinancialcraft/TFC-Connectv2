-- Migration: Phase 1 strict private RLS on workspace_boards (matches agent_spreadsheets)
-- Every logged-in user can only view, create, update, and delete their own boards.

DROP POLICY IF EXISTS "Users can view own boards or org playbooks" ON public.workspace_boards;
DROP POLICY IF EXISTS "Users can view their own boards" ON public.workspace_boards;

CREATE POLICY "Users can view their own boards"
    ON public.workspace_boards
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);
