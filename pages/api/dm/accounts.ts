import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  try {
    const targetOrgId =
      auth.isLevel1 && typeof req.query.organizationId === 'string' && req.query.organizationId
        ? req.query.organizationId
        : auth.organizationId;

    // Fetch credentials:
    // 1. Organization-level accounts (user_id is NULL or account_scope = 'organization')
    // 2. Personal-level accounts for this user (user_id = auth.userId)
    let query = metaAdminClient
      .from('social_integration_credentials')
      .select('id, org_id, user_id, account_scope, platform, instagram_business_id, page_id, account_username, account_name, profile_pic_url, is_active, webhook_subscribed, created_at')
      .eq('is_active', true);

    if (targetOrgId) {
      query = query.eq('org_id', targetOrgId);
    }

    if (!auth.isLevel1) {
      query = query.or(`account_scope.eq.organization,user_id.eq.${auth.userId}`);
    }

    const { data: accounts, error } = await query.order('created_at', { ascending: false });

    // Fallback for Level 1 admin: if targetOrgId had 0 accounts, check all orgs
    let finalAccounts = accounts || [];
    if (finalAccounts.length === 0 && auth.isLevel1) {
      const { data: allAccounts } = await metaAdminClient
        .from('social_integration_credentials')
        .select('id, org_id, user_id, account_scope, platform, instagram_business_id, page_id, account_username, account_name, profile_pic_url, is_active, webhook_subscribed, created_at')
        .eq('is_active', true)
        .order('created_at', { ascending: false });
      finalAccounts = allAccounts || [];
    }

    return res.status(200).json({
      hasConnectedAccount: Boolean(finalAccounts.length > 0),
      accounts: finalAccounts,
      isLevel1: auth.isLevel1,
    });
  } catch (err: any) {
    console.error('Failed to get DM accounts:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
