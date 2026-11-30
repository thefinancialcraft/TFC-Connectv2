import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';
import crypto from 'crypto';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  // GET: Fetch workflows for organization
  if (req.method === 'GET') {
    try {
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
        query = query.eq('org_id', req.query.organizationId || auth.organizationId);
      }

      const { data: workflows, error } = await query;

      if (error) {
        console.error('Error fetching google form workflows:', error);
        return res.status(500).json({ error: 'Failed to fetch workflows' });
      }

      return res.status(200).json({ workflows: workflows || [] });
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
      const webhookToken = crypto.randomBytes(16).toString('hex');
      const finalSourceName = source_name?.trim() || workflow_name.trim();

      const { data: newWf, error } = await metaAdminClient
        .from('google_form_workflows')
        .insert({
          org_id: auth.organizationId,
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
