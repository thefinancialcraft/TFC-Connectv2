import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient, requireMetaAuth } from '@/lib/metaAdsServer';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireMetaAuth(req, res);
  if (!auth || !metaAdminClient) return;

  const { credential_id } = req.body;
  if (!credential_id) {
    return res.status(400).json({ error: 'credential_id is required.' });
  }

  try {
    // Delete or deactivate
    const { error } = await metaAdminClient
      .from('social_integration_credentials')
      .delete()
      .eq('id', credential_id)
      .eq('org_id', auth.organizationId);

    if (error) {
      console.error('Failed to disconnect credential:', error);
      return res.status(500).json({ error: error.message || 'Database error' });
    }

    return res.status(200).json({ success: true, message: 'Account disconnected successfully.' });
  } catch (err: any) {
    console.error('Disconnect API error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
