import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';
import { computePhoneHash, encryptPhone } from '@/lib/phoneUtils';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  const {
    conversation_id,
    customer_name,
    phone_no,
    campaign_id,
    notes,
  } = req.body;

  if (!conversation_id) {
    return res.status(400).json({ error: 'conversation_id is required' });
  }

  try {
    // 1. Fetch conversation details
    const { data: conv, error: convErr } = await metaAdminClient
      .from('dm_conversations')
      .select('id, org_id, participant_id, participant_username, participant_name')
      .eq('id', conversation_id)
      .eq('org_id', auth.organizationId)
      .single();

    if (convErr || !conv) {
      return res.status(404).json({ error: 'Conversation not found' });
    }

    const finalName = customer_name?.trim() || conv.participant_name || conv.participant_username || 'Instagram Customer';
    const rawPhone = phone_no ? String(phone_no).replace(/[^0-9]/g, '') : '';
    const encryptedPhone = rawPhone ? encryptPhone(rawPhone) : '';
    const phoneHash = rawPhone ? computePhoneHash(rawPhone) : null;

    // 2. Resolve campaign_id if not supplied (pick first active campaign of the org)
    let finalCampaignId = campaign_id;
    if (!finalCampaignId) {
      const { data: cmp } = await metaAdminClient
        .from('campaigns')
        .select('id')
        .eq('organization_id', auth.organizationId)
        .limit(1)
        .single();
      finalCampaignId = cmp?.id || 'default_campaign';
    }

    const leadId = `LEAD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

    // 3. Insert customer record
    const { data: customer, error: custErr } = await metaAdminClient
      .from('customers')
      .insert({
        lead_id: leadId,
        customer_name: finalName,
        phone_no: encryptedPhone,
        phone_search_hash: phoneHash,
        organization_id: auth.organizationId,
        assigned_to: auth.userId,
        campaign_id: finalCampaignId,
        source: 'Instagram DM',
        source_name: `Instagram DM (@${conv.participant_username || 'chat'})`,
        status: 'new',
        remarks: notes ? `Added via Instagram DM: ${notes}` : 'Added directly from Instagram Direct Message',
        created_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (custErr) {
      console.error('Failed to create customer:', custErr);
      return res.status(500).json({ error: custErr.message || 'Failed to create customer' });
    }

    // 4. Update conversation with customer conversion status
    await metaAdminClient
      .from('dm_conversations')
      .update({
        is_customer_converted: true,
        customer_id: customer.id,
      })
      .eq('id', conversation_id);

    return res.status(200).json({
      success: true,
      message: `Customer "${finalName}" added successfully!`,
      customer,
    });
  } catch (err: any) {
    console.error('Convert customer error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
