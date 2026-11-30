import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useUser } from '@/context/UserContext';
import { supabase } from '@/lib/supabase';

interface Conversation {
  id: string;
  org_id: string;
  credential_id: string;
  account_scope: 'organization' | 'personal';
  participant_id: string;
  participant_username?: string;
  participant_name?: string;
  participant_avatar?: string;
  last_message_text?: string;
  last_message_at: string;
  unread_count: number;
  is_customer_converted: boolean;
  customer_id?: string;
}

interface Message {
  id: string;
  conversation_id: string;
  mid?: string;
  sender_type: 'customer' | 'agent';
  sender_id: string;
  sender_name?: string;
  message_text: string;
  media_urls?: string[];
  status: string;
  created_at: string;
}

export default function InstagramDMInboxPage() {
  const router = useRouter();
  const { user, mounted, loading: authLoading } = useUser();

  const [loading, setLoading] = useState(true);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [messageInput, setMessageInput] = useState('');
  const [sending, setSending] = useState(false);

  // Convert to Customer Modal/Form state
  const [showConvertModal, setShowConvertModal] = useState(false);
  const [convertName, setConvertName] = useState('');
  const [convertPhone, setConvertPhone] = useState('');
  const [convertNotes, setConvertNotes] = useState('');
  const [converting, setConverting] = useState(false);
  const [convertSuccess, setConvertSuccess] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Selected conversation object
  const activeConversation = useMemo(() => {
    return conversations.find((c) => c.id === selectedConvId) || null;
  }, [conversations, selectedConvId]);

  // Fetch conversations
  const fetchConversations = useCallback(async () => {
    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch('/api/dm/conversations', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        const data = await res.json();
        setConversations(data.conversations || []);
        if (!selectedConvId && data.conversations?.length > 0) {
          setSelectedConvId(data.conversations[0].id);
        }
      }
    } catch (err) {
      console.error('Error fetching conversations:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedConvId]);

  // Fetch messages for selected conversation
  const fetchMessages = useCallback(async (convId: string) => {
    try {
      setLoadingMessages(true);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch(`/api/dm/messages?conversation_id=${encodeURIComponent(convId)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        const data = await res.json();
        setMessages(data.messages || []);
      }
    } catch (err) {
      console.error('Error fetching messages:', err);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
    if (mounted && !authLoading) {
      if (!user) {
        router.replace('/portal/login');
        return;
      }
      fetchConversations();
    }
  }, [mounted, authLoading, user, router, fetchConversations]);

  // Whenever selected conversation changes, fetch its messages
  useEffect(() => {
    if (selectedConvId) {
      fetchMessages(selectedConvId);
      // Auto-populate convert form fields
      const conv = conversations.find((c) => c.id === selectedConvId);
      if (conv) {
        setConvertName(conv.participant_name || conv.participant_username || '');
        setConvertSuccess(null);
      }
    }
  }, [selectedConvId, fetchMessages, conversations]);

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Poll for new messages every 6 seconds as a fallback
  useEffect(() => {
    const interval = setInterval(() => {
      if (selectedConvId) {
        fetchMessages(selectedConvId);
      }
      fetchConversations();
    }, 6000);
    return () => clearInterval(interval);
  }, [selectedConvId, fetchMessages, fetchConversations]);

  // Auto-detect phone numbers in chat messages
  useEffect(() => {
    if (messages.length > 0 && !convertPhone) {
      for (const m of messages) {
        const match = m.message_text.match(/\b(?:\+?91|0)?[6-9]\d{9}\b/);
        if (match) {
          setConvertPhone(match[0]);
          break;
        }
      }
    }
  }, [messages, convertPhone]);

  // Send message
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!messageInput.trim() || !selectedConvId || sending) return;

    const textToSend = messageInput.trim();
    setMessageInput('');
    setSending(true);

    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch('/api/dm/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          conversation_id: selectedConvId,
          message_text: textToSend,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setMessages((prev) => [...prev, data.message]);
        fetchConversations();
      }
    } catch (err) {
      console.error('Failed to send message:', err);
    } finally {
      setSending(false);
    }
  };

  // Convert to Customer
  const handleConvertCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConvId || converting) return;

    try {
      setConverting(true);
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;

      const res = await fetch('/api/dm/convert-customer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          conversation_id: selectedConvId,
          customer_name: convertName.trim(),
          phone_no: convertPhone.trim(),
          notes: convertNotes.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to convert customer');
      }

      setConvertSuccess(data.message || 'Customer created successfully!');
      setShowConvertModal(false);
      // Update local conversation state
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedConvId
            ? { ...c, is_customer_converted: true, customer_id: data.customer?.id }
            : c
        )
      );
    } catch (err: any) {
      alert(err.message || 'Error creating customer');
    } finally {
      setConverting(false);
    }
  };

  // Filtered conversations
  const filteredConversations = useMemo(() => {
    if (!searchQuery.trim()) return conversations;
    const q = searchQuery.toLowerCase();
    return conversations.filter(
      (c) =>
        c.participant_name?.toLowerCase().includes(q) ||
        c.participant_username?.toLowerCase().includes(q) ||
        c.last_message_text?.toLowerCase().includes(q)
    );
  }, [conversations, searchQuery]);

  if (!mounted || authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="w-10 h-10 border-4 border-[#E1306C] border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-gray-500 font-medium text-sm">Loading Instagram Inbox...</p>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>Instagram DM Inbox | TFC Connect</title>
      </Head>

      <div className="h-[calc(100vh-80px)] flex flex-col bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xs m-3 md:m-6">
        {/* Top Bar */}
        <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between bg-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white flex items-center justify-center text-sm shadow-2xs">
              <i className="fi flex fi-brands-instagram"></i>
            </div>
            <div>
              <h1 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <span>Instagram Direct Messages</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Live Sync
                </span>
              </h1>
              <p className="text-[11px] text-gray-500">
                Reply to Instagram leads and convert chats into customers with 1-click.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/workflow/instagram-dm"
              className="px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <i className="fi flex fi-rr-settings text-[11px]"></i>
              <span>Manage Accounts</span>
            </Link>
          </div>
        </div>

        {/* Main 2-Pane Chat Layout */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left Pane: Conversations List */}
          <div className="w-80 md:w-96 border-r border-gray-200 flex flex-col bg-gray-50/40 shrink-0">
            {/* Search Box */}
            <div className="p-3 border-b border-gray-200 bg-white">
              <div className="relative">
                <i className="fi flex fi-rr-search absolute left-3 top-2.5 text-gray-400 text-xs"></i>
                <input
                  type="text"
                  placeholder="Search chats..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full text-xs pl-8 pr-3 py-1.5 rounded-lg border border-gray-200 bg-gray-50 focus:bg-white focus:outline-none focus:border-[#E1306C] transition-colors"
                />
              </div>
            </div>

            {/* Chats List */}
            <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
              {loading ? (
                <div className="p-8 text-center">
                  <div className="w-5 h-5 border-2 border-[#E1306C] border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                  <p className="text-xs text-gray-400">Loading chats...</p>
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <i className="fi flex fi-rr-comment-alt text-2xl text-gray-300 justify-center"></i>
                  <p className="text-xs font-semibold text-gray-600">No Conversations Yet</p>
                  <p className="text-[11px] text-gray-400">
                    When someone sends a DM to your connected Instagram, it will appear here instantly!
                  </p>
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const isSelected = conv.id === selectedConvId;
                  return (
                    <div
                      key={conv.id}
                      onClick={() => setSelectedConvId(conv.id)}
                      className={`p-3.5 flex items-start gap-3 cursor-pointer transition-colors ${
                        isSelected ? 'bg-purple-50/70 border-l-3 border-[#E1306C]' : 'hover:bg-gray-100/70'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden shadow-2xs">
                        {conv.participant_avatar ? (
                          <img src={conv.participant_avatar} alt="" className="w-full h-full object-cover" />
                        ) : (
                          (conv.participant_username || conv.participant_name || 'IG').slice(0, 2).toUpperCase()
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <h4 className="text-xs font-bold text-gray-900 truncate">
                            {conv.participant_name || conv.participant_username || 'Instagram User'}
                          </h4>
                          <span className="text-[10px] text-gray-400 shrink-0">
                            {conv.last_message_at
                              ? new Date(conv.last_message_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                              : ''}
                          </span>
                        </div>

                        <p className="text-[11px] text-gray-500 truncate mb-1">
                          {conv.last_message_text || 'No message yet'}
                        </p>

                        <div className="flex items-center gap-1.5">
                          {conv.participant_username && (
                            <span className="text-[10px] text-gray-400 truncate">@{conv.participant_username}</span>
                          )}
                          {conv.is_customer_converted && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-emerald-100 text-emerald-700">
                              Customer
                            </span>
                          )}
                        </div>
                      </div>

                      {conv.unread_count > 0 && (
                        <span className="w-4 h-4 rounded-full bg-[#E1306C] text-white text-[9px] font-bold flex items-center justify-center shrink-0">
                          {conv.unread_count}
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Active Chat Room */}
          {activeConversation ? (
            <div className="flex-1 flex flex-col bg-white">
              {/* Chat Header */}
              <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between bg-white shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white flex items-center justify-center font-bold text-xs overflow-hidden">
                    {activeConversation.participant_avatar ? (
                      <img src={activeConversation.participant_avatar} alt="" className="w-full h-full object-cover" />
                    ) : (
                      (activeConversation.participant_username || activeConversation.participant_name || 'IG').slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-gray-900 flex items-center gap-2">
                      <span>{activeConversation.participant_name || activeConversation.participant_username}</span>
                      {activeConversation.is_customer_converted && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-700">
                          Verified Customer
                        </span>
                      )}
                    </h3>
                    <p className="text-[11px] text-gray-400">
                      @{activeConversation.participant_username || 'instagram_user'} &bull; Instagram Direct
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {!activeConversation.is_customer_converted ? (
                    <button
                      onClick={() => setShowConvertModal(true)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-2xs"
                    >
                      <i className="fi flex fi-rr-user-add text-[11px]"></i>
                      <span>Add as Customer</span>
                    </button>
                  ) : (
                    <Link
                      href="/customer"
                      className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <i className="fi flex fi-rr-check text-[11px]"></i>
                      <span>View in CRM</span>
                    </Link>
                  )}
                </div>
              </div>

              {/* Chat Messages Body */}
              <div className="flex-1 p-5 overflow-y-auto space-y-3.5 bg-[#FAF9F6]">
                {loadingMessages ? (
                  <div className="h-full flex items-center justify-center">
                    <div className="w-5 h-5 border-2 border-[#E1306C] border-t-transparent rounded-full animate-spin"></div>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center text-gray-400 space-y-2">
                    <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center text-lg text-gray-500">
                      <i className="fi flex fi-rr-comment-alt"></i>
                    </div>
                    <p className="text-xs font-medium">No messages exchanged yet.</p>
                    <p className="text-[11px]">Type below to send the first direct message.</p>
                  </div>
                ) : (
                  messages.map((m) => {
                    const isAgent = m.sender_type === 'agent';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isAgent ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[70%] rounded-2xl px-4 py-2.5 text-xs shadow-2xs leading-relaxed ${
                            isAgent
                              ? 'bg-gradient-to-r from-[#E1306C] to-[#C13584] text-white rounded-br-xs'
                              : 'bg-white text-gray-900 border border-gray-200 rounded-bl-xs'
                          }`}
                        >
                          <p className="whitespace-pre-wrap">{m.message_text}</p>
                        </div>
                        <div className="flex items-center gap-1.5 mt-1 px-1">
                          <span className="text-[9px] text-gray-400">
                            {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {isAgent && (
                            <i className="fi flex fi-rr-check-double text-[9px] text-emerald-500"></i>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Message Input Box */}
              <div className="p-3.5 border-t border-gray-200 bg-white">
                <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Type a reply to Instagram DM..."
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    className="flex-1 text-xs px-3.5 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#E1306C] transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={!messageInput.trim() || sending}
                    className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#E1306C] to-[#C13584] hover:opacity-95 text-white text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
                  >
                    {sending ? (
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    ) : (
                      <>
                        <span>Send</span>
                        <i className="fi flex fi-rr-paper-plane text-[10px]"></i>
                      </>
                    )}
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-gray-50/50">
              <div className="w-14 h-14 rounded-2xl bg-pink-50 text-[#E1306C] flex items-center justify-center text-2xl mb-3 shadow-2xs">
                <i className="fi flex fi-brands-instagram"></i>
              </div>
              <h3 className="text-sm font-bold text-gray-800">Select a Conversation</h3>
              <p className="text-xs text-gray-500 max-w-sm mt-1">
                Choose a chat from the left panel to read and reply to direct messages.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 1-Click "Add as Customer" Modal */}
      {showConvertModal && activeConversation && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-gray-200">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center text-sm font-bold">
                  <i className="fi flex fi-rr-user-add"></i>
                </span>
                <h3 className="text-sm font-bold text-gray-900">Add Instagram User as Customer</h3>
              </div>
              <button
                onClick={() => setShowConvertModal(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <i className="fi flex fi-rr-cross-small text-lg"></i>
              </button>
            </div>

            <form onSubmit={handleConvertCustomer} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#263238] mb-1">
                  Customer Name: <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={convertName}
                  onChange={(e) => setConvertName(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-emerald-500 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#263238] mb-1">
                  Phone Number (10 digits):
                </label>
                <input
                  type="tel"
                  placeholder="e.g. 9876543210 (Auto-detected from chat if present)"
                  value={convertPhone}
                  onChange={(e) => setConvertPhone(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-emerald-500 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#263238] mb-1">
                  Initial Notes / Requirements:
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Interested in premium plan..."
                  value={convertNotes}
                  onChange={(e) => setConvertNotes(e.target.value)}
                  className="w-full text-xs p-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-[#263238] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-emerald-500 resize-none transition-colors"
                />
              </div>

              <div className="p-2.5 rounded-xl bg-emerald-50/60 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-2">
                <i className="fi flex fi-rr-info text-xs shrink-0"></i>
                <span>This lead will be tagged with Source: <strong>Instagram DM</strong> and assigned to you.</span>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowConvertModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-[#787E9D] hover:text-[#263238] hover:bg-gray-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={converting}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-60 transition-all"
                >
                  {converting && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>}
                  <span>{converting ? 'Creating...' : 'Save as Customer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
