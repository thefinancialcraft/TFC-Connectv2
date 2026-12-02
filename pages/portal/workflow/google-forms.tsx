import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useUser } from '@/context/UserContext';
import { getUserDashboardLevel, DashboardLevel } from '@/lib/dashboardUtils';
import { supabase } from '@/lib/supabase';

interface GoogleFormWorkflow {
  id: string;
  org_id: string;
  workflow_name: string;
  description?: string;
  campaign_id: string;
  source_name: string;
  field_mapping: {
    name_field: string;
    phone_field: string;
    email_field: string;
  };
  expiry_mode: string;
  expiry_days: number;
  expiry_column?: string;
  assignment_type: string;
  assigned_agent_id?: string;
  round_robin_agents: string[];
  webhook_token: string;
  total_leads_synced: number;
  last_synced_at?: string;
  is_active: boolean;
  created_at: string;
  campaign?: {
    id: string;
    name: string;
  };
}

export default function GoogleFormsWorkflowPage() {
  const router = useRouter();
  const { user, mounted, loading: authLoading } = useUser();

  const [loading, setLoading] = useState(true);
  const [workflows, setWorkflows] = useState<GoogleFormWorkflow[]>([]);
  const [campaigns, setCampaigns] = useState<
    Array<{ id: string; name: string; status?: string; organization_id?: string; company_name?: string | null }>
  >([]);
  const [agents, setAgents] = useState<Array<{ user_id: string; user_name: string }>>([]);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Form Fields
  const [wfName, setWfName] = useState('');
  const [wfDesc, setWfDesc] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [sourceTag, setSourceTag] = useState('');
  const [nameField, setNameField] = useState('Full Name');
  const [phoneField, setPhoneField] = useState('Phone Number');
  const [emailField, setEmailField] = useState('Email Address');
  const [expiryMode, setExpiryMode] = useState<'relative_days' | 'column_value' | 'none'>('relative_days');
  const [expiryDays, setExpiryDays] = useState(15);
  const [expiryColumn, setExpiryColumn] = useState('');
  const [assignmentType, setAssignmentType] = useState<'unassigned' | 'single_agent' | 'round_robin'>('unassigned');
  const [assignedAgentId, setAssignedAgentId] = useState('');
  const [selectedRoundRobinAgents, setSelectedRoundRobinAgents] = useState<string[]>([]);

  // Script Modal State
  const [selectedWorkflowForScript, setSelectedWorkflowForScript] = useState<GoogleFormWorkflow | null>(null);
  const [copied, setCopied] = useState(false);

  // Authorization check
  const levelInfo = useMemo(() => {
    if (!user) return { isLevel1: false, isLevel2: false };
    const level = getUserDashboardLevel(user);
    const role = (user.role || '').toLowerCase().trim();
    const designation = (user.designation || '').toLowerCase().trim();

    const isLevel1 =
      level === DashboardLevel.LEVEL_1_ADMIN ||
      (!user.isClient && (role === 'superadmin' || role === 'super_admin' || designation === 'ceo'));

    const isLevel2 =
      level === DashboardLevel.LEVEL_2_CLIENT_CEO ||
      (user.isClient === true && designation === 'ceo');

    return { isLevel1, isLevel2 };
  }, [user]);

  // Fetch Workflows, Campaigns & Agents (server-side via admin client to avoid RLS / org_id issues)
  const fetchWorkflows = useCallback(async () => {
    try {
      setLoading(true);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch('/api/workflow/google-form', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        const data = await res.json();
        setWorkflows(data.workflows || []);

        if (Array.isArray(data.campaigns) && data.campaigns.length > 0) {
          setCampaigns(data.campaigns);
          setSelectedCampaignId((prev) =>
            data.campaigns.some((c: any) => c.id === prev) ? prev : data.campaigns[0].id
          );
        }
        if (Array.isArray(data.agents) && data.agents.length > 0) {
          setAgents(data.agents);
        }
      }
    } catch (err) {
      console.error('Error loading workflows:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Client-side Fallback for Campaigns & Agents (supports both org users and Level 1 admins)
  const fetchMetaDropdowns = useCallback(async () => {
    if (!user) return;
    const isGlobalAdmin = levelInfo.isLevel1 || !user.isClient;
    if (!isGlobalAdmin && !user.organization_id) return;

    try {
      let cmpQuery = supabase
        .from('campaigns')
        .select('id, name, status, organization_id')
        .ilike('status', 'active')
        .order('name', { ascending: true });

      let profQuery = supabase
        .from('user_profiles')
        .select('user_id, user_name')
        .order('user_name', { ascending: true });

      if (!isGlobalAdmin && user.organization_id) {
        cmpQuery = cmpQuery.eq('organization_id', user.organization_id);
        profQuery = profQuery.eq('organization_id', user.organization_id);
      }

      const [cmpRes, profRes] = await Promise.all([cmpQuery, profQuery]);

      let campaignData = cmpRes.data || [];
      if (campaignData.length === 0) {
        let allQuery = supabase
          .from('campaigns')
          .select('id, name, status, organization_id')
          .order('name', { ascending: true });
        if (!isGlobalAdmin && user.organization_id) {
          allQuery = allQuery.eq('organization_id', user.organization_id);
        }
        const { data: allCamps } = await allQuery;
        if (allCamps && allCamps.length > 0) {
          campaignData = allCamps;
        }
      }

      if (campaignData.length > 0) {
        setCampaigns((prev) => (prev.length > 0 ? prev : campaignData));
        setSelectedCampaignId((prev) => (prev ? prev : campaignData[0].id));
      }
      if (profRes.data && profRes.data.length > 0) {
        setAgents((prev) => (prev.length > 0 ? prev : profRes.data!));
      }
    } catch (err) {
      console.error('Error fetching dropdowns:', err);
    }
  }, [user, levelInfo.isLevel1]);

  useEffect(() => {
    if (mounted && !authLoading) {
      if (!user) {
        router.replace('/portal/login');
        return;
      }
      fetchWorkflows();
      fetchMetaDropdowns();
    }
  }, [mounted, authLoading, user, router, fetchWorkflows, fetchMetaDropdowns]);

  // Handle Create Workflow
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) {
      setModalError('Workflow name is required.');
      return;
    }
    if (!selectedCampaignId) {
      setModalError('Please select a target campaign.');
      return;
    }

    try {
      setCreating(true);
      setModalError(null);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) throw new Error('Not authenticated');

      const res = await fetch('/api/workflow/google-form', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          workflow_name: wfName.trim(),
          description: wfDesc.trim() || undefined,
          campaign_id: selectedCampaignId,
          source_name: sourceTag.trim() || wfName.trim(),
          field_mapping: {
            name_field: nameField.trim() || 'Full Name',
            phone_field: phoneField.trim() || 'Phone Number',
            email_field: emailField.trim() || 'Email Address',
          },
          expiry_mode: expiryMode,
          expiry_days: expiryMode === 'relative_days' ? Number(expiryDays) : 15,
          expiry_column: expiryMode === 'column_value' ? expiryColumn.trim() : undefined,
          assignment_type: assignmentType,
          assigned_agent_id: assignmentType === 'single_agent' ? assignedAgentId : undefined,
          round_robin_agents: assignmentType === 'round_robin' ? selectedRoundRobinAgents : [],
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create workflow');
      }

      setBannerMessage({ type: 'success', text: `Workflow "${wfName}" created successfully!` });
      setShowCreateModal(false);
      resetForm();
      await fetchWorkflows();

      // Open Script modal immediately for the new workflow
      if (data.workflow) {
        setSelectedWorkflowForScript(data.workflow);
      }
    } catch (err: any) {
      setModalError(err.message || 'Error creating workflow');
    } finally {
      setCreating(false);
    }
  };

  const resetForm = () => {
    setWfName('');
    setWfDesc('');
    setSourceTag('');
    setNameField('Full Name');
    setPhoneField('Phone Number');
    setEmailField('Email Address');
    setExpiryMode('relative_days');
    setExpiryDays(15);
    setExpiryColumn('');
    setAssignmentType('unassigned');
    setAssignedAgentId('');
    setSelectedRoundRobinAgents([]);
  };

  // Toggle Active State
  const handleToggleActive = async (wf: GoogleFormWorkflow) => {
    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch(`/api/workflow/google-form/${wf.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ is_active: !wf.is_active }),
      });

      if (res.ok) {
        setWorkflows((prev) =>
          prev.map((item) => (item.id === wf.id ? { ...item, is_active: !wf.is_active } : item))
        );
      }
    } catch (err) {
      console.error('Error toggling workflow:', err);
    }
  };

  // Delete Workflow
  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to delete workflow "${name}"?`)) return;

    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch(`/api/workflow/google-form/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        setWorkflows((prev) => prev.filter((item) => item.id !== id));
        setBannerMessage({ type: 'success', text: 'Workflow deleted successfully.' });
      }
    } catch (err) {
      console.error('Error deleting workflow:', err);
    }
  };

  // Generate Apps Script Code
  const generatedScriptCode = useMemo(() => {
    if (!selectedWorkflowForScript) return '';
    const wf = selectedWorkflowForScript;
    const isLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    const origin = isLocal ? 'https://www.rynxly.in' : (typeof window !== 'undefined' ? window.location.origin : 'https://www.rynxly.in');
    const webhookUrl = `${origin}/api/workflow/google-form/webhook`;

    return `/**
 * Direct Google Form Apps Script for Auto-Syncing Leads to CRM
 * Workflow: ${wf.workflow_name}
 * Target Campaign: ${wf.campaign?.name || wf.campaign_id}
 */

function onFormSubmit(e) {
  var webhookUrl = "${webhookUrl}";
  var formData = {};

  if (e && e.response && typeof e.response.getItemResponses === 'function') {
    // 1. Direct Google Form submission (Recommended)
    var itemResponses = e.response.getItemResponses();
    for (var i = 0; i < itemResponses.length; i++) {
      var itemResponse = itemResponses[i];
      var title = itemResponse.getItem().getTitle();
      var answer = itemResponse.getResponse();
      formData[title] = Array.isArray(answer) ? answer.join(", ") : answer;
    }

    // Capture built-in "Collect email addresses" field if enabled
    try {
      var respondentEmail = e.response.getRespondentEmail();
      if (respondentEmail && !formData["Email Address"] && !formData["Email"]) {
        formData["Email Address"] = respondentEmail;
      }
    } catch (emailErr) {}
  } else if (e && e.namedValues) {
    // 2. Linked Google Sheet submission fallback
    for (var key in e.namedValues) {
      var val = e.namedValues[key];
      formData[key] = (Array.isArray(val) && val.length > 0) ? val[0] : val;
    }
  }

  var payload = {
    workflow_id: "${wf.id}",
    token: "${wf.webhook_token}",
    form_data: formData
  };

  var options = {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  try {
    var response = UrlFetchApp.fetch(webhookUrl, options);
    Logger.log("CRM Response (" + response.getResponseCode() + "): " + response.getContentText());
  } catch (err) {
    Logger.log("Error sending to CRM: " + err.toString());
  }
}

// Run this function ONCE to auto-create the Google Form trigger
function setupFormTrigger() {
  var form = FormApp.getActiveForm();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'onFormSubmit') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('onFormSubmit').forForm(form).onFormSubmit().create();
  Logger.log("Trigger created successfully for form: " + form.getTitle());
}`;
  }, [selectedWorkflowForScript]);

  // Copy code handler
  const handleCopyCode = () => {
    if (!generatedScriptCode) return;
    navigator.clipboard.writeText(generatedScriptCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  if (!mounted || authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="w-10 h-10 border-4 border-[#0F9D58] border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-[#787E9D] font-medium text-sm">Loading Google Form Workflows...</p>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>Google Forms &amp; Sheets Sync | TFC Connect</title>
      </Head>

      <div className="container mx-auto px-4 sm:px-6 py-6 md:py-8 space-y-6 max-w-[1400px]">
        {/* Header Breadcrumb */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-gray-200">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#787E9D] mb-1">
              <Link href="/workflow" className="hover:text-[#4b33e8] transition-colors">
                Workflow
              </Link>
              <span>/</span>
              <span className="text-[#263238] font-medium">Google Forms Sync</span>
            </div>
            <h1 className="text-2xl font-bold text-[#263238] flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-lg bg-[#0F9D58]/10 text-[#0F9D58] flex items-center justify-center text-base">
                <i className="fi flex fi-rr-form"></i>
              </span>
              Google Forms &amp; Sheets Sync
            </h1>
            <p className="text-xs text-[#787E9D] mt-1">
              Connect multiple Google Forms/Sheets to different campaigns with custom name, phone, and expiry date conditions.
            </p>
          </div>

          <button
            onClick={() => {
              setModalError(null);
              if (campaigns.length === 0) {
                fetchWorkflows();
                fetchMetaDropdowns();
              }
              setShowCreateModal(true);
            }}
            className="px-4 py-2 rounded-xl bg-[#0F9D58] hover:bg-[#0b8043] text-white text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-sm"
          >
            <i className="fi flex fi-rr-plus"></i>
            <span>Create Form Workflow</span>
          </button>
        </div>

        {/* Banner Alert */}
        {bannerMessage && (
          <div
            className={`p-3.5 rounded-xl text-xs font-medium flex items-center justify-between ${
              bannerMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              <i
                className={`fi flex ${
                  bannerMessage.type === 'success' ? 'fi-rr-check-circle text-emerald-600' : 'fi-rr-exclamation text-rose-600'
                }`}
              ></i>
              <span>{bannerMessage.text}</span>
            </div>
            <button onClick={() => setBannerMessage(null)} className="text-[#787E9D] hover:text-[#263238]">
              <i className="fi flex fi-rr-cross"></i>
            </button>
          </div>
        )}

        {/* Telemetry Stats Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-gray-200 bg-white shadow-2xs">
            <span className="text-xs text-[#787E9D] font-medium">Total Workflows</span>
            <div className="text-2xl font-bold text-[#263238] mt-1">{workflows.length}</div>
          </div>
          <div className="p-4 rounded-xl border border-gray-200 bg-white shadow-2xs">
            <span className="text-xs text-[#787E9D] font-medium">Active Form Integrations</span>
            <div className="text-2xl font-bold text-[#0F9D58] mt-1">
              {workflows.filter((w) => w.is_active).length}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-gray-200 bg-white shadow-2xs">
            <span className="text-xs text-[#787E9D] font-medium">Total Leads Ingested</span>
            <div className="text-2xl font-bold text-[#4b33e8] mt-1">
              {workflows.reduce((acc, w) => acc + (w.total_leads_synced || 0), 0)}
            </div>
          </div>
        </div>

        {/* Workflows Cards Grid */}
        <div className="space-y-4">
          <h2 className="text-sm font-bold text-[#263238]">Active Google Form Workflows</h2>

          {loading ? (
            <div className="py-12 flex justify-center items-center">
              <div className="w-6 h-6 border-2 border-[#0F9D58] border-t-transparent rounded-full animate-spin"></div>
            </div>
          ) : workflows.length === 0 ? (
            <div className="p-10 border border-dashed border-gray-200 rounded-2xl text-center space-y-3 bg-white">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-[#0F9D58] flex items-center justify-center mx-auto text-xl">
                <i className="fi flex fi-rr-form"></i>
              </div>
              <h4 className="text-sm font-bold text-[#263238]">No Google Form Workflows Created Yet</h4>
              <p className="text-xs text-[#787E9D] max-w-md mx-auto">
                Create your first workflow to route leads from Google Forms or Google Sheets directly into your target campaigns with auto expiry rules.
              </p>
              <button
                onClick={() => {
                  setModalError(null);
                  if (campaigns.length === 0) {
                    fetchWorkflows();
                    fetchMetaDropdowns();
                  }
                  setShowCreateModal(true);
                }}
                className="mt-2 px-4 py-2 rounded-xl bg-[#0F9D58] hover:bg-[#0b8043] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <i className="fi flex fi-rr-plus"></i>
                <span>Create Workflow Now</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {workflows.map((wf) => (
                <div
                  key={wf.id}
                  className="p-5 rounded-2xl border border-gray-200 bg-white hover:border-[#0F9D58] transition-colors flex flex-col justify-between shadow-2xs group"
                >
                  <div className="space-y-3">
                    {/* Top Row: Title + Toggle */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-[#263238] group-hover:text-[#0F9D58] transition-colors truncate">
                          {wf.workflow_name}
                        </h3>
                        {wf.description && (
                          <p className="text-[11px] text-[#787E9D] line-clamp-1 mt-0.5">{wf.description}</p>
                        )}
                      </div>
                      <button
                        onClick={() => handleToggleActive(wf)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border flex items-center gap-1 transition-colors ${
                          wf.is_active
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-gray-100 text-gray-500 border-gray-200'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            wf.is_active ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'
                          }`}
                        ></span>
                        <span>{wf.is_active ? 'Active' : 'Paused'}</span>
                      </button>
                    </div>

                    {/* Meta Badges */}
                    <div className="space-y-2 pt-2 border-t border-gray-100 text-xs">
                      {/* Campaign Target */}
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#787E9D]">Target Campaign:</span>
                        <span className="font-semibold text-[#263238] bg-gray-100 px-2 py-0.5 rounded-md truncate max-w-[160px]">
                          {wf.campaign?.name || 'Campaign'}
                        </span>
                      </div>

                      {/* Source Tag */}
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#787E9D]">Source Tag:</span>
                        <span className="font-medium text-[#263238] truncate max-w-[160px]">
                          {wf.source_name}
                        </span>
                      </div>

                      {/* Expiry Condition */}
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#787E9D]">Expiry Rule:</span>
                        <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 font-medium text-[10px]">
                          {wf.expiry_mode === 'relative_days'
                            ? `+${wf.expiry_days} Days Expiry`
                            : wf.expiry_mode === 'column_value'
                            ? `Col: ${wf.expiry_column}`
                            : 'No Expiry'}
                        </span>
                      </div>

                      {/* Agent Assignment */}
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#787E9D]">Assignment:</span>
                        <span className="text-[#263238] font-medium text-[10px] capitalize">
                          {wf.assignment_type.replace('_', ' ')}
                        </span>
                      </div>
                    </div>

                    {/* Stats Counter */}
                    <div className="p-2.5 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] flex items-center justify-between text-xs">
                      <span className="text-[#787E9D] text-[11px]">Synced Leads:</span>
                      <span className="text-sm font-bold text-[#0F9D58]">{wf.total_leads_synced}</span>
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                    <button
                      onClick={() => setSelectedWorkflowForScript(wf)}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#0F9D58] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <i className="fi flex fi-rr-code-fork text-[11px]"></i>
                      <span>Get Apps Script</span>
                    </button>
                    <button
                      onClick={() => handleDelete(wf.id, wf.workflow_name)}
                      className="p-1.5 rounded-lg hover:bg-rose-50 text-[#787E9D] hover:text-rose-600 transition-colors"
                      title="Delete Workflow"
                    >
                      <i className="fi flex fi-rr-trash text-xs"></i>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Create Workflow Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-gray-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-lg bg-emerald-50 text-[#0F9D58] flex items-center justify-center text-base">
                  <i className="fi flex fi-rr-form"></i>
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#263238]">Create Google Form Workflow</h3>
                  <p className="text-[11px] text-[#787E9D]">Connect a form to any campaign with custom rules</p>
                </div>
              </div>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-[#787E9D] hover:text-[#263238]"
              >
                <i className="fi flex fi-rr-cross text-xs"></i>
              </button>
            </div>

            {modalError && (
              <div className="p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs border border-rose-200 flex items-center gap-2">
                <i className="fi flex fi-rr-exclamation shrink-0"></i>
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-3.5">
              {/* Workflow Name */}
              <div>
                <label className="block text-xs font-semibold text-[#263238] mb-1">
                  Workflow Name: <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Website Contact Form, Health Insurance Leads"
                  value={wfName}
                  onChange={(e) => setWfName(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#0F9D58] transition-colors"
                />
              </div>

              {/* Target Campaign Dropdown */}
              <div>
                <label className="block text-xs font-semibold text-[#263238] mb-1">
                  Target Campaign: <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={selectedCampaignId}
                  onChange={(e) => setSelectedCampaignId(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] focus:bg-white focus:outline-none focus:border-[#0F9D58] transition-colors"
                >
                  <option value="">
                    {loading && campaigns.length === 0
                      ? 'Loading active campaigns...'
                      : campaigns.length === 0
                      ? 'No active campaigns found'
                      : '-- Select Active Campaign --'}
                  </option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {levelInfo.isLevel1 && c.company_name ? `${c.name} (${c.company_name})` : c.name}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-[#787E9D] mt-1">Incoming leads will be routed into this campaign.</p>
              </div>

              {/* Custom Source Tag */}
              <div>
                <label className="block text-xs font-semibold text-[#263238] mb-1">
                  Source Name / Tag:
                </label>
                <input
                  type="text"
                  placeholder="Defaults to Workflow Name if empty"
                  value={sourceTag}
                  onChange={(e) => setSourceTag(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#0F9D58] transition-colors"
                />
              </div>

              {/* Field Mapping Section */}
              <div className="pt-2 border-t border-gray-100">
                <span className="block text-xs font-bold text-[#263238] mb-2">Form Header Mapping:</span>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-[#263238] mb-1">Name Column:</label>
                    <input
                      type="text"
                      value={nameField}
                      onChange={(e) => setNameField(e.target.value)}
                      placeholder="e.g. Full Name"
                      className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#0F9D58]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#263238] mb-1">Phone Column:</label>
                    <input
                      type="text"
                      value={phoneField}
                      onChange={(e) => setPhoneField(e.target.value)}
                      placeholder="e.g. Phone Number"
                      className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#0F9D58]"
                    />
                  </div>
                </div>
              </div>

              {/* Expiry Date Conditions */}
              <div className="pt-2 border-t border-gray-100">
                <span className="block text-xs font-bold text-[#263238] mb-1.5">Expiry Date Conditions:</span>
                <div className="grid grid-cols-3 gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setExpiryMode('relative_days')}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium border text-center transition-all ${
                      expiryMode === 'relative_days'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 font-semibold'
                        : 'border-[#E2E8F0] bg-[#F8F9FA] text-[#787E9D]'
                    }`}
                  >
                    +X Days Expiry
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpiryMode('column_value')}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium border text-center transition-all ${
                      expiryMode === 'column_value'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 font-semibold'
                        : 'border-[#E2E8F0] bg-[#F8F9FA] text-[#787E9D]'
                    }`}
                  >
                    Form Date Column
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpiryMode('none')}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium border text-center transition-all ${
                      expiryMode === 'none'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 font-semibold'
                        : 'border-[#E2E8F0] bg-[#F8F9FA] text-[#787E9D]'
                    }`}
                  >
                    No Expiry
                  </button>
                </div>

                {expiryMode === 'relative_days' && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#787E9D]">Expires in:</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={expiryDays}
                      onChange={(e) => setExpiryDays(Number(e.target.value))}
                      className="w-20 text-xs p-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238]"
                    />
                    <span className="text-[11px] text-[#787E9D]">days from lead submission</span>
                  </div>
                )}

                {expiryMode === 'column_value' && (
                  <div>
                    <label className="block text-[11px] font-medium text-[#263238] mb-1">
                      Date Column Header in Sheet:
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Policy Expiry Date, Renewal Date"
                      value={expiryColumn}
                      onChange={(e) => setExpiryColumn(e.target.value)}
                      className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238]"
                    />
                  </div>
                )}
              </div>

              {/* Agent Assignment */}
              <div className="pt-2 border-t border-gray-100">
                <span className="block text-xs font-bold text-[#263238] mb-1.5">Agent Assignment:</span>
                <select
                  value={assignmentType}
                  onChange={(e) => setAssignmentType(e.target.value as any)}
                  className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] mb-2"
                >
                  <option value="unassigned">General Pool (Unassigned)</option>
                  <option value="single_agent">Specific Agent</option>
                  <option value="round_robin">Round Robin (Even Distribution)</option>
                </select>

                {assignmentType === 'single_agent' && (
                  <select
                    value={assignedAgentId}
                    onChange={(e) => setAssignedAgentId(e.target.value)}
                    className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238]"
                  >
                    <option value="">-- Choose Agent --</option>
                    {agents.map((a) => (
                      <option key={a.user_id} value={a.user_id}>
                        {a.user_name}
                      </option>
                    ))}
                  </select>
                )}

                {assignmentType === 'round_robin' && (
                  <div className="space-y-1">
                    <span className="text-[11px] text-[#787E9D]">Select Agents for Round Robin:</span>
                    <div className="max-h-28 overflow-y-auto border border-[#E2E8F0] rounded-xl p-2 space-y-1 bg-[#F8F9FA]">
                      {agents.map((a) => {
                        const isChecked = selectedRoundRobinAgents.includes(a.user_id);
                        return (
                          <label key={a.user_id} className="flex items-center gap-2 text-xs text-[#263238] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRoundRobinAgents((prev) => [...prev, a.user_id]);
                                } else {
                                  setSelectedRoundRobinAgents((prev) => prev.filter((id) => id !== a.user_id));
                                }
                              }}
                              className="rounded text-[#0F9D58]"
                            />
                            <span>{a.user_name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Submit Buttons */}
              <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-[#787E9D] hover:text-[#263238] hover:bg-gray-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-xl bg-[#0F9D58] hover:bg-[#0b8043] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-60 transition-all"
                >
                  {creating && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>}
                  <span>{creating ? 'Saving...' : 'Create Workflow'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Get Apps Script Code Modal */}
      {selectedWorkflowForScript && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-xl border border-gray-200">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-lg bg-emerald-50 text-[#0F9D58] flex items-center justify-center text-base">
                  <i className="fi flex fi-rr-code-fork"></i>
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#263238]">Google Apps Script Code</h3>
                  <p className="text-[11px] text-[#787E9D]">
                    Workflow: <strong>{selectedWorkflowForScript.workflow_name}</strong>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedWorkflowForScript(null)}
                className="text-[#787E9D] hover:text-[#263238]"
              >
                <i className="fi flex fi-rr-cross text-xs"></i>
              </button>
            </div>

            {/* Quick 3-Step Guide */}
            <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 text-xs text-emerald-900 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <i className="fi flex fi-rr-info text-xs"></i>
                <span>How to use this code directly in Google Form:</span>
              </p>
              <ol className="list-decimal list-inside text-[11px] space-y-0.5 text-emerald-800">
                <li>Open your Google Form &rarr; Click <strong>More (⋮) &gt; Apps Script</strong> (or Script editor).</li>
                <li>Paste the code below &amp; Click <strong>Save (Ctrl+S)</strong>.</li>
                <li>Select <strong>setupFormTrigger</strong> from the top dropdown &amp; click <strong>Run</strong> (Allow permissions) — Done!</li>
              </ol>
            </div>

            {/* Code Block */}
            <div className="relative">
              <pre className="text-xs font-mono p-4 rounded-xl bg-[#1E293B] text-emerald-300 overflow-x-auto max-h-60 leading-relaxed">
                <code>{generatedScriptCode}</code>
              </pre>
              <button
                onClick={handleCopyCode}
                className="absolute top-2.5 right-2.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors backdrop-blur-xs"
              >
                <i className={`fi flex ${copied ? 'fi-rr-check text-emerald-400' : 'fi-rr-copy'}`}></i>
                <span>{copied ? 'Copied!' : 'Copy Code'}</span>
              </button>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setSelectedWorkflowForScript(null)}
                className="px-4 py-2 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-semibold transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
