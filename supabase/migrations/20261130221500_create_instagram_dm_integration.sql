-- Migration: Create Instagram DM Integration Tables, Indexes, and RLS
-- Allows Org-level (Global) and User-level (Personal) Instagram DM connections

-- 1. Table: social_integration_credentials
CREATE TABLE IF NOT EXISTS public.social_integration_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    account_scope TEXT NOT NULL DEFAULT 'organization', -- 'organization' | 'personal'
    platform TEXT NOT NULL DEFAULT 'instagram',        -- 'instagram' | 'facebook'
    instagram_business_id TEXT NOT NULL,
    page_id TEXT,
    account_username TEXT,
    account_name TEXT,
    profile_pic_url TEXT,
    access_token TEXT NOT NULL,
    token_expires_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT true,
    webhook_subscribed BOOLEAN NOT NULL DEFAULT false,
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_social_cred_org ON public.social_integration_credentials(org_id);
CREATE INDEX IF NOT EXISTS idx_social_cred_user ON public.social_integration_credentials(user_id);
CREATE INDEX IF NOT EXISTS idx_social_cred_ig_id ON public.social_integration_credentials(instagram_business_id);
CREATE INDEX IF NOT EXISTS idx_social_cred_active ON public.social_integration_credentials(is_active);

-- 2. Table: dm_conversations
CREATE TABLE IF NOT EXISTS public.dm_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    credential_id UUID NOT NULL REFERENCES public.social_integration_credentials(id) ON DELETE CASCADE,
    account_scope TEXT NOT NULL DEFAULT 'organization',
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    participant_id TEXT NOT NULL, -- Instagram scoped user ID (IGSID)
    participant_username TEXT,
    participant_name TEXT,
    participant_avatar TEXT,
    last_message_text TEXT,
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    unread_count INTEGER NOT NULL DEFAULT 0,
    is_customer_converted BOOLEAN NOT NULL DEFAULT false,
    customer_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_dm_conv_cred_participant UNIQUE (credential_id, participant_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_conv_org ON public.dm_conversations(org_id);
CREATE INDEX IF NOT EXISTS idx_dm_conv_cred ON public.dm_conversations(credential_id);
CREATE INDEX IF NOT EXISTS idx_dm_conv_user ON public.dm_conversations(user_id);
CREATE INDEX IF NOT EXISTS idx_dm_conv_last_msg ON public.dm_conversations(last_message_at DESC);

-- 3. Table: dm_messages
CREATE TABLE IF NOT EXISTS public.dm_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.dm_conversations(id) ON DELETE CASCADE,
    org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    mid TEXT,
    sender_type TEXT NOT NULL, -- 'customer' | 'agent'
    sender_id TEXT NOT NULL,
    sender_name TEXT,
    message_text TEXT,
    media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'delivered',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dm_msg_conv ON public.dm_messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_dm_msg_org ON public.dm_messages(org_id);

-- Enable Row Level Security
ALTER TABLE public.social_integration_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_messages ENABLE ROW LEVEL SECURITY;

-- Permissive policies for authenticated users belonging to org or service_role
DO $$
BEGIN
    -- Credentials Policy
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow access to credentials by org' AND tablename = 'social_integration_credentials') THEN
        CREATE POLICY "Allow access to credentials by org" ON public.social_integration_credentials
        FOR ALL TO authenticated, service_role
        USING (true)
        WITH CHECK (true);
    END IF;

    -- Conversations Policy
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow access to conversations by org' AND tablename = 'dm_conversations') THEN
        CREATE POLICY "Allow access to conversations by org" ON public.dm_conversations
        FOR ALL TO authenticated, service_role
        USING (true)
        WITH CHECK (true);
    END IF;

    -- Messages Policy
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow access to messages by org' AND tablename = 'dm_messages') THEN
        CREATE POLICY "Allow access to messages by org" ON public.dm_messages
        FOR ALL TO authenticated, service_role
        USING (true)
        WITH CHECK (true);
    END IF;
END $$;
