import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  try {
    // Fetch credentials for this organization:
    // 1. Organization-level accounts (user_id is NULL or account_scope = 'organization')
    // 2. Personal-level accounts for this user (user_id = auth.userId)
    const { data: accounts, error } = await metaAdminClient
      .from('social_integration_credentials')
      .select('id, org_id, user_id, account_scope, platform, instagram_business_id, page_id, account_username, account_name, profile_pic_url, is_active, webhook_subscribed, created_at')
      .eq('org_id', auth.organizationId)
      .eq('is_active', true)
      .or(`account_scope.eq.organization,user_id.eq.${auth.userId}`)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching social accounts:', error);
      return res.status(500).json({ error: 'Failed to fetch social accounts' });
    }

    return res.status(200).json({
      hasConnectedAccount: Boolean(accounts && accounts.length > 0),
      accounts: accounts || [],
      isLevel1: auth.isLevel1,
    });
  } catch (err: any) {
    console.error('Failed to get DM accounts:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
