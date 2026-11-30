import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  const { id } = req.query;
  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Valid workflow ID is required' });
  }

  // PATCH: Update workflow
  if (req.method === 'PATCH') {
    const {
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
      is_active,
    } = req.body;

    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (workflow_name !== undefined) updates.workflow_name = workflow_name.trim();
    if (description !== undefined) updates.description = description;
    if (campaign_id !== undefined) updates.campaign_id = campaign_id;
    if (source_name !== undefined) updates.source_name = source_name.trim();
    if (field_mapping !== undefined) updates.field_mapping = field_mapping;
    if (expiry_mode !== undefined) updates.expiry_mode = expiry_mode;
    if (expiry_days !== undefined) updates.expiry_days = Number(expiry_days);
    if (expiry_column !== undefined) updates.expiry_column = expiry_column;
    if (assignment_type !== undefined) updates.assignment_type = assignment_type;
    if (assigned_agent_id !== undefined) updates.assigned_agent_id = assigned_agent_id;
    if (round_robin_agents !== undefined) updates.round_robin_agents = round_robin_agents;
    if (is_active !== undefined) updates.is_active = Boolean(is_active);

    try {
      let query = metaAdminClient
        .from('google_form_workflows')
        .update(updates)
        .eq('id', id);

      if (!auth.isLevel1) {
        query = query.eq('org_id', auth.organizationId);
      }

      const { data, error } = await query
        .select(`
          *,
          campaign:campaigns(id, name)
        `)
        .single();

      if (error) {
        console.error('Update error:', error);
        return res.status(500).json({ error: error.message || 'Failed to update workflow' });
      }

      return res.status(200).json({ success: true, workflow: data });
    } catch (err: any) {
      console.error('API Error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  }

  // DELETE: Remove workflow
  if (req.method === 'DELETE') {
    try {
      let query = metaAdminClient
        .from('google_form_workflows')
        .delete()
        .eq('id', id);

      if (!auth.isLevel1) {
        query = query.eq('org_id', auth.organizationId);
      }

      const { error } = await query;
      if (error) {
        console.error('Delete error:', error);
        return res.status(500).json({ error: error.message || 'Failed to delete workflow' });
      }

      return res.status(200).json({ success: true, message: 'Workflow deleted successfully' });
    } catch (err: any) {
      console.error('API Error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
