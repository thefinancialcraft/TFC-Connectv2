import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import * as XLSX from 'xlsx';
import {
  Search,
  Download,
  FileSpreadsheet,
  FileText,
  Copy,
  Check,
  RefreshCw,
  AlertCircle,
  Database,
} from 'lucide-react';

interface DecryptedLead {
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

interface SourceInfo {
  source_id: string;
  source_name?: string;
  total_leads?: number;
  organization_id?: string | null;
  campaign_name?: string | null;
  created_at?: string;
}

export default function SystemLogsDownload() {
  const router = useRouter();

  // Search input state
  const [sourceIdInput, setSourceIdInput] = useState('');
  const [activeSourceId, setActiveSourceId] = useState('');

  // Data states
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sourceInfo, setSourceInfo] = useState<SourceInfo | null>(null);
  const [leads, setLeads] = useState<DecryptedLead[]>([]);
  const [detailColumns, setDetailColumns] = useState<string[]>([]);
  const [counts, setCounts] = useState<{
    total: number;
    active: number;
    inactive: number;
    rejected: number;
    closed: number;
  } | null>(null);

  // Table filter states
  const [tableSearch, setTableSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<'All' | 'Active' | 'Inactive' | 'Rejected' | 'Closed'>('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);

  // Extract source_id from URL query (handles ?source_id=..., ?sourceId=..., or ?=soruce_id)
  useEffect(() => {
    if (!router.isReady) return;

    const rawParam =
      router.query.source_id ||
      router.query.sourceId ||
      router.query['=soruce_id'] ||
      router.query['soruce_id'] ||
      Object.keys(router.query).find((k) => k.includes('source') || k.includes('soruce'));

    let extractedId = '';
    if (typeof rawParam === 'string' && rawParam.trim()) {
      extractedId = rawParam.trim();
    }

    if (extractedId) {
      setSourceIdInput(extractedId);
      handleFetchLeads(extractedId);
    }
  }, [router.isReady, router.query]);

  // Fetch leads handler
  const handleFetchLeads = async (targetId?: string) => {
    const idToFetch = (targetId || sourceIdInput).trim();
    if (!idToFetch) {
      setError('Please enter a valid Source ID.');
      return;
    }

    setLoading(true);
    setError('');
    setActiveSourceId(idToFetch);
    setCurrentPage(1);

    try {
      const res = await fetch(`/api/system-logs/fetch-leads?source_id=${encodeURIComponent(idToFetch)}`);
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to fetch leads for this Source ID.');
      }

      setSourceInfo(data.source || null);
      setLeads(data.leads || []);
      setDetailColumns(data.detail_columns || []);
      setCounts(data.counts || null);
    } catch (err: any) {
      setError(err.message || 'Something went wrong while fetching data.');
      setLeads([]);
      setDetailColumns([]);
      setSourceInfo(null);
      setCounts(null);
    } finally {
      setLoading(false);
    }
  };

  // Copy phone handler
  const handleCopyPhone = (phone: string) => {
    if (!phone) return;
    navigator.clipboard.writeText(phone);
    setCopiedPhone(phone);
    setTimeout(() => setCopiedPhone(null), 2000);
  };

  // Filtered leads
  const filteredLeads = useMemo(() => {
    return leads.filter((lead) => {
      if (stageFilter !== 'All' && lead.stage !== stageFilter) {
        return false;
      }
      if (tableSearch.trim()) {
        const query = tableSearch.toLowerCase().trim();
        const matchesName = lead.customer_name?.toLowerCase().includes(query);
        const matchesPhone = lead.decrypted_phone?.toLowerCase().includes(query);
        const matchesLeadId = lead.lead_id?.toLowerCase().includes(query);
        const matchesDisp = lead.disposition?.toLowerCase().includes(query);
        const matchesSubDisp = lead.sub_disposition?.toLowerCase().includes(query);
        const matchesExpiry = lead.expiry_date?.toLowerCase().includes(query);
        const matchesDetails = Object.values(lead.details || {}).some((v) =>
          String(v).toLowerCase().includes(query)
        );
        return matchesName || matchesPhone || matchesLeadId || matchesDisp || matchesSubDisp || matchesExpiry || matchesDetails;
      }
      return true;
    });
  }, [leads, stageFilter, tableSearch]);

  // Paginated leads
  const paginatedLeads = useMemo(() => {
    if (pageSize === -1) return filteredLeads;
    const start = (currentPage - 1) * pageSize;
    return filteredLeads.slice(start, start + pageSize);
  }, [filteredLeads, currentPage, pageSize]);

  const totalPages = pageSize === -1 ? 1 : Math.ceil(filteredLeads.length / pageSize);

  // Excel Export with separate column for each detail field
  const handleExportExcel = () => {
    if (leads.length === 0) return;

    const exportRows = filteredLeads.map((lead, idx) => {
      const row: Record<string, any> = {
        'S.No': idx + 1,
        'Lead ID': lead.lead_id || '—',
        'Customer Name': lead.customer_name,
        'Phone Number': lead.decrypted_phone || '—',
        'Expiry Date': lead.expiry_date || '—',
        'Stage': lead.stage,
        'Status': lead.status || '—',
        'Disposition': lead.disposition || '—',
        'Sub Disposition': lead.sub_disposition || '—',
        'Attempts': lead.attempt_count,
        'Batch Number': lead.batch_number ?? '—',
      };

      // Put every detail field in its own separate column
      detailColumns.forEach((colName) => {
        row[colName] = lead.details?.[colName] ?? '—';
      });

      row['Created Date'] = lead.created_at ? new Date(lead.created_at).toLocaleString() : '—';
      return row;
    });

    const worksheet = XLSX.utils.json_to_sheet(exportRows);

    const colWidths = Object.keys(exportRows[0] || {}).map((key) => {
      const maxLen = Math.max(
        key.length,
        ...exportRows.slice(0, 100).map((r) => String(r[key] || '').length)
      );
      return { wch: Math.min(Math.max(maxLen + 2, 12), 40) };
    });
    worksheet['!cols'] = colWidths;

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Leads');

    const fileName = `${activeSourceId || 'Source'}_Leads.xlsx`;
    XLSX.writeFile(workbook, fileName);
  };

  // CSV Export with separate column for each detail field
  const handleExportCSV = () => {
    if (leads.length === 0) return;
    const exportRows = filteredLeads.map((lead, idx) => {
      const row: Record<string, any> = {
        'S.No': idx + 1,
        'Lead ID': lead.lead_id || '',
        'Customer Name': lead.customer_name,
        'Phone Number': lead.decrypted_phone || '',
        'Expiry Date': lead.expiry_date || '',
        'Stage': lead.stage,
        'Status': lead.status || '',
        'Disposition': lead.disposition || '',
        'Sub Disposition': lead.sub_disposition || '',
        'Attempts': lead.attempt_count,
        'Batch': lead.batch_number ?? '',
      };

      detailColumns.forEach((colName) => {
        row[colName] = lead.details?.[colName] ?? '';
      });

      row['Created At'] = lead.created_at || '';
      return row;
    });

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const csvOutput = XLSX.utils.sheet_to_csv(worksheet);
    const blob = new Blob([csvOutput], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${activeSourceId || 'Source'}_Leads.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <>
      <Head>
        <title>Download Source Leads | System Logs</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>

      <div className="min-h-screen bg-[#F8F9FA] text-[#263238] flex flex-col font-sans">
        {/* Header */}
        <header className="border-b border-gray-200 bg-white px-6 py-3.5 sticky top-0 z-30 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-bold text-[#263238]">Source Leads Export</h1>
            {sourceInfo?.source_name && (
              <span className="text-xs text-gray-500 font-medium">({sourceInfo.source_name})</span>
            )}
          </div>

          {leads.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                onClick={handleExportCSV}
                className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <FileText className="w-3.5 h-3.5 text-gray-500" />
                CSV
              </button>
              <button
                onClick={handleExportExcel}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Download Excel (.xlsx)
              </button>
            </div>
          )}
        </header>

        {/* Main Content */}
        <main className="flex-1 max-w-[1700px] w-full mx-auto p-4 sm:p-5 space-y-4">
          {/* CTA / Stats Cards (Top) */}
          {counts && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-white rounded-lg border border-gray-200 p-3">
                <p className="text-[11px] text-gray-500 uppercase tracking-wider">Total Leads</p>
                <p className="text-xl font-bold text-gray-900 mt-0.5">{counts.total.toLocaleString()}</p>
              </div>
              <div className="bg-white rounded-lg border border-gray-200 p-3">
                <p className="text-[11px] text-emerald-600 uppercase tracking-wider">Active</p>
                <p className="text-xl font-bold text-gray-900 mt-0.5">{counts.active.toLocaleString()}</p>
              </div>
              <div className="bg-white rounded-lg border border-gray-200 p-3">
                <p className="text-[11px] text-gray-500 uppercase tracking-wider">Inactive</p>
                <p className="text-xl font-bold text-gray-900 mt-0.5">{counts.inactive.toLocaleString()}</p>
              </div>
              <div className="bg-white rounded-lg border border-gray-200 p-3">
                <p className="text-[11px] text-rose-600 uppercase tracking-wider">Rejected</p>
                <p className="text-xl font-bold text-gray-900 mt-0.5">{counts.rejected.toLocaleString()}</p>
              </div>
              <div className="bg-white rounded-lg border border-gray-200 p-3">
                <p className="text-[11px] text-indigo-600 uppercase tracking-wider">Closed</p>
                <p className="text-xl font-bold text-gray-900 mt-0.5">{counts.closed.toLocaleString()}</p>
              </div>
            </div>
          )}

          {/* Small Compact Search Bar (Shown Below CTA Cards) */}
          <div className="bg-white rounded-lg border border-gray-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleFetchLeads();
              }}
              className="flex items-center gap-2 max-w-sm w-full"
            >
              <div className="relative flex-1">
                <input
                  type="text"
                  value={sourceIdInput}
                  onChange={(e) => setSourceIdInput(e.target.value)}
                  placeholder="Enter Source ID (e.g. SRC-1HVYWKFI)..."
                  className="w-full pl-3 pr-3 py-1.5 border border-gray-300 rounded-md text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-[#4b33e8]"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !sourceIdInput.trim()}
                className="px-3.5 py-1.5 rounded-md bg-[#4b33e8] hover:bg-[#3a25c7] disabled:opacity-50 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition shrink-0"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Fetching...</span>
                  </>
                ) : (
                  <>
                    <Search className="w-3.5 h-3.5" />
                    <span>Search</span>
                  </>
                )}
              </button>
            </form>

            {activeSourceId && (
              <span className="text-xs text-gray-500 font-mono">
                Source: <strong className="text-gray-800">{activeSourceId}</strong>
              </span>
            )}
          </div>

          {/* Error Message */}
          {error && (
            <div className="p-2.5 rounded-lg bg-red-50 text-red-600 text-xs flex items-center gap-2 border border-red-100">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Table Card (Flat border, no shadow) */}
          {leads.length > 0 && (
            <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
              {/* Controls */}
              <div className="p-3 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => {
                      setTableSearch(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search in results..."
                    className="w-full pl-8 pr-3 py-1 border border-gray-300 rounded-md text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-[#4b33e8]"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={stageFilter}
                    onChange={(e) => {
                      setStageFilter(e.target.value as any);
                      setCurrentPage(1);
                    }}
                    className="border border-gray-300 rounded-md px-2 py-1 text-xs text-gray-700 bg-white focus:outline-none focus:ring-1 focus:ring-[#4b33e8]"
                  >
                    <option value="All">All Stages</option>
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                    <option value="Rejected">Rejected</option>
                    <option value="Closed">Closed</option>
                  </select>

                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="border border-gray-300 rounded-md px-2 py-1 text-xs text-gray-700 bg-white focus:outline-none focus:ring-1 focus:ring-[#4b33e8]"
                  >
                    <option value={25}>25 per page</option>
                    <option value={50}>50 per page</option>
                    <option value={100}>100 per page</option>
                    <option value={500}>500 per page</option>
                    <option value={-1}>All</option>
                  </select>
                </div>
              </div>

              {/* Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-semibold">
                    <tr>
                      <th className="py-2.5 px-3.5 w-10 text-center whitespace-nowrap">#</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap">Lead ID</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap">Customer Name</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap">Phone Number</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap">Expiry Date</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap">Stage</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap">Disposition</th>

                      {/* Dynamic Detail Columns */}
                      {detailColumns.map((colName) => (
                        <th key={colName} className="py-2.5 px-3.5 whitespace-nowrap text-gray-800 bg-gray-100/50">
                          {colName}
                        </th>
                      ))}

                      <th className="py-2.5 px-3.5 whitespace-nowrap text-center">Attempts</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap text-center">Batch</th>
                      <th className="py-2.5 px-3.5 whitespace-nowrap">Created Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-gray-800">
                    {paginatedLeads.length === 0 ? (
                      <tr>
                        <td colSpan={11 + detailColumns.length} className="py-8 text-center text-gray-400">
                          No leads found.
                        </td>
                      </tr>
                    ) : (
                      paginatedLeads.map((lead, idx) => {
                        const globalIndex = pageSize === -1 ? idx + 1 : (currentPage - 1) * pageSize + idx + 1;
                        return (
                          <tr key={lead.id || idx} className="hover:bg-gray-50/80 transition-colors">
                            <td className="py-2 px-3.5 text-center text-gray-400">{globalIndex}</td>
                            <td className="py-2 px-3.5 text-gray-500 whitespace-nowrap">{lead.lead_id || '—'}</td>
                            <td className="py-2 px-3.5 font-medium text-gray-900 whitespace-nowrap">
                              {lead.customer_name}
                            </td>
                            <td className="py-2 px-3.5 whitespace-nowrap font-medium text-gray-900">
                              <span className="inline-flex items-center gap-1.5">
                                <span>{lead.decrypted_phone || '—'}</span>
                                {lead.decrypted_phone && (
                                  <button
                                    onClick={() => handleCopyPhone(lead.decrypted_phone)}
                                    title="Copy"
                                    className="text-gray-400 hover:text-gray-600 transition"
                                  >
                                    {copiedPhone === lead.decrypted_phone ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                )}
                              </span>
                            </td>
                            <td className="py-2 px-3.5 whitespace-nowrap text-gray-700">
                              {lead.expiry_date || '—'}
                            </td>
                            <td className="py-2 px-3.5 whitespace-nowrap text-gray-700">
                              {lead.stage}
                            </td>
                            <td className="py-2 px-3.5 whitespace-nowrap text-gray-700">
                              <div>{lead.disposition || '—'}</div>
                              {lead.sub_disposition && (
                                <div className="text-[11px] text-gray-400">{lead.sub_disposition}</div>
                              )}
                            </td>

                            {/* Dynamic Detail Columns */}
                            {detailColumns.map((colName) => {
                              const val = lead.details?.[colName];
                              return (
                                <td key={colName} className="py-2 px-3.5 whitespace-nowrap text-gray-700">
                                  {val || '—'}
                                </td>
                              );
                            })}

                            <td className="py-2 px-3.5 text-center text-gray-500">{lead.attempt_count}</td>
                            <td className="py-2 px-3.5 text-center text-gray-500">
                              {lead.batch_number !== null ? `#${lead.batch_number}` : '—'}
                            </td>
                            <td className="py-2 px-3.5 text-gray-500 whitespace-nowrap">
                              {lead.created_at ? new Date(lead.created_at).toLocaleDateString() : '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {pageSize !== -1 && totalPages > 1 && (
                <div className="p-3 border-t border-gray-200 flex items-center justify-between text-xs text-gray-500">
                  <div>
                    Showing {(currentPage - 1) * pageSize + 1} to{' '}
                    {Math.min(currentPage * pageSize, filteredLeads.length)} of {filteredLeads.length} leads
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                      disabled={currentPage === 1}
                      className="px-2.5 py-1 rounded border border-gray-300 bg-white disabled:opacity-40 hover:bg-gray-50 text-gray-700 transition"
                    >
                      Prev
                    </button>
                    <span className="px-1 text-gray-700">
                      Page {currentPage} of {totalPages}
                    </span>
                    <button
                      onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                      disabled={currentPage === totalPages}
                      className="px-2.5 py-1 rounded border border-gray-300 bg-white disabled:opacity-40 hover:bg-gray-50 text-gray-700 transition"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Empty State */}
          {!counts && !loading && !error && (
            <div className="bg-white rounded-lg border border-gray-200 p-8 text-center">
              <Database className="w-6 h-6 text-gray-400 mx-auto mb-1.5" />
              <p className="text-xs font-medium text-gray-500">Enter a Source ID above to view and download leads.</p>
            </div>
          )}
        </main>
      </div>
    </>
  );
}
