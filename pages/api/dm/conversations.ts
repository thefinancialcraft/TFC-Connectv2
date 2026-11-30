import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  const { account_id } = req.query;

  try {
    let query = metaAdminClient
      .from('dm_conversations')
      .select('id, org_id, credential_id, account_scope, user_id, participant_id, participant_username, participant_name, participant_avatar, last_message_text, last_message_at, unread_count, is_customer_converted, customer_id, created_at')
      .eq('org_id', auth.organizationId)
      .order('last_message_at', { ascending: false });

    if (account_id && typeof account_id === 'string') {
      query = query.eq('credential_id', account_id);
    }

    const { data: conversations, error } = await query;

    if (error) {
      console.error('Error fetching conversations:', error);
      return res.status(500).json({ error: 'Failed to fetch conversations' });
    }

    return res.status(200).json({
      conversations: conversations || [],
    });
  } catch (err: any) {
    console.error('Conversations API error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
