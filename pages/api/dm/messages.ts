import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  if (req.method === 'GET') {
    const { conversation_id } = req.query;
    if (!conversation_id || typeof conversation_id !== 'string') {
      return res.status(400).json({ error: 'conversation_id is required' });
    }

    try {
      const { data: messages, error } = await metaAdminClient
        .from('dm_messages')
        .select('id, conversation_id, org_id, mid, sender_type, sender_id, sender_name, message_text, media_urls, status, created_at')
        .eq('conversation_id', conversation_id)
        .eq('org_id', auth.organizationId)
        .order('created_at', { ascending: true });

      if (error) {
        console.error('Error fetching messages:', error);
        return res.status(500).json({ error: 'Failed to fetch messages' });
      }

      // Mark unread count as 0
      await metaAdminClient
        .from('dm_conversations')
        .update({ unread_count: 0 })
        .eq('id', conversation_id);

      return res.status(200).json({ messages: messages || [] });
    } catch (err: any) {
      console.error('Messages API error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
