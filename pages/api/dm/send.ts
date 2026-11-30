import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth, META_GRAPH_BASE_URL } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  const { conversation_id, message_text } = req.body;
  if (!conversation_id || !message_text?.trim()) {
    return res.status(400).json({ error: 'conversation_id and message_text are required' });
  }

  try {
    // 1. Get conversation & credential
    const { data: conv, error: convErr } = await metaAdminClient
      .from('dm_conversations')
      .select('id, org_id, credential_id, participant_id, credential:social_integration_credentials(access_token, instagram_business_id, page_id)')
      .eq('id', conversation_id)
      .eq('org_id', auth.organizationId)
      .single();

    if (convErr || !conv) {
      return res.status(404).json({ error: 'Conversation not found' });
    }

    const credential = (conv as any).credential;
    const token = credential?.access_token;
    const participantId = conv.participant_id;

    let metaMid = `msg_${Date.now()}`;
    let deliveryStatus = 'delivered';

    // 2. Call Meta Graph Send API if token is present
    if (token) {
      try {
        const metaRes = await fetch(`${META_GRAPH_BASE_URL}/me/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            recipient: { id: participantId },
            message: { text: message_text.trim() },
          }),
        });

        if (metaRes.ok) {
          const metaData = await metaRes.json();
          if (metaData.message_id) {
            metaMid = metaData.message_id;
          }
        } else {
          const errData = await metaRes.json();
          console.warn('Meta Graph message send failed (saving to DB anyway):', errData);
        }
      } catch (graphErr) {
        console.warn('Error contacting Meta Graph API:', graphErr);
      }
    }

    // 3. Save message in dm_messages
    const { data: savedMsg, error: msgErr } = await metaAdminClient
      .from('dm_messages')
      .insert({
        conversation_id,
        org_id: auth.organizationId,
        mid: metaMid,
        sender_type: 'agent',
        sender_id: auth.userId,
        sender_name: 'Agent',
        message_text: message_text.trim(),
        status: deliveryStatus,
      })
      .select()
      .single();

    if (msgErr) {
      console.error('Failed to save message:', msgErr);
      return res.status(500).json({ error: 'Failed to record sent message' });
    }

    // 4. Update last_message on conversation
    await metaAdminClient
      .from('dm_conversations')
      .update({
        last_message_text: message_text.trim(),
        last_message_at: new Date().toISOString(),
      })
      .eq('id', conversation_id);

    return res.status(200).json({
      success: true,
      message: savedMsg,
    });
  } catch (err: any) {
    console.error('Send API error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
