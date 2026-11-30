import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useUser } from '@/context/UserContext';
import { getUserDashboardLevel, DashboardLevel } from '@/lib/dashboardUtils';
import { supabase } from '@/lib/supabase';

interface SocialAccount {
  id: string;
  org_id: string;
  user_id: string | null;
  account_scope: 'organization' | 'personal';
  platform: string;
  instagram_business_id: string;
  page_id?: string;
  account_username?: string;
  account_name?: string;
  profile_pic_url?: string;
  is_active: boolean;
  webhook_subscribed: boolean;
  created_at: string;
}

export default function InstagramDMWorkflowPage() {
  const router = useRouter();
  const { user, mounted, loading: authLoading } = useUser();

  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);

  // Modal State
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [scope, setScope] = useState<'organization' | 'personal'>('organization');
  const [tokenInput, setTokenInput] = useState('');
  const [igIdInput, setIgIdInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [loggingInWithFb, setLoggingInWithFb] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Trigger Facebook Login OAuth flow
  const handleLoginWithFacebook = async () => {
    try {
      setLoggingInWithFb(true);
      setModalError(null);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) throw new Error('Not authenticated');

      const res = await fetch(`/api/meta/oauth-url?return_to=/workflow/instagram-dm&scope=${scope}`, {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initiate Facebook Login');
      }

      if (data.oauthUrl) {
        window.location.href = data.oauthUrl;
      } else {
        throw new Error('OAuth URL not returned by server.');
      }
    } catch (err: any) {
      setModalError(err.message || 'Facebook Login failed');
    } finally {
      setLoggingInWithFb(false);
    }
  };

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

  // Fetch connected accounts
  const fetchAccounts = useCallback(async () => {
    try {
      setLoading(true);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch('/api/dm/accounts', {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      if (!res.ok) {
        throw new Error('Failed to load accounts');
      }

      const data = await res.json();
      setAccounts(data.accounts || []);
    } catch (err: any) {
      console.error('Error fetching accounts:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mounted && !authLoading) {
      if (!user) {
        router.replace('/portal/login');
        return;
      }
      fetchAccounts();

      if (router.query.connected === '1') {
        setBannerMessage({ type: 'success', text: 'Instagram account connected via Meta Login successfully!' });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('dm_accounts_updated'));
        }
      } else if (router.query.error) {
        setBannerMessage({ type: 'error', text: String(router.query.error) });
      }
    }
  }, [mounted, authLoading, user, router, fetchAccounts]);

  // Handle Connect
  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) {
      setModalError('Please enter a valid Instagram / Page Access Token.');
      return;
    }

    try {
      setConnecting(true);
      setModalError(null);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) throw new Error('Not authenticated');

      const res = await fetch('/api/dm/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          account_scope: scope,
          access_token: tokenInput.trim(),
          instagram_business_id: igIdInput.trim() || undefined,
          account_username: usernameInput.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to connect Instagram account');
      }

      setBannerMessage({ type: 'success', text: data.message || 'Instagram account connected successfully!' });
      setShowConnectModal(false);
      setTokenInput('');
      setIgIdInput('');
      setUsernameInput('');
      await fetchAccounts();

      // Trigger custom storage event so sidebar re-checks immediately
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('dm_accounts_updated'));
      }
    } catch (err: any) {
      setModalError(err.message || 'Failed to connect');
    } finally {
      setConnecting(false);
    }
  };

  // Handle Disconnect
  const handleDisconnect = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to disconnect ${name}?`)) return;

    try {
      setDisconnectingId(id);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch('/api/dm/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ credential_id: id }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to disconnect');
      }

      setBannerMessage({ type: 'success', text: `Account ${name} disconnected successfully.` });
      await fetchAccounts();

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('dm_accounts_updated'));
      }
    } catch (err: any) {
      setBannerMessage({ type: 'error', text: err.message || 'Error disconnecting' });
    } finally {
      setDisconnectingId(null);
    }
  };

  if (!mounted || authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="w-10 h-10 border-4 border-[#E1306C] border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-gray-500 font-medium text-sm">Loading Instagram DM Integration...</p>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>Instagram DM Integration | TFC Connect</title>
      </Head>

      <div className="container mx-auto px-4 sm:px-6 py-6 md:py-8 space-y-6 max-w-[1400px]">
        {/* Header Breadcrumb */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-gray-200">
          <div>
            <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
              <Link href="/workflow" className="hover:text-[#4b33e8] transition-colors">
                Workflow
              </Link>
              <span>/</span>
              <span className="text-gray-800 font-medium">Instagram DM Integration</span>
            </div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-lg bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white flex items-center justify-center text-base">
                <i className="fi flex fi-brands-instagram"></i>
              </span>
              Instagram Direct Messages (DM)
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Connect official organization or personal Instagram accounts to receive &amp; send DMs directly from CRM.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {accounts.length > 0 && (
              <button
                onClick={() => router.push('/instagram-dm')}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#E1306C] to-[#C13584] hover:opacity-95 text-white text-xs font-semibold transition-all flex items-center gap-2 shadow-sm"
              >
                <i className="fi flex fi-rr-comment-alt"></i>
                <span>Open Chat Inbox</span>
              </button>
            )}
            <button
              onClick={() => {
                setModalError(null);
                setShowConnectModal(true);
              }}
              className="px-4 py-2 rounded-lg bg-gray-900 hover:bg-black text-white text-xs font-semibold transition-colors flex items-center gap-1.5"
            >
              <i className="fi flex fi-rr-plus"></i>
              <span>Connect Instagram</span>
            </button>
          </div>
        </div>

        {/* Banner Alert */}
        {bannerMessage && (
          <div
            className={`p-3.5 rounded-lg text-xs font-medium flex items-center justify-between ${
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
            <button onClick={() => setBannerMessage(null)} className="text-gray-400 hover:text-gray-700">
              <i className="fi flex fi-rr-cross-small"></i>
            </button>
          </div>
        )}

        {/* Feature Highlights Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-gray-200 bg-white">
            <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center text-sm mb-2.5">
              <i className="fi flex fi-rr-building"></i>
            </div>
            <h3 className="text-xs font-bold text-gray-900">Organization Level (Global)</h3>
            <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
              Connect your brand&apos;s main Instagram handle. All CRM agents can see, reply, and convert incoming leads.
            </p>
          </div>

          <div className="p-4 rounded-xl border border-gray-200 bg-white">
            <div className="w-8 h-8 rounded-lg bg-pink-50 text-pink-600 flex items-center justify-center text-sm mb-2.5">
              <i className="fi flex fi-rr-user"></i>
            </div>
            <h3 className="text-xs font-bold text-gray-900">Personal Agent Level</h3>
            <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
              Agents can connect their personal business handles. Only that agent has direct access to their private chats.
            </p>
          </div>

          <div className="p-4 rounded-xl border border-gray-200 bg-white">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center text-sm mb-2.5">
              <i className="fi flex fi-rr-user-add"></i>
            </div>
            <h3 className="text-xs font-bold text-gray-900">1-Click &quot;Add as Customer&quot;</h3>
            <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
              Turn any active DM conversation into a verified CRM customer/lead with one click without leaving chat.
            </p>
          </div>
        </div>

        {/* Connected Accounts Section */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-gray-900">Connected Instagram Accounts</h2>
              <p className="text-xs text-gray-500">
                {accounts.length} active {accounts.length === 1 ? 'account' : 'accounts'} connected
              </p>
            </div>
            {accounts.length > 0 && (
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                Webhook Ready
              </span>
            )}
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center">
              <div className="w-6 h-6 border-2 border-[#E1306C] border-t-transparent rounded-full animate-spin"></div>
            </div>
          ) : accounts.length === 0 ? (
            <div className="p-8 border border-dashed border-gray-200 rounded-xl text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-gray-100 text-gray-400 flex items-center justify-center mx-auto text-xl">
                <i className="fi flex fi-brands-instagram"></i>
              </div>
              <h4 className="text-xs font-bold text-gray-700">No Instagram Accounts Connected Yet</h4>
              <p className="text-xs text-gray-500 max-w-sm mx-auto">
                Connect your official brand page or personal account to enable direct message sync in the CRM sidebar.
              </p>
              <button
                onClick={() => {
                  setModalError(null);
                  setShowConnectModal(true);
                }}
                className="mt-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#E1306C] to-[#C13584] hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <i className="fi flex fi-rr-plus"></i>
                <span>Connect Account Now</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="p-4 rounded-xl border border-gray-200 hover:border-gray-300 transition-colors flex items-center justify-between gap-3 bg-gray-50/50"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white flex items-center justify-center font-bold text-sm shrink-0 overflow-hidden">
                      {acc.profile_pic_url ? (
                        <img src={acc.profile_pic_url} alt={acc.account_username} className="w-full h-full object-cover" />
                      ) : (
                        (acc.account_username || 'IG').slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-gray-900 truncate">
                          {acc.account_username || acc.account_name}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider ${
                            acc.account_scope === 'organization'
                              ? 'bg-purple-100 text-purple-700'
                              : 'bg-blue-100 text-blue-700'
                          }`}
                        >
                          {acc.account_scope === 'organization' ? 'Org-Wide' : 'Personal'}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 truncate mt-0.5">
                        ID: {acc.instagram_business_id} &bull; Connected {new Date(acc.created_at).toLocaleDateString()}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => router.push('/instagram-dm')}
                      className="px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-gray-50 text-[#263238] text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors"
                    >
                      <i className="fi flex fi-rr-comment-alt text-[10px]"></i>
                      <span>Chat</span>
                    </button>
                    <button
                      onClick={() => handleDisconnect(acc.id, acc.account_username || 'Account')}
                      disabled={disconnectingId === acc.id}
                      className="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-600 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs disabled:opacity-50"
                      title="Disconnect Account"
                    >
                      {disconnectingId === acc.id ? (
                        <div className="w-3 h-3 border-2 border-rose-600 border-t-transparent rounded-full animate-spin"></div>
                      ) : (
                        <i className="fi flex fi-rr-cross-circle text-[11px]"></i>
                      )}
                      <span>Disconnect</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Webhook Endpoint Info Box */}
        <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 text-xs text-gray-600 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="font-semibold text-gray-900">Meta Webhook Callback URL:</span>{' '}
            <code className="px-2 py-0.5 rounded bg-white border border-gray-200 text-gray-800 font-mono text-[11px]">
              https://www.rynxly.in/api/dm/webhook
            </code>
          </div>
          <span className="text-gray-400 text-[11px]">Verify Token: c01a2852-1532-42b0-a1b2-8503249349c4</span>
        </div>
      </div>

      {/* Connect Modal */}
      {showConnectModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-gray-200">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-pink-50 text-[#E1306C] flex items-center justify-center text-base border border-pink-100">
                  <i className="fi flex fi-brands-instagram"></i>
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#263238]">Connect Instagram Account</h3>
                  <p className="text-[11px] text-[#787E9D]">Choose your preferred connection method</p>
                </div>
              </div>
              <button
                onClick={() => setShowConnectModal(false)}
                className="w-7 h-7 rounded-lg hover:bg-gray-100 text-[#787E9D] hover:text-[#263238] flex items-center justify-center transition-colors"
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

            {/* Method 1: Login with Facebook Button */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleLoginWithFacebook}
                disabled={loggingInWithFb}
                className="w-full py-2.5 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold flex items-center justify-center gap-2.5 transition-all shadow-2xs disabled:opacity-60"
              >
                {loggingInWithFb ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                ) : (
                  <i className="fi flex fi-brands-facebook text-base"></i>
                )}
                <span>{loggingInWithFb ? 'Redirecting to Meta...' : 'Continue with Facebook'}</span>
              </button>
              <p className="text-[10px] text-center text-[#787E9D]">
                Auto-connects Instagram Business account via official Meta Login.
              </p>
            </div>

            {/* Divider */}
            <div className="relative flex py-1 items-center">
              <div className="flex-grow border-t border-gray-200"></div>
              <span className="flex-shrink mx-3 text-[10px] font-semibold text-[#787E9D] tracking-wider uppercase">
                Or Connect Manually via Token
              </span>
              <div className="flex-grow border-t border-gray-200"></div>
            </div>

            <form onSubmit={handleConnect} className="space-y-3.5">
              {/* Scope Selector */}
              <div>
                <label className="block text-xs font-semibold text-[#263238] mb-1.5">
                  Connection Scope:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setScope('organization')}
                    className={`py-2 px-3 rounded-xl text-xs font-medium border text-center transition-all flex items-center justify-center gap-1.5 ${
                      scope === 'organization'
                        ? 'bg-purple-50 border-purple-500 text-purple-700 font-semibold'
                        : 'border-[#E2E8F0] bg-[#F8F9FA] text-[#787E9D] hover:bg-gray-100 hover:text-[#263238]'
                    }`}
                  >
                    <i className="fi flex fi-rr-building text-xs"></i>
                    <span>Organization (Global)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('personal')}
                    className={`py-2 px-3 rounded-xl text-xs font-medium border text-center transition-all flex items-center justify-center gap-1.5 ${
                      scope === 'personal'
                        ? 'bg-pink-50 border-pink-500 text-pink-700 font-semibold'
                        : 'border-[#E2E8F0] bg-[#F8F9FA] text-[#787E9D] hover:bg-gray-100 hover:text-[#263238]'
                    }`}
                  >
                    <i className="fi flex fi-rr-user text-xs"></i>
                    <span>Personal Account</span>
                  </button>
                </div>
                <p className="text-[10px] text-[#787E9D] mt-1">
                  {scope === 'organization'
                    ? 'Shared with all team members in this organization.'
                    : 'Private account accessible only by you.'}
                </p>
              </div>

              {/* Token Input */}
              <div>
                <label className="flex items-center justify-between text-xs font-semibold text-[#263238] mb-1">
                  <span className="flex items-center gap-1">
                    <i className="fi flex fi-rr-key text-[11px] text-[#787E9D]"></i>
                    <span>Page Access Token / System User Token:</span>
                    <span className="text-rose-500">*</span>
                  </span>
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Paste Meta Page Access Token (EAA...)"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  className="w-full text-xs font-mono p-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#E1306C] focus:ring-1 focus:ring-[#E1306C]/20 resize-none transition-colors"
                />
              </div>

              {/* Optional IG ID & Username */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="flex items-center gap-1 text-[11px] font-medium text-[#263238] mb-1">
                    <i className="fi flex fi-rr-id-badge text-[10px] text-[#787E9D]"></i>
                    <span>Instagram ID:</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Auto-detected if blank"
                    value={igIdInput}
                    onChange={(e) => setIgIdInput(e.target.value)}
                    className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#E1306C] focus:ring-1 focus:ring-[#E1306C]/20 transition-colors"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1 text-[11px] font-medium text-[#263238] mb-1">
                    <i className="fi flex fi-rr-at text-[10px] text-[#787E9D]"></i>
                    <span>Handle:</span>
                  </label>
                  <input
                    type="text"
                    placeholder="@username"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#E1306C] focus:ring-1 focus:ring-[#E1306C]/20 transition-colors"
                  />
                </div>
              </div>

              {/* Submit Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowConnectModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-[#787E9D] hover:text-[#263238] hover:bg-gray-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={connecting}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#E1306C] to-[#C13584] hover:opacity-95 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-60 transition-all"
                >
                  {connecting && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>}
                  <span>{connecting ? 'Validating...' : 'Connect Account'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
