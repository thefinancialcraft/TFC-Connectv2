import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth, META_GRAPH_BASE_URL } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  const {
    account_scope = 'organization', // 'organization' | 'personal'
    access_token,
    instagram_business_id,
    page_id,
    account_username,
    account_name,
    profile_pic_url,
  } = req.body;

  if (!access_token) {
    return res.status(400).json({ error: 'Access token is required.' });
  }

  // If user is trying to connect at organization level, verify they are Level 1 / CEO
  if (account_scope === 'organization' && !auth.isLevel1) {
    // Check if designation is ceo
    const { data: profile } = await metaAdminClient
      .from('user_profiles')
      .select('designation, role')
      .eq('user_id', auth.userId)
      .single();

    const isCeo = profile?.designation?.toLowerCase() === 'ceo';
    if (!isCeo) {
      return res.status(403).json({
        error: 'Only Organization Admins/CEOs can connect Organization-wide Instagram accounts.',
      });
    }
  }

  let finalIgId = instagram_business_id;
  let finalUsername = account_username;
  let finalName = account_name;
  let finalPic = profile_pic_url;

  // Try to inspect token or fetch IG details from Graph API if not fully provided
  if (!finalIgId || !finalUsername) {
    try {
      // 1. Fetch user/page accounts
      const accountsRes = await fetch(`${META_GRAPH_BASE_URL}/me/accounts?fields=id,name,instagram_business_account{id,username,name,profile_picture_url}&access_token=${encodeURIComponent(access_token)}`);
      if (accountsRes.ok) {
        const accountsData = await accountsRes.json();
        const pages = accountsData.data || [];
        for (const p of pages) {
          if (p.instagram_business_account) {
            finalIgId = p.instagram_business_account.id;
            finalUsername = p.instagram_business_account.username || p.instagram_business_account.name;
            finalName = p.instagram_business_account.name || p.name;
            finalPic = p.instagram_business_account.profile_picture_url;
            break;
          }
        }
      }

      // If still not found, check directly /me
      if (!finalIgId) {
        const meRes = await fetch(`${META_GRAPH_BASE_URL}/me?fields=id,name,username&access_token=${encodeURIComponent(access_token)}`);
        if (meRes.ok) {
          const meData = await meRes.json();
          finalIgId = finalIgId || meData.id;
          finalUsername = finalUsername || meData.username || meData.name;
          finalName = finalName || meData.name;
        }
      }
    } catch (apiErr) {
      console.warn('Graph API lookup during connect failed:', apiErr);
    }
  }

  if (!finalIgId) {
    finalIgId = `ig_${Date.now()}`;
  }
  if (!finalUsername) {
    finalUsername = finalName ? `@${finalName.replace(/\s+/g, '').toLowerCase()}` : '@instagram_user';
  }

  const userId = account_scope === 'personal' ? auth.userId : null;

  try {
    const { data: record, error } = await metaAdminClient
      .from('social_integration_credentials')
      .insert({
        org_id: auth.organizationId,
        user_id: userId,
        account_scope,
        platform: 'instagram',
        instagram_business_id: finalIgId,
        page_id: page_id || null,
        account_username: finalUsername,
        account_name: finalName || finalUsername,
        profile_pic_url: finalPic || null,
        access_token,
        is_active: true,
        webhook_subscribed: true,
      })
      .select()
      .single();

    if (error) {
      console.error('Failed to save social credentials:', error);
      return res.status(500).json({ error: error.message || 'Database error' });
    }

    return res.status(200).json({
      success: true,
      message: `Instagram account ${finalUsername} connected successfully!`,
      credential: record,
    });
  } catch (err: any) {
    console.error('Connect API error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
