import type { NextApiRequest, NextApiResponse } from 'next';
import { metaAdminClient } from '@/lib/metaAdsServer';
import { computePhoneHash, encryptPhone } from '@/lib/phoneUtils';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  if (!metaAdminClient) {
    return res.status(500).json({ error: 'Database service unavailable' });
  }

  // 1. Extract workflow ID & token from body or query
  const workflowId = req.body?.workflow_id || req.query?.workflow_id || req.query?.id;
  const token = req.body?.token || req.query?.token;
  const formData = req.body?.form_data || req.body?.data || req.body;

  if (!workflowId || !token) {
    return res.status(400).json({ error: 'Missing workflow_id or token' });
  }

  try {
    // 2. Fetch active workflow
    const { data: workflow, error: wfErr } = await metaAdminClient
      .from('google_form_workflows')
      .select('*')
      .eq('id', workflowId)
      .eq('webhook_token', token)
      .single();

    if (wfErr || !workflow) {
      return res.status(403).json({ error: 'Invalid or inactive Google Form Workflow' });
    }

    if (!workflow.is_active) {
      return res.status(400).json({ error: 'This workflow is currently paused' });
    }

    // 3. Extract mapped fields with smart case-insensitive & array unpacking
    const mapping = workflow.field_mapping || {};
    const nameKey = mapping.name_field || 'Full Name';
    const phoneKey = mapping.phone_field || 'Phone Number';
    const emailKey = mapping.email_field || 'Email Address';

    const findValue = (targetKey: string, fallbacks: string[] = []): string => {
      const allTargets = [targetKey, ...fallbacks].map((k) => k.trim().toLowerCase());
      for (const [k, v] of Object.entries(formData)) {
        if (allTargets.includes(k.trim().toLowerCase())) {
          const raw = Array.isArray(v) ? v[0] : v;
          return raw !== null && raw !== undefined ? String(raw).trim() : '';
        }
      }
      return '';
    };

    let leadName = findValue(nameKey, ['Name', 'Full Name', 'Customer Name', 'Your Name', 'Candidate Name']) || 'Google Form Lead';
    let leadPhone = findValue(phoneKey, ['Phone', 'Phone Number', 'Mobile', 'Mobile Number', 'WhatsApp Number', 'Contact Number']);
    let leadEmail = findValue(emailKey, ['Email', 'Email Address', 'Email ID']);

    // Normalize phone number (digits only)
    const cleanPhone = leadPhone.replace(/[^0-9]/g, '');
    let finalPhone = cleanPhone;
    if (cleanPhone.length > 10 && cleanPhone.startsWith('91')) {
      finalPhone = cleanPhone.slice(2);
    } else if (cleanPhone.length > 10 && cleanPhone.startsWith('0')) {
      finalPhone = cleanPhone.slice(1);
    }

    const encryptedPhone = finalPhone ? encryptPhone(finalPhone) : '';
    const phoneHash = finalPhone ? computePhoneHash(finalPhone) : null;

    // 4. Calculate Expiry Date Condition
    let expiryDate: string | null = null;
    if (workflow.expiry_mode === 'relative_days' && workflow.expiry_days) {
      const d = new Date();
      d.setDate(d.getDate() + Number(workflow.expiry_days));
      expiryDate = d.toISOString();
    } else if (workflow.expiry_mode === 'column_value' && workflow.expiry_column) {
      const rawDate = formData[workflow.expiry_column];
      if (rawDate) {
        const parsed = new Date(rawDate);
        if (!isNaN(parsed.getTime())) {
          expiryDate = parsed.toISOString();
        }
      }
    }

    // 5. Agent Assignment Condition
    let assignedAgentId: string | null = null;
    let nextCursor = workflow.agent_cursor || 0;

    if (workflow.assignment_type === 'single_agent' && workflow.assigned_agent_id) {
      assignedAgentId = workflow.assigned_agent_id;
    } else if (
      workflow.assignment_type === 'round_robin' &&
      Array.isArray(workflow.round_robin_agents) &&
      workflow.round_robin_agents.length > 0
    ) {
      const idx = nextCursor % workflow.round_robin_agents.length;
      assignedAgentId = workflow.round_robin_agents[idx];
      nextCursor = (idx + 1) % workflow.round_robin_agents.length;
    }

    // 6. Gather fields for customer_details JSON and notes
    const extraDetails: Record<string, any> = {
      SOURCE: 'Google Form',
      SOURCE_NAME: workflow.source_name,
    };
    if (leadEmail) extraDetails['EMAIL'] = leadEmail;

    const otherDetails: string[] = [];
    if (leadEmail) otherDetails.push(`Email: ${leadEmail}`);

    for (const [key, val] of Object.entries(formData)) {
      if (
        key !== 'workflow_id' &&
        key !== 'token' &&
        val !== undefined &&
        val !== null &&
        val !== ''
      ) {
        const valStr = Array.isArray(val) ? val.join(', ') : String(val);
        extraDetails[key] = valStr;
        if (
          key.toLowerCase() !== nameKey.toLowerCase() &&
          key.toLowerCase() !== phoneKey.toLowerCase() &&
          key.toLowerCase() !== emailKey.toLowerCase()
        ) {
          otherDetails.push(`${key}: ${valStr}`);
        }
      }
    }

    const remarks = otherDetails.length > 0 ? otherDetails.join(' | ') : `Synced via Google Form: ${workflow.source_name}`;
    const customerDetailsJson = JSON.stringify({
      history: {
        'details-1': extraDetails,
      },
      active_details: 'details-1',
    });

    const leadId = `LEAD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

    // 7. Insert into customers table
    const { data: newCustomer, error: insertErr } = await metaAdminClient
      .from('customers')
      .insert({
        lead_id: leadId,
        customer_name: leadName.trim(),
        phone_no: encryptedPhone,
        phone_search_hash: phoneHash,
        organization_id: workflow.org_id,
        campaign_id: workflow.campaign_id,
        assigned_to: assignedAgentId,
        expiry_date: expiryDate,
        customer_details: customerDetailsJson,
        notes: remarks,
        status: 'active',
        created_at: new Date().toISOString(),
      })
      .select('id, lead_id, customer_name, campaign_id')
      .single();

    if (insertErr) {
      console.error('Failed to insert customer from Google Form:', insertErr);
      return res.status(500).json({ error: insertErr.message || 'Failed to save lead' });
    }

    // 8. Update workflow telemetry and cursor
    await metaAdminClient
      .from('google_form_workflows')
      .update({
        total_leads_synced: (workflow.total_leads_synced || 0) + 1,
        last_synced_at: new Date().toISOString(),
        agent_cursor: nextCursor,
      })
      .eq('id', workflow.id);

    return res.status(200).json({
      success: true,
      message: 'Lead received and added to campaign successfully!',
      lead_id: newCustomer.lead_id,
      customer_id: newCustomer.id,
    });
  } catch (err: any) {
    console.error('Webhook ingestion error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
