-- Migration: Create workspace-board-files storage bucket for Boards (BlockNote file/image/media uploads)
-- Supports drag-and-drop and Browse from PC uploads with per-user path ownership RLS.

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('workspace-board-files', 'workspace-board-files', true, 15728640) -- 15 MB limit
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit;

-- RLS policies on storage.objects for workspace-board-files
DROP POLICY IF EXISTS "Authenticated users can view board files" ON storage.objects;
CREATE POLICY "Authenticated users can view board files"
    ON storage.objects
    FOR SELECT
    TO authenticated, anon
    USING (bucket_id = 'workspace-board-files');

DROP POLICY IF EXISTS "Users can upload their own board files" ON storage.objects;
CREATE POLICY "Users can upload their own board files"
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'workspace-board-files'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

DROP POLICY IF EXISTS "Users can update their own board files" ON storage.objects;
CREATE POLICY "Users can update their own board files"
    ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'workspace-board-files'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    )
    WITH CHECK (
        bucket_id = 'workspace-board-files'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

DROP POLICY IF EXISTS "Users can delete their own board files" ON storage.objects;
CREATE POLICY "Users can delete their own board files"
    ON storage.objects
    FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'workspace-board-files'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    );
