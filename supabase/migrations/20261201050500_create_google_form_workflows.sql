-- Migration: Create Google Form / Apps Script Workflows table
-- Allows organizations to connect multiple Google Forms/Sheets to different campaigns with custom conditions

CREATE TABLE IF NOT EXISTS public.google_form_workflows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    
    -- Workflow Details
    workflow_name TEXT NOT NULL,
    description TEXT,
    
    -- Target Campaign & Source Tag
    campaign_id TEXT NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
    source_name TEXT NOT NULL,
    
    -- Field Mapping & Extraction
    field_mapping JSONB NOT NULL DEFAULT '{"name_field": "Full Name", "phone_field": "Phone Number", "email_field": "Email Address"}'::jsonb,
    
    -- Expiry Date Conditions
    expiry_mode TEXT NOT NULL DEFAULT 'relative_days', -- 'relative_days', 'column_value', 'fixed_date', 'none'
    expiry_days INTEGER DEFAULT 15,
    expiry_column TEXT,
    
    -- Agent Assignment
    assignment_type TEXT NOT NULL DEFAULT 'unassigned', -- 'unassigned', 'single_agent', 'round_robin'
    assigned_agent_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    round_robin_agents JSONB NOT NULL DEFAULT '[]'::jsonb,
    agent_cursor INTEGER NOT NULL DEFAULT 0,
    
    -- Security & Webhook Token
    webhook_token TEXT NOT NULL DEFAULT encode(gen_random_bytes(16), 'hex'),
    
    -- Telemetry
    total_leads_synced INTEGER NOT NULL DEFAULT 0,
    last_synced_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT true,
    
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_gform_wf_org ON public.google_form_workflows(org_id);
CREATE INDEX IF NOT EXISTS idx_gform_wf_active ON public.google_form_workflows(is_active);
CREATE INDEX IF NOT EXISTS idx_gform_wf_campaign ON public.google_form_workflows(campaign_id);

-- Enable RLS
ALTER TABLE public.google_form_workflows ENABLE ROW LEVEL SECURITY;

-- Permissive policy for authenticated and service_role
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow access to google_form_workflows' AND tablename = 'google_form_workflows') THEN
        CREATE POLICY "Allow access to google_form_workflows" ON public.google_form_workflows
        FOR ALL TO authenticated, service_role
        USING (true)
        WITH CHECK (true);
    END IF;
END $$;
