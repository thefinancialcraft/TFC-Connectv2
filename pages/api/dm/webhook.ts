import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, META_GRAPH_BASE_URL } from '@/lib/metaAdsServer';

const VERIFY_TOKEN = process.env.META_DM_VERIFY_TOKEN || 'c01a2852-1532-42b0-a1b2-8503249349c4';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // 1. GET Request: Meta Webhook Handshake & Verification
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
      console.log('✅ [Instagram-DM-Webhook] Handshake verified successfully.');
      return res.status(200).send(challenge);
    } else {
      console.warn('⚠️ [Instagram-DM-Webhook] Verification failed. Invalid verify token.');
      return res.status(403).json({ error: 'Verification failed' });
    }
  }

  // 2. POST Request: Incoming Direct Message Event
  if (req.method === 'POST') {
    const body = req.body;

    if (!body || (body.object !== 'instagram' && body.object !== 'page')) {
      return res.status(200).send('NOT_SUPPORTED_OBJECT');
    }

    if (!metaAdminClient) {
      console.error('❌ [Instagram-DM-Webhook] Supabase admin client unavailable.');
      return res.status(200).send('DB_CLIENT_UNAVAILABLE');
    }

    // Process asynchronously so Meta gets 200 OK within 5s
    (async () => {
      try {
        const entries = body.entry || [];
        for (const entry of entries) {
          const recipientBusinessId = entry.id; // Instagram Business ID or Page ID
          const messagingEvents = entry.messaging || [];

          for (const event of messagingEvents) {
            const senderId = event.sender?.id;
            const recipientId = event.recipient?.id;
            const message = event.message;

            // Only process incoming text messages from customer (skip echoes or delivery receipts)
            if (!message || message.is_echo || !message.text) {
              continue;
            }

            const messageText = message.text;
            const mid = message.mid;

            // 1. Match credential by instagram_business_id or page_id
            const { data: cred, error: credErr } = await metaAdminClient
              .from('social_integration_credentials')
              .select('id, org_id, user_id, account_scope, instagram_business_id, access_token')
              .eq('is_active', true)
              .or(`instagram_business_id.eq.${recipientId},page_id.eq.${recipientId},instagram_business_id.eq.${recipientBusinessId}`)
              .limit(1)
              .single();

            if (credErr || !cred) {
              console.warn(`[Instagram-DM-Webhook] No active credential found for recipient: ${recipientId}`);
              continue;
            }

            // 2. Try to fetch customer profile details using Graph API if possible
            let customerUsername = `user_${senderId.slice(-6)}`;
            let customerName = 'Instagram User';
            let customerAvatar: string | null = null;

            if (cred.access_token) {
              try {
                const userRes = await fetch(
                  `${META_GRAPH_BASE_URL}/${senderId}?fields=name,username,profile_pic&access_token=${encodeURIComponent(cred.access_token)}`
                );
                if (userRes.ok) {
                  const userData = await userRes.json();
                  customerName = userData.name || customerName;
                  customerUsername = userData.username || customerUsername;
                  customerAvatar = userData.profile_pic || null;
                }
              } catch (e) {
                // Ignore profile lookup error and use defaults
              }
            }

            // 3. Find or Create Conversation
            let conversationId: string | null = null;
            const { data: existingConv } = await metaAdminClient
              .from('dm_conversations')
              .select('id, unread_count')
              .eq('credential_id', cred.id)
              .eq('participant_id', senderId)
              .single();

            if (existingConv) {
              conversationId = existingConv.id;
              await metaAdminClient
                .from('dm_conversations')
                .update({
                  last_message_text: messageText,
                  last_message_at: new Date().toISOString(),
                  unread_count: (existingConv.unread_count || 0) + 1,
                  participant_name: customerName,
                  participant_username: customerUsername,
                  ...(customerAvatar ? { participant_avatar: customerAvatar } : {}),
                })
                .eq('id', conversationId);
            } else {
              const { data: newConv } = await metaAdminClient
                .from('dm_conversations')
                .insert({
                  org_id: cred.org_id,
                  credential_id: cred.id,
                  account_scope: cred.account_scope,
                  user_id: cred.user_id,
                  participant_id: senderId,
                  participant_username: customerUsername,
                  participant_name: customerName,
                  participant_avatar: customerAvatar,
                  last_message_text: messageText,
                  last_message_at: new Date().toISOString(),
                  unread_count: 1,
                })
                .select('id')
                .single();

              if (newConv) {
                conversationId = newConv.id;
              }
            }

            // 4. Record Message
            if (conversationId) {
              await metaAdminClient.from('dm_messages').insert({
                conversation_id: conversationId,
                org_id: cred.org_id,
                mid: mid || `mid_${Date.now()}`,
                sender_type: 'customer',
                sender_id: senderId,
                sender_name: customerName,
                message_text: messageText,
                status: 'delivered',
              });
              console.log(`💬 [Instagram-DM-Webhook] New incoming message recorded for conv: ${conversationId}`);
            }
          }
        }
      } catch (procErr) {
        console.error('❌ [Instagram-DM-Webhook] Error processing webhook event:', procErr);
      }
    })();

    return res.status(200).send('EVENT_RECEIVED');
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
