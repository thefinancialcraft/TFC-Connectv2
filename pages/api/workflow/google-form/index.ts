import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';
import crypto from 'crypto';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  // GET: Fetch workflows, campaigns, and agents for organization
  if (req.method === 'GET') {
    try {
      const targetOrgId = (req.query.organizationId as string) || auth.organizationId;

      let query = metaAdminClient
        .from('google_form_workflows')
        .select(`
          id,
          org_id,
          created_by,
          workflow_name,
          description,
          campaign_id,
          source_name,
          field_mapping,
          expiry_mode,
          expiry_days,
          expiry_column,
          assignment_type,
          assigned_agent_id,
          round_robin_agents,
          webhook_token,
          total_leads_synced,
          last_synced_at,
          is_active,
          created_at,
          campaign:campaigns(id, name)
        `)
        .order('created_at', { ascending: false });

      if (!auth.isLevel1 || req.query.organizationId) {
        query = query.eq('org_id', targetOrgId);
      }

      // Fetch campaigns server-side (bypasses browser RLS & supports Level 1 admins)
      let campQuery = metaAdminClient
        .from('campaigns')
        .select('id, name, status, organization_id, organizations(company_name)')
        .ilike('status', 'active')
        .order('name', { ascending: true });

      if (!auth.isLevel1 || req.query.organizationId) {
        campQuery = campQuery.eq('organization_id', targetOrgId);
      }

      // Fetch agents server-side
      let agentQuery = metaAdminClient
        .from('user_profiles')
        .select('user_id, user_name, organization_id')
        .order('user_name', { ascending: true });

      if (!auth.isLevel1 || req.query.organizationId) {
        agentQuery = agentQuery.eq('organization_id', targetOrgId);
      }

      const [wfRes, campRes, agentRes] = await Promise.all([query, campQuery, agentQuery]);

      if (wfRes.error) {
        console.error('Error fetching google form workflows:', wfRes.error);
        return res.status(500).json({ error: 'Failed to fetch workflows' });
      }

      let rawCampaigns: any[] = campRes.data || [];

      // Fallback: if join failed or no strictly 'active' campaigns, return all campaigns for target scope
      if (campRes.error || rawCampaigns.length === 0) {
        if (campRes.error) {
          console.error('Primary campaign query error (falling back):', campRes.error);
        }
        let allCampQuery = metaAdminClient
          .from('campaigns')
          .select('id, name, status, organization_id')
          .order('name', { ascending: true });
        if (!auth.isLevel1 || req.query.organizationId) {
          allCampQuery = allCampQuery.eq('organization_id', targetOrgId);
        }
        const { data: allCamps } = await allCampQuery;
        rawCampaigns = allCamps || [];
      }

      const campaigns = rawCampaigns.map((c: any) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        organization_id: c.organization_id,
        company_name: Array.isArray(c.organizations)
          ? c.organizations[0]?.company_name || null
          : c.organizations?.company_name || null,
      }));

      const agents = (agentRes.data || []).filter((a: any) => a.user_id && a.user_name);

      return res.status(200).json({
        workflows: wfRes.data || [],
        campaigns,
        agents,
        isLevel1: auth.isLevel1,
      });
    } catch (err: any) {
      console.error('API Error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  }

  // POST: Create new workflow
  if (req.method === 'POST') {
    const {
      workflow_name,
      description,
      campaign_id,
      source_name,
      field_mapping,
      expiry_mode = 'relative_days',
      expiry_days = 15,
      expiry_column,
      assignment_type = 'unassigned',
      assigned_agent_id,
      round_robin_agents = [],
    } = req.body;

    if (!workflow_name?.trim()) {
      return res.status(400).json({ error: 'Workflow name is required.' });
    }
    if (!campaign_id) {
      return res.status(400).json({ error: 'Target campaign is required.' });
    }

    try {
      // Resolve org_id from target campaign so Level 1 admins save workflow under the campaign's org
      let resolvedOrgId = auth.organizationId;
      const { data: targetCamp } = await metaAdminClient
        .from('campaigns')
        .select('id, organization_id')
        .eq('id', campaign_id)
        .maybeSingle();

      if (targetCamp?.organization_id && (auth.isLevel1 || targetCamp.organization_id === auth.organizationId)) {
        resolvedOrgId = targetCamp.organization_id;
      }

      const webhookToken = crypto.randomBytes(16).toString('hex');
      const finalSourceName = source_name?.trim() || workflow_name.trim();

      const { data: newWf, error } = await metaAdminClient
        .from('google_form_workflows')
        .insert({
          org_id: resolvedOrgId,
          created_by: auth.userId,
          workflow_name: workflow_name.trim(),
          description: description?.trim() || null,
          campaign_id,
          source_name: finalSourceName,
          field_mapping: field_mapping || {
            name_field: 'Full Name',
            phone_field: 'Phone Number',
            email_field: 'Email Address',
          },
          expiry_mode,
          expiry_days: Number(expiry_days) || 15,
          expiry_column: expiry_column?.trim() || null,
          assignment_type,
          assigned_agent_id: assigned_agent_id || null,
          round_robin_agents: Array.isArray(round_robin_agents) ? round_robin_agents : [],
          webhook_token: webhookToken,
          is_active: true,
        })
        .select(`
          *,
          campaign:campaigns(id, name)
        `)
        .single();

      if (error) {
        console.error('Failed to create google form workflow:', error);
        return res.status(500).json({ error: error.message || 'Database error' });
      }

      return res.status(201).json({
        success: true,
        workflow: newWf,
        message: 'Google Form Workflow created successfully!',
      });
    } catch (err: any) {
      console.error('Create workflow error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
