import type { NextApiRequest, NextApiResponse } from 'next';
import { supabaseAdmin } from '../../../lib/supabase';
import { decryptPhone } from '../../../lib/phoneUtils';

export interface DecryptedLead {
  id: string;
  lead_id: string | null;
  customer_name: string;
  phone_no: string;
  decrypted_phone: string;
  expiry_date: string | null;
  status: string | null;
  stage: 'Active' | 'Inactive' | 'Rejected' | 'Closed';
  disposition: string | null;
  sub_disposition: string | null;
  attempt_count: number;
  batch_number: number | null;
  created_at: string;
  details: Record<string, string>;
  details_summary: string;
}

type ResponseData = {
  success: boolean;
  source?: {
    source_id: string;
    source_name?: string;
    total_leads?: number;
    organization_id?: string | null;
    campaign_name?: string | null;
    created_at?: string;
  };
  detail_columns?: string[];
  leads?: DecryptedLead[];
  counts?: {
    total: number;
    active: number;
    inactive: number;
    rejected: number;
    closed: number;
  };
  error?: string;
};

function cleanDetailKey(key: string): string {
  return key.replace(/_checked$/i, '').trim();
}

function parseDetails(rawDetails: any): { details: Record<string, string>; summary: string } {
  if (!rawDetails) return { details: {}, summary: '—' };
  try {
    let raw = rawDetails;
    if (typeof raw === 'string') raw = JSON.parse(raw);
    let parsed: any = {};
    if (raw?.history) {
      const activeKey = raw.active_details || Object.keys(raw.history)[0];
      if (activeKey && raw.history[activeKey]) parsed = raw.history[activeKey];
    } else {
      parsed = raw || {};
    }

    const details: Record<string, string> = {};
    const parts: string[] = [];

    Object.entries(parsed).forEach(([k, v]) => {
      if (v !== undefined && v !== null && typeof v !== 'object') {
        const valStr = String(v).trim();
        if (valStr !== '') {
          const colName = cleanDetailKey(k);
          details[colName] = valStr;
          parts.push(`${colName}: ${valStr}`);
        }
      }
    });

    return {
      details,
      summary: parts.length > 0 ? parts.join(' | ') : '—',
    };
  } catch {
    return { details: {}, summary: '—' };
  }
}

function formatExpiryDate(rawDate: any, fallbackDetails?: Record<string, string>): string | null {
  if (rawDate) {
    if (typeof rawDate === 'string') {
      return rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
    }
    return String(rawDate);
  }
  if (fallbackDetails) {
    const fromDetail =
      fallbackDetails['Expiry Date'] ||
      fallbackDetails['Expiry date'] ||
      fallbackDetails['EXPIRY DATE'] ||
      fallbackDetails['Expiry'] ||
      fallbackDetails['Policy Expiry'];
    if (fromDetail) return fromDetail;
  }
  return null;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseData>
) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const rawSourceId = req.method === 'POST' ? req.body?.sourceId : (req.query?.source_id || req.query?.sourceId || req.query?.['=soruce_id']);
  const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : '';

  if (!sourceId) {
    return res.status(400).json({ success: false, error: 'source_id is required' });
  }

  if (!supabaseAdmin) {
    return res.status(500).json({ success: false, error: 'Database service admin client not configured.' });
  }

  try {
    // 1. Fetch system log info for this source_id
    const { data: logData } = await supabaseAdmin
      .from('system_logs')
      .select('source_id, source_name, total_leads, organization_id, created_at, campaigns(name)')
      .eq('source_id', sourceId)
      .maybeSingle();

    const orgId = logData?.organization_id || undefined;
    const allLeads: DecryptedLead[] = [];
    const detailColumnsSet = new Set<string>();

    const BATCH_SIZE = 1000;

    // 2. Fetch from 'customers' (Active / in-progress leads)
    let fromRange = 0;
    let hasMore = true;
    while (hasMore) {
      const { data: custBatch, error: custErr } = await supabaseAdmin
        .from('customers')
        .select('id, lead_id, customer_name, phone_no, expiry_date, status, disposition, sub_disposition, attempt_count, batch_number, created_at, customer_details, organization_id')
        .eq('source_id', sourceId)
        .range(fromRange, fromRange + BATCH_SIZE - 1);

      if (custErr) throw custErr;

      if (custBatch && custBatch.length > 0) {
        custBatch.forEach((c) => {
          const decrypted = decryptPhone(c.phone_no, c.organization_id || orgId);
          const { details, summary } = parseDetails(c.customer_details);
          Object.keys(details).forEach((k) => detailColumnsSet.add(k));

          const expiry = formatExpiryDate(c.expiry_date, details);

          allLeads.push({
            id: c.id,
            lead_id: c.lead_id,
            customer_name: c.customer_name || '—',
            phone_no: c.phone_no || '',
            decrypted_phone: decrypted || '',
            expiry_date: expiry,
            status: c.status || 'active',
            stage: 'Active',
            disposition: c.disposition || null,
            sub_disposition: c.sub_disposition || null,
            attempt_count: c.attempt_count || 0,
            batch_number: c.batch_number || null,
            created_at: c.created_at,
            details,
            details_summary: summary,
          });
        });
        fromRange += BATCH_SIZE;
        if (custBatch.length < BATCH_SIZE) hasMore = false;
      } else {
        hasMore = false;
      }
    }

    // 3. Fetch from 'inactive_leads'
    fromRange = 0;
    hasMore = true;
    while (hasMore) {
      const { data: inactBatch, error: inactErr } = await supabaseAdmin
        .from('inactive_leads')
        .select('id, lead_id, customer_name, phone_no, expiry_date, status, disposition, sub_disposition, attempt_count, batch_number, created_at, customer_details, organization_id')
        .eq('source_id', sourceId)
        .range(fromRange, fromRange + BATCH_SIZE - 1);

      if (inactErr) break;

      if (inactBatch && inactBatch.length > 0) {
        inactBatch.forEach((c) => {
          const decrypted = decryptPhone(c.phone_no, c.organization_id || orgId);
          const { details, summary } = parseDetails(c.customer_details);
          Object.keys(details).forEach((k) => detailColumnsSet.add(k));

          const expiry = formatExpiryDate(c.expiry_date, details);

          allLeads.push({
            id: c.id,
            lead_id: c.lead_id,
            customer_name: c.customer_name || '—',
            phone_no: c.phone_no || '',
            decrypted_phone: decrypted || '',
            expiry_date: expiry,
            status: c.status || 'inactive',
            stage: 'Inactive',
            disposition: c.disposition || null,
            sub_disposition: c.sub_disposition || null,
            attempt_count: c.attempt_count || 0,
            batch_number: c.batch_number || null,
            created_at: c.created_at,
            details,
            details_summary: summary,
          });
        });
        fromRange += BATCH_SIZE;
        if (inactBatch.length < BATCH_SIZE) hasMore = false;
      } else {
        hasMore = false;
      }
    }

    // 4. Fetch from 'rejected_leads'
    fromRange = 0;
    hasMore = true;
    while (hasMore) {
      const { data: rejBatch, error: rejErr } = await supabaseAdmin
        .from('rejected_leads')
        .select('id, lead_id, customer_name, phone_no, expiry_date, disposition, sub_disposition, attempt_count, created_at, customer_details, organization_id')
        .eq('source_id', sourceId)
        .range(fromRange, fromRange + BATCH_SIZE - 1);

      if (rejErr) break;

      if (rejBatch && rejBatch.length > 0) {
        rejBatch.forEach((c) => {
          const decrypted = decryptPhone(c.phone_no, c.organization_id || orgId);
          const { details, summary } = parseDetails(c.customer_details);
          Object.keys(details).forEach((k) => detailColumnsSet.add(k));

          const expiry = formatExpiryDate(c.expiry_date, details);

          allLeads.push({
            id: c.id,
            lead_id: c.lead_id,
            customer_name: c.customer_name || '—',
            phone_no: c.phone_no || '',
            decrypted_phone: decrypted || '',
            expiry_date: expiry,
            status: 'rejected',
            stage: 'Rejected',
            disposition: c.disposition || null,
            sub_disposition: c.sub_disposition || null,
            attempt_count: c.attempt_count || 0,
            batch_number: null,
            created_at: c.created_at,
            details,
            details_summary: summary,
          });
        });
        fromRange += BATCH_SIZE;
        if (rejBatch.length < BATCH_SIZE) hasMore = false;
      } else {
        hasMore = false;
      }
    }

    // 5. Fetch from 'closed_deals'
    fromRange = 0;
    hasMore = true;
    while (hasMore) {
      const { data: closedBatch, error: closedErr } = await supabaseAdmin
        .from('closed_deals')
        .select('id, customer_name, phone_no, expiry_date, created_at, organization_id')
        .eq('source_id', sourceId)
        .range(fromRange, fromRange + BATCH_SIZE - 1);

      if (closedErr) break;

      if (closedBatch && closedBatch.length > 0) {
        closedBatch.forEach((c) => {
          const decrypted = decryptPhone(c.phone_no, c.organization_id || orgId);
          allLeads.push({
            id: c.id,
            lead_id: null,
            customer_name: c.customer_name || '—',
            phone_no: c.phone_no || '',
            decrypted_phone: decrypted || '',
            expiry_date: formatExpiryDate(c.expiry_date),
            status: 'closed_won',
            stage: 'Closed',
            disposition: 'Deal Closed',
            sub_disposition: null,
            attempt_count: 0,
            batch_number: null,
            created_at: c.created_at,
            details: {},
            details_summary: '—',
          });
        });
        fromRange += BATCH_SIZE;
        if (closedBatch.length < BATCH_SIZE) hasMore = false;
      } else {
        hasMore = false;
      }
    }

    // Priority ordering for detail columns
    const priorityList = [
      'Policy No.',
      'Policy Number',
      'Policy No',
      'Plan',
      'Premium',
      'Renewal Premium',
      'Sum Insured',
      'Sum',
      'Company',
      'Agent',
      'DOB',
      'Email',
      'Pincode',
      'City',
      'Product Pitch',
    ];

    const sortedDetailCols = Array.from(detailColumnsSet).sort((a, b) => {
      const idxA = priorityList.findIndex((p) => p.toLowerCase() === a.toLowerCase());
      const idxB = priorityList.findIndex((p) => p.toLowerCase() === b.toLowerCase());
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });

    const counts = {
      total: allLeads.length,
      active: allLeads.filter((l) => l.stage === 'Active').length,
      inactive: allLeads.filter((l) => l.stage === 'Inactive').length,
      rejected: allLeads.filter((l) => l.stage === 'Rejected').length,
      closed: allLeads.filter((l) => l.stage === 'Closed').length,
    };

    return res.status(200).json({
      success: true,
      source: {
        source_id: sourceId,
        source_name: logData?.source_name || 'Custom Lead Source',
        total_leads: logData?.total_leads || allLeads.length,
        organization_id: logData?.organization_id || null,
        campaign_name: (logData?.campaigns as any)?.name || null,
        created_at: logData?.created_at,
      },
      detail_columns: sortedDetailCols,
      leads: allLeads,
      counts,
    });
  } catch (error: any) {
    console.error('Error fetching leads by source_id:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'An error occurred while fetching leads.',
    });
  }
}
