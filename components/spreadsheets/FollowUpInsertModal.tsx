import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CornerDownLeft,
  Hash,
  Loader2,
  Phone,
  Search,
  User,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { decryptPhone, formatMaskedPhone } from "@/lib/phoneUtils";
import {
  ActiveCellCoords,
  colIndexToLetters,
  InsertFieldSpec,
} from "@/lib/spreadsheetTypes";

interface KanbanPipeline {
  id: string;
  name: string;
  filters?: {
    dispositions?: string[];
    sub_dispositions?: string[];
    outcomes?: string[];
  };
}

interface FollowUpCustomerRow {
  id: string;
  customer_name: string | null;
  phone_no: string | null;
  campaign_id: string | null;
  campaign_name: string;
  disposition: string | null;
  sub_disposition: string | null;
  outcome: string | null;
  next_called_at: string | null;
  expiry_date: string | null;
  notes: string | null;
  live_notes: string | null;
  customer_details: unknown;
  decryptedDigits: string;
  maskedPhone: string;
  isOverdue: boolean;
}

interface FollowUpInsertModalProps {
  isOpen: boolean;
  userId: string;
  organizationId?: string | null;
  isClient?: boolean;
  targetCell: ActiveCellCoords;
  onClose: () => void;
  onInsert: (fields: InsertFieldSpec[], includeHeaders: boolean) => void;
}

const STORAGE_SELECTED_KEYS = "tfc_sheet_followup_selected_cols_v1";
const DEFAULT_SELECTED_KEYS = ["customer_name", "phone_no", "sub_disposition", "next_called_at"];

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatShortDate(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatFieldLabel(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function extractDynamicDetails(details: unknown): Array<{ key: string; label: string; value: string }> {
  if (!details) return [];
  let parsed: unknown = details;
  if (typeof details === "string") {
    try {
      parsed = JSON.parse(details);
    } catch {
      return details.trim()
        ? [{ key: "detail_notes", label: "Details", value: details.trim() }]
        : [];
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [];
  }

  const obj = parsed as Record<string, unknown>;
  let sourceObj: Record<string, unknown> = obj;

  // Handle structured versioned customer_details ({ active_details, history })
  if (
    typeof obj.active_details === "string" &&
    obj.history &&
    typeof obj.history === "object"
  ) {
    const historyMap = obj.history as Record<string, unknown>;
    const activeEntry = historyMap[obj.active_details];
    if (activeEntry && typeof activeEntry === "object" && !Array.isArray(activeEntry)) {
      sourceObj = activeEntry as Record<string, unknown>;
    }
  }

  const ignoredKeys = new Set([
    "active_details",
    "history",
    "phone",
    "phone_no",
    "mobile",
    "mobile_no",
    "customer_name",
  ]);

  const results: Array<{ key: string; label: string; value: string }> = [];
  for (const [rawKey, rawVal] of Object.entries(sourceObj)) {
    if (ignoredKeys.has(rawKey.toLowerCase())) continue;
    if (rawVal === null || rawVal === undefined) continue;
    if (typeof rawVal === "object") continue;
    const strVal = String(rawVal).trim();
    if (!strVal) continue;
    results.push({
      key: `detail:${rawKey}`,
      label: formatFieldLabel(rawKey),
      value: strVal,
    });
  }

  return results;
}

function buildLeadFields(lead: FollowUpCustomerRow): InsertFieldSpec[] {
  const fields: InsertFieldSpec[] = [
    {
      key: "customer_name",
      label: "Customer Name",
      value: lead.customer_name || "Unnamed",
    },
    {
      key: "phone_no",
      label: "Phone Number",
      value: lead.maskedPhone || "N/A",
      callMeta:
        lead.id && lead.campaign_id
          ? {
              customerId: lead.id,
              campaignId: lead.campaign_id,
              customerName: lead.customer_name || "Customer",
              maskedPhone: lead.maskedPhone || "N/A",
            }
          : undefined,
    },
  ];

  if (lead.campaign_name) {
    fields.push({ key: "campaign_name", label: "Campaign", value: lead.campaign_name });
  }
  if (lead.disposition) {
    fields.push({ key: "disposition", label: "Disposition", value: lead.disposition });
  }
  if (lead.sub_disposition) {
    fields.push({ key: "sub_disposition", label: "Sub-Disposition", value: lead.sub_disposition });
  }
  if (lead.outcome) {
    fields.push({ key: "outcome", label: "Outcome", value: lead.outcome });
  }
  if (lead.next_called_at) {
    fields.push({
      key: "next_called_at",
      label: "Next Callback",
      value: formatDateTime(lead.next_called_at),
    });
  }
  if (lead.expiry_date) {
    fields.push({
      key: "expiry_date",
      label: "Expiry Date",
      value: formatShortDate(lead.expiry_date),
    });
  }
  if (lead.notes && lead.notes.trim()) {
    fields.push({ key: "notes", label: "Notes", value: lead.notes.trim() });
  }
  if (lead.live_notes && lead.live_notes.trim()) {
    fields.push({ key: "live_notes", label: "Live Notes", value: lead.live_notes.trim() });
  }

  const dynamicFields = extractDynamicDetails(lead.customer_details);
  for (const df of dynamicFields) {
    fields.push(df);
  }

  return fields;
}

function matchesPipeline(lead: FollowUpCustomerRow, pipeline: KanbanPipeline): boolean {
  const filters = pipeline.filters;
  if (!filters) return true;
  const subDisps = (filters.sub_dispositions || []).map((s) => s.toLowerCase().trim());
  const outcomes = (filters.outcomes || []).map((o) => o.toLowerCase().trim());
  const leadSub = (lead.sub_disposition || "").toLowerCase().trim();
  const leadOutcome = (lead.outcome || "").toLowerCase().trim();

  if (subDisps.length > 0 && !subDisps.some((s) => leadSub === s || leadSub.includes(s))) {
    return false;
  }
  if (outcomes.length > 0 && !outcomes.some((o) => leadOutcome === o || leadOutcome.includes(o))) {
    return false;
  }
  return true;
}

export default function FollowUpInsertModal({
  isOpen,
  userId,
  organizationId,
  isClient,
  targetCell,
  onClose,
  onInsert,
}: FollowUpInsertModalProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [leads, setLeads] = useState<FollowUpCustomerRow[]>([]);
  const [pipelines, setPipelines] = useState<KanbanPipeline[]>([]);
  const [activeBucket, setActiveBucket] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const [selectedLead, setSelectedLead] = useState<FollowUpCustomerRow | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>(DEFAULT_SELECTED_KEYS);
  const [includeHeaders, setIncludeHeaders] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  // Load agent's follow-up buckets and follow-up leads when opened
  useEffect(() => {
    if (!isOpen || !userId) return;

    let cancelled = false;
    setStep(1);
    setSelectedLead(null);
    setSearchQuery("");
    setActiveBucket("all");
    setHighlightedIdx(0);

    // Restore preferred field selection
    try {
      const saved = localStorage.getItem(STORAGE_SELECTED_KEYS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSelectedKeys(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }

    const loadFollowUps = async () => {
      setLoading(true);
      try {
        let campsQuery = supabase
          .from("campaigns")
          .select("id, name")
          .eq("status", "active");

        if (isClient && organizationId) {
          campsQuery = campsQuery.eq("organization_id", organizationId);
        }

        const [campsRes, kanbanRes] = await Promise.all([
          campsQuery,
          supabase
            .from("user_kanban_settings")
            .select("pipelines")
            .eq("user_id", userId)
            .maybeSingle(),
        ]);

        const activeCampaigns = campsRes.data || [];
        const campMap: Record<string, string> = {};
        const activeCampaignIds: string[] = [];
        for (const c of activeCampaigns) {
          if (c.id) {
            activeCampaignIds.push(c.id);
            campMap[c.id] = c.name || "Campaign";
          }
        }

        const userPipelines = Array.isArray(kanbanRes.data?.pipelines)
          ? (kanbanRes.data.pipelines as KanbanPipeline[])
          : [];

        if (!cancelled) {
          setPipelines(userPipelines);
        }

        if (activeCampaignIds.length === 0) {
          if (!cancelled) setLeads([]);
          return;
        }

        const { data: custRows, error: custErr } = await supabase
          .from("customers")
          .select(
            "id, customer_name, phone_no, campaign_id, disposition, sub_disposition, outcome, next_called_at, expiry_date, notes, live_notes, customer_details"
          )
          .in("campaign_id", activeCampaignIds)
          .in("disposition", ["Callback", "Call Back", "Follow Up", "FollowUp"])
          .or(`assigned_to.eq.${userId},managed_by.eq.${userId}`)
          .order("next_called_at", { ascending: true })
          .limit(300);

        if (custErr) {
          console.error("[FollowUpInsertModal] Load error:", custErr);
          if (!cancelled) setLeads([]);
          return;
        }

        const nowMs = Date.now();
        const mapped: FollowUpCustomerRow[] = (custRows || []).map((row) => {
          const decrypted = row.phone_no ? decryptPhone(row.phone_no) : "";
          const digits = decrypted.replace(/\D/g, "");
          const masked = row.phone_no ? formatMaskedPhone(row.phone_no) : "N/A";
          const nextMs = row.next_called_at ? new Date(row.next_called_at).getTime() : NaN;
          return {
            id: row.id,
            customer_name: row.customer_name,
            phone_no: row.phone_no,
            campaign_id: row.campaign_id,
            campaign_name: row.campaign_id ? campMap[row.campaign_id] || "Campaign" : "",
            disposition: row.disposition,
            sub_disposition: row.sub_disposition,
            outcome: row.outcome,
            next_called_at: row.next_called_at,
            expiry_date: row.expiry_date,
            notes: row.notes,
            live_notes: row.live_notes,
            customer_details: row.customer_details,
            decryptedDigits: digits,
            maskedPhone: masked,
            isOverdue: !isNaN(nextMs) && nextMs < nowMs,
          };
        });

        if (!cancelled) {
          setLeads(mapped);
        }
      } catch (err) {
        console.error("[FollowUpInsertModal] Unexpected error:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadFollowUps();

    const focusTimer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);

    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
    };
  }, [isOpen, userId, organizationId, isClient]);

  // Derive buckets (user's configured kanban buckets, or fallback sub-dispositions)
  const buckets = useMemo(() => {
    const list: Array<{ id: string; label: string; count: number; match: (l: FollowUpCustomerRow) => boolean }> = [
      { id: "all", label: "All Follow-Ups", count: leads.length, match: () => true },
    ];

    if (pipelines.length > 0) {
      for (const p of pipelines) {
        const matcher = (l: FollowUpCustomerRow) => matchesPipeline(l, p);
        list.push({
          id: `pipe:${p.id}`,
          label: p.name,
          count: leads.filter(matcher).length,
          match: matcher,
        });
      }
    } else {
      const subMap = new Map<string, string>();
      for (const l of leads) {
        if (l.sub_disposition && l.sub_disposition.trim()) {
          const norm = l.sub_disposition.trim().toLowerCase();
          if (!subMap.has(norm)) subMap.set(norm, l.sub_disposition.trim());
        }
      }
      for (const [norm, display] of subMap.entries()) {
        const matcher = (l: FollowUpCustomerRow) =>
          (l.sub_disposition || "").trim().toLowerCase() === norm;
        list.push({
          id: `sub:${norm}`,
          label: display,
          count: leads.filter(matcher).length,
          match: matcher,
        });
      }
    }

    return list;
  }, [leads, pipelines]);

  const filteredLeads = useMemo(() => {
    const bucketObj = buckets.find((b) => b.id === activeBucket) || buckets[0];
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, "");

    return leads.filter((lead) => {
      if (bucketObj && !bucketObj.match(lead)) return false;
      if (!q) return true;
      const nameMatch = (lead.customer_name || "").toLowerCase().includes(q);
      const phoneMatch = qDigits.length > 0 && lead.decryptedDigits.includes(qDigits);
      const campMatch = lead.campaign_name.toLowerCase().includes(q);
      return nameMatch || phoneMatch || campMatch;
    });
  }, [leads, buckets, activeBucket, searchQuery]);

  const availableFields = useMemo(() => {
    if (!selectedLead) return [];
    return buildLeadFields(selectedLead);
  }, [selectedLead]);

  const selectedFieldsOrdered = useMemo(() => {
    return availableFields.filter((f) => selectedKeys.includes(f.key));
  }, [availableFields, selectedKeys]);

  const handleSelectLead = (lead: FollowUpCustomerRow) => {
    setSelectedLead(lead);
    const fields = buildLeadFields(lead);
    const validKeys = new Set(fields.map((f) => f.key));
    setSelectedKeys((prev) => {
      const kept = prev.filter((k) => validKeys.has(k));
      if (kept.length > 0) return kept;
      return fields.slice(0, 4).map((f) => f.key);
    });
    setStep(2);
  };

  const toggleFieldKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try {
        localStorage.setItem(STORAGE_SELECTED_KEYS, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleConfirmInsert = useCallback(() => {
    if (selectedFieldsOrdered.length === 0) return;
    try {
      localStorage.setItem(
        STORAGE_SELECTED_KEYS,
        JSON.stringify(selectedFieldsOrdered.map((f) => f.key))
      );
    } catch {
      // ignore
    }
    onInsert(selectedFieldsOrdered, includeHeaders);
  }, [selectedFieldsOrdered, includeHeaders, onInsert]);

  // Keep keyboard-highlighted row visible inside scroll container
  useEffect(() => {
    if (!isOpen || step !== 1) return;
    const container = listContainerRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(
      `[data-palette-idx="${highlightedIdx}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [isOpen, step, highlightedIdx]);

  // Handle Escape / Enter keyboard shortcuts inside modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (step === 2) {
          setStep(1);
          setTimeout(() => searchInputRef.current?.focus(), 40);
        } else {
          onClose();
        }
        return;
      }

      if (step === 1 && filteredLeads.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHighlightedIdx((prev) => Math.min(prev + 1, filteredLeads.length - 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setHighlightedIdx((prev) => Math.max(prev - 1, 0));
        } else if (e.key === "Enter") {
          e.preventDefault();
          const chosen = filteredLeads[highlightedIdx] || filteredLeads[0];
          if (chosen) handleSelectLead(chosen);
        }
        return;
      }

      if (step === 2 && (e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        if (selectedFieldsOrdered.length > 0) {
          handleConfirmInsert();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, step, filteredLeads, highlightedIdx, onClose, selectedFieldsOrdered, handleConfirmInsert]);

  if (!isOpen) return null;

  const previewRowNum = includeHeaders && targetCell.row === 0 ? 2 : targetCell.row + 1;

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/25 flex items-start justify-center pt-[10vh] px-4 pb-6"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl w-full max-w-[600px] max-h-[72vh] flex flex-col overflow-hidden border border-black/[0.08] shadow-[0_16px_64px_rgba(15,23,42,0.18),0_2px_8px_rgba(15,23,42,0.06)]"
        onClick={(e) => e.stopPropagation()}
      >
        {step === 1 ? (
          <>
            {/* Notion-style Top Search Bar */}
            <div className="h-[48px] px-3.5 border-b border-gray-100 flex items-center gap-2.5 shrink-0">
              <Search className="w-4 h-4 text-gray-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setHighlightedIdx(0);
                }}
                placeholder="Search follow-up customer by name or number..."
                className="flex-1 min-w-0 bg-transparent text-[14px] text-[#37352f] placeholder:text-gray-400 focus:outline-none"
              />
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-gray-100 text-[11px] font-mono font-medium text-gray-500 shrink-0"
                title={`Will fill starting at cell ${targetCell.a1}`}
              >
                <Hash className="w-2.5 h-2.5 text-gray-400" />
                {targetCell.a1}
              </span>
            </div>

            {/* Notion-style Compact Bucket Filter Strip */}
            <div className="px-3 py-1.5 border-b border-gray-100 flex items-center gap-1 overflow-x-auto shrink-0 bg-[#fbfbfa]">
              {buckets.map((bucket) => {
                const isActive = activeBucket === bucket.id;
                return (
                  <button
                    key={bucket.id}
                    type="button"
                    onClick={() => {
                      setActiveBucket(bucket.id);
                      setHighlightedIdx(0);
                    }}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      isActive
                        ? "bg-[#4b33e8]/10 text-[#4b33e8]"
                        : "text-gray-500 hover:bg-gray-200/60 hover:text-[#37352f]"
                    }`}
                  >
                    {bucket.label}
                    <span
                      className={`ml-1 text-[10px] ${
                        isActive ? "text-[#4b33e8]/70" : "text-gray-400"
                      }`}
                    >
                      {bucket.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Notion-style Compact Command List */}
            <div
              ref={listContainerRef}
              className="flex-1 overflow-y-auto px-1.5 py-1.5 min-h-[220px]"
            >
              {loading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-gray-400">
                  <Loader2 className="w-4 h-4 text-[#4b33e8] animate-spin" />
                  <p className="text-xs">Loading follow-up buckets...</p>
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="py-12 text-center px-4">
                  <p className="text-[13px] font-medium text-[#37352f]">No matching follow-ups</p>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    Try searching a customer name, number, or switch bucket filter.
                  </p>
                </div>
              ) : (
                <>
                  <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-gray-400 flex items-center justify-between">
                    <span>Follow-up leads</span>
                    <span>{filteredLeads.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {filteredLeads.map((lead, idx) => {
                      const isHighlighted = idx === highlightedIdx;
                      return (
                        <button
                          key={lead.id}
                          data-palette-idx={idx}
                          type="button"
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onClick={() => handleSelectLead(lead)}
                          className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                            isHighlighted ? "bg-[#f2f1ee]" : "bg-transparent hover:bg-[#f7f6f3]"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <User
                              className={`w-4 h-4 shrink-0 ${
                                isHighlighted ? "text-[#37352f]" : "text-gray-400"
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[13px] font-medium text-[#37352f] truncate">
                                  {lead.customer_name || "Unnamed Customer"}
                                </span>
                                <span className="text-gray-300 text-xs shrink-0">·</span>
                                <span className="font-mono text-[11.5px] text-gray-500 shrink-0">
                                  {lead.maskedPhone}
                                </span>
                              </div>
                              {(lead.campaign_name || lead.sub_disposition) && (
                                <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-gray-400 truncate">
                                  {lead.sub_disposition && (
                                    <span className="text-gray-500 truncate">
                                      {lead.sub_disposition}
                                    </span>
                                  )}
                                  {lead.sub_disposition && lead.campaign_name && (
                                    <span className="text-gray-300">/</span>
                                  )}
                                  {lead.campaign_name && (
                                    <span className="truncate">{lead.campaign_name}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {lead.next_called_at && (
                              <span
                                className={`text-[11px] whitespace-nowrap ${
                                  lead.isOverdue ? "text-rose-500 font-medium" : "text-gray-400"
                                }`}
                              >
                                {formatDateTime(lead.next_called_at)}
                              </span>
                            )}
                            {isHighlighted && (
                              <CornerDownLeft className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Notion-style Subtle Keyboard Hints Footer */}
            <div className="h-[34px] px-3.5 border-t border-gray-100 bg-[#fbfbfa] flex items-center justify-between text-[11px] text-gray-400 shrink-0">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <kbd className="px-1 py-0.5 text-[10px] font-sans bg-white border border-gray-200 rounded text-gray-500">
                    ↑↓
                  </kbd>
                  <span>Navigate</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="px-1 py-0.5 text-[10px] font-sans bg-white border border-gray-200 rounded text-gray-500">
                    ↵
                  </kbd>
                  <span>Select</span>
                </span>
              </div>
              <span className="inline-flex items-center gap-1">
                <kbd className="px-1 py-0.5 text-[10px] font-sans bg-white border border-gray-200 rounded text-gray-500">
                  Esc
                </kbd>
                <span>Close</span>
              </span>
            </div>
          </>
        ) : (
          <>
            {/* Notion-style Drill-down Bar (Step 2) */}
            <div className="h-[48px] px-3 border-b border-gray-100 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setStep(1);
                    setTimeout(() => searchInputRef.current?.focus(), 40);
                  }}
                  className="p-1 flex items-center justify-center rounded-md text-gray-400 hover:text-[#37352f] hover:bg-gray-100 shrink-0 cursor-pointer transition-colors"
                  title="Back to follow-ups"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[13.5px] font-medium text-[#37352f] truncate">
                  {selectedLead?.customer_name || "Customer Details"}
                </span>
                <span className="text-gray-300 text-xs shrink-0">·</span>
                <span className="font-mono text-[11.5px] text-gray-500 shrink-0">
                  {selectedLead?.maskedPhone}
                </span>
              </div>

              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-gray-100 text-[11px] font-mono font-medium text-gray-500 shrink-0">
                <Hash className="w-2.5 h-2.5 text-gray-400" />
                {targetCell.a1}
              </span>
            </div>

            {/* Compact Selection Toolbar */}
            <div className="px-3.5 py-1.5 border-b border-gray-100 bg-[#fbfbfa] flex items-center justify-between gap-3 flex-wrap shrink-0">
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelectedKeys(availableFields.map((f) => f.key))}
                  className="font-medium text-[#4b33e8] hover:underline cursor-pointer"
                >
                  Select all
                </button>
                <span className="text-gray-300">·</span>
                <button
                  type="button"
                  onClick={() => setSelectedKeys([])}
                  className="font-medium text-gray-500 hover:text-[#37352f] cursor-pointer"
                >
                  Clear
                </button>
                <span className="text-gray-400">({selectedFieldsOrdered.length})</span>
              </div>

              <label className="inline-flex items-center gap-1.5 text-[11.5px] text-gray-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeHeaders}
                  onChange={(e) => setIncludeHeaders(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-gray-300 text-[#4b33e8] focus:ring-[#4b33e8] cursor-pointer"
                />
                <span>
                  {targetCell.row === 0 ? "Header row (Row 1)" : "Include headers above"}
                </span>
              </label>
            </div>

            {/* Notion-style Property List */}
            <div className="flex-1 overflow-y-auto px-1.5 py-1.5 min-h-[180px]">
              <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-gray-400">
                Select columns to insert
              </div>
              <div className="space-y-0.5">
                {availableFields.map((field) => {
                  const isChecked = selectedKeys.includes(field.key);
                  const isPhoneField = field.key === "phone_no";
                  return (
                    <button
                      key={field.key}
                      type="button"
                      onClick={() => toggleFieldKey(field.key)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-2.5 cursor-pointer ${
                        isChecked
                          ? "bg-[#f2f1ee] hover:bg-[#eceae5]"
                          : "bg-transparent hover:bg-[#f7f6f3]"
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 transition-colors ${
                          isChecked
                            ? "bg-[#4b33e8] text-white"
                            : "border border-gray-300 bg-white"
                        }`}
                      >
                        {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
                      </span>

                      <span className="text-[12.5px] font-medium text-[#37352f] w-[140px] shrink-0 truncate">
                        {field.label}
                      </span>

                      <span
                        className="text-[12px] text-gray-500 flex-1 min-w-0 truncate"
                        title={field.value}
                      >
                        {field.value}
                      </span>

                      {isPhoneField && field.callMeta && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-medium shrink-0">
                          <Phone className="w-2.5 h-2.5" />
                          Hover Call
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Cell Fill Preview Strip */}
            {selectedFieldsOrdered.length > 0 && (
              <div className="px-3.5 py-2 border-t border-gray-100 bg-[#fbfbfa] flex items-center gap-1.5 overflow-x-auto shrink-0">
                <span className="text-[10.5px] font-medium text-gray-400 shrink-0 mr-0.5">
                  Preview:
                </span>
                {selectedFieldsOrdered.map((f, idx) => {
                  const cellRef = `${colIndexToLetters(targetCell.col + idx)}${previewRowNum}`;
                  return (
                    <span
                      key={f.key}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-gray-200/80 text-[11px] whitespace-nowrap"
                    >
                      <span className="font-mono font-semibold text-[#4b33e8]">{cellRef}</span>
                      <span className="text-gray-600 max-w-[100px] truncate">{f.value}</span>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Notion-style Action Footer */}
            <div className="h-[42px] px-3.5 border-t border-gray-100 bg-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-3 text-[11px] text-gray-400">
                <span className="inline-flex items-center gap-1">
                  <kbd className="px-1 py-0.5 text-[10px] font-sans bg-gray-50 border border-gray-200 rounded text-gray-500">
                    Esc
                  </kbd>
                  <span>Back</span>
                </span>
                <span className="hidden sm:inline-flex items-center gap-1">
                  <kbd className="px-1 py-0.5 text-[10px] font-sans bg-gray-50 border border-gray-200 rounded text-gray-500">
                    Ctrl ↵
                  </kbd>
                  <span>Insert</span>
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 rounded-md text-[12px] font-medium text-gray-500 hover:bg-gray-100 hover:text-[#37352f] cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedFieldsOrdered.length === 0}
                  onClick={handleConfirmInsert}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-[12px] font-medium transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <span>Insert {selectedFieldsOrdered.length}</span>
                  <CornerDownLeft className="w-3 h-3" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
