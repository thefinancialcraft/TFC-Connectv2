import React, { createContext, useContext, useState, useEffect, useRef, ReactNode, useCallback } from 'react';
import { useRouter } from 'next/router';
import { supabase } from '@/lib/supabase';
import { decryptPhone, formatMaskedPhone } from '@/lib/phoneUtils';
import { useUser } from './UserContext';

interface CallSession {
  id: string;
  user_id: string;
  campaign_id: string;
  customer_id: string;
  status: 'assigned' | 'active' | 'disposition_pending' | 'closed';
  manual_status?: string;
  manual_customer_id?: string;
  manual_campaign_id?: string;
  is_manual?: boolean;
  staged_next_lead_id?: string | null;
  updated_at: string;
  created_at?: string;
  call_start_at?: string | null;
}

export interface ActiveCallFloatingMeta {
  sessionId: string;
  campaignId: string;
  customerId: string;
  status: 'active' | 'disposition_pending';
  isManual: boolean;
  callStartAt: string | null;
  targetPath: string;
  customerName: string;
  maskedPhone: string;
  decryptedPhone: string | null;
  campaignName: string;
}

interface SessionContextType {
  currentSession: CallSession | null;
  activeCallMeta: ActiveCallFloatingMeta | null;
  allSessions: CallSession[];
  isLoading: boolean;
  isLocked: boolean;
  startManualLock: (session: CallSession) => void;
  clearManualLock: () => void;
  clearActiveCallForCustomer: (customerId: string) => void;
  refreshSessions: () => Promise<void>;
}

const STORAGE_ACK_ACTIVE_KEY = 'tfc_desktop_ack_active_call_key_v1';
const STORAGE_ACK_CUSTOMER_KEY = 'tfc_desktop_ack_call_customer_key_v1';

export function isDesktopCallOverlayAllowed(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { flutter_inappwebview?: unknown };
  const isFlutterApp = Boolean(win.flutter_inappwebview);
  return window.innerWidth >= 1024 && !isFlutterApp;
}

function readAckState(): { activeKey: string | null; customerKey: string | null } {
  if (typeof window === 'undefined') return { activeKey: null, customerKey: null };
  try {
    return {
      activeKey: sessionStorage.getItem(STORAGE_ACK_ACTIVE_KEY),
      customerKey: sessionStorage.getItem(STORAGE_ACK_CUSTOMER_KEY),
    };
  } catch {
    return { activeKey: null, customerKey: null };
  }
}

function writeAckState(activeKey: string | null, customerKey: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (activeKey) {
      sessionStorage.setItem(STORAGE_ACK_ACTIVE_KEY, activeKey);
    } else {
      sessionStorage.removeItem(STORAGE_ACK_ACTIVE_KEY);
    }
    if (customerKey) {
      sessionStorage.setItem(STORAGE_ACK_CUSTOMER_KEY, customerKey);
    } else {
      sessionStorage.removeItem(STORAGE_ACK_CUSTOMER_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function clearAckState() {
  writeAckState(null, null);
}

const SessionContext = createContext<SessionContextType | undefined>(undefined);

export const SessionProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user, mounted } = useUser();
  const router = useRouter();

  const [currentSession, setCurrentSession] = useState<CallSession | null>(null);
  const [activeCallMeta, setActiveCallMeta] = useState<ActiveCallFloatingMeta | null>(null);
  const [allSessions, setAllSessions] = useState<CallSession[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLocked, setIsLocked] = useState(false);

  const lastRedirectPath = useRef<string | null>(null);
  const lastRedirectTime = useRef<number>(0);
  const customerMetaCacheRef = useRef<
    Map<
      string,
      {
        customerName: string;
        maskedPhone: string;
        decryptedPhone: string | null;
        campaignName: string;
      }
    >
  >(new Map());
  const fetchingMetaIdsRef = useRef<Set<string>>(new Set());

  const hydrateActiveCallMeta = useCallback((master: CallSession | undefined) => {
    if (!master) {
      setActiveCallMeta(null);
      clearAckState();
      return;
    }

    const rawStatus = master.manual_status || master.status;
    if (rawStatus !== 'active' && rawStatus !== 'disposition_pending') {
      setActiveCallMeta(null);
      clearAckState();
      return;
    }

    const isManual = master.is_manual === true;
    const campId = isManual ? (master.manual_campaign_id || master.campaign_id) : master.campaign_id;
    const custId = isManual ? (master.manual_customer_id || master.customer_id) : master.customer_id;

    if (!campId || !custId) {
      setActiveCallMeta(null);
      return;
    }

    const cacheKey = `${campId}:${custId}`;
    const cached = customerMetaCacheRef.current.get(cacheKey);

    const nextBaseMeta: ActiveCallFloatingMeta = {
      sessionId: master.id,
      campaignId: String(campId),
      customerId: String(custId),
      status: rawStatus,
      isManual,
      callStartAt: master.call_start_at || null,
      targetPath: `/portal/campaign/${campId}/${custId}`,
      customerName: cached?.customerName || 'Active Customer',
      maskedPhone: cached?.maskedPhone || '',
      decryptedPhone: cached?.decryptedPhone || null,
      campaignName: cached?.campaignName || '',
    };

    setActiveCallMeta(nextBaseMeta);

    if (!cached && !fetchingMetaIdsRef.current.has(cacheKey)) {
      fetchingMetaIdsRef.current.add(cacheKey);
      Promise.all([
        supabase
          .from('customers')
          .select('customer_name, phone_no')
          .eq('id', custId)
          .maybeSingle(),
        supabase
          .from('campaigns')
          .select('name')
          .eq('id', campId)
          .maybeSingle(),
      ])
        .then(([custRes, campRes]) => {
          const rawPhone = custRes.data?.phone_no || '';
          const resolved = {
            customerName: custRes.data?.customer_name || 'Customer',
            maskedPhone: rawPhone ? formatMaskedPhone(rawPhone) : '',
            decryptedPhone: rawPhone ? decryptPhone(rawPhone) : null,
            campaignName: campRes.data?.name || '',
          };
          customerMetaCacheRef.current.set(cacheKey, resolved);
          setActiveCallMeta((prev) => {
            if (!prev || prev.customerId !== String(custId) || prev.campaignId !== String(campId)) {
              return prev;
            }
            return {
              ...prev,
              ...resolved,
            };
          });
        })
        .catch(() => {
          // keep fallback label
        })
        .finally(() => {
          fetchingMetaIdsRef.current.delete(cacheKey);
        });
    }
  }, []);

  // --- REDIRECTION LOGIC ---
  const handleRedirection = useCallback((sessions: CallSession[]) => {
    if (!router.isReady || router.pathname.includes('/login')) return;

    // 1. Find the Absolute Master (Active or Disposition Pending in ANY campaign)
    const masterSession = [...sessions].sort((a, b) =>
      new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    ).find(s =>
      s.manual_status === 'active' || s.manual_status === 'disposition_pending' ||
      s.status === 'active' || s.status === 'disposition_pending'
    );

    // Sync floating mini-window metadata from masterSession (desktop PiP overlay)
    hydrateActiveCallMeta(masterSession);

    // If desktop user is already viewing the active/pending master call page
    // (including ?isManual=true or snapshot-locked views), mark it acknowledged immediately
    // so migrating away later shows the floating mini-window instead of pulling them back.
    if (masterSession && isDesktopCallOverlayAllowed()) {
      const mStatus = masterSession.manual_status || masterSession.status;
      const mCamp = masterSession.is_manual
        ? (masterSession.manual_campaign_id || masterSession.campaign_id)
        : masterSession.campaign_id;
      const mCust = masterSession.is_manual
        ? (masterSession.manual_customer_id || masterSession.customer_id)
        : masterSession.customer_id;

      if (mCamp && mCust && (mStatus === 'active' || mStatus === 'disposition_pending')) {
        const curPath = router.asPath.split('?')[0].replace(/\/$/, "");
        const normTarget = `/portal/campaign/${mCamp}/${mCust}`.replace(/\/$/, "");
        const normMask = `/campaign/${mCamp}/${mCust}`.replace(/\/$/, "");

        if (curPath === normTarget || curPath === normMask) {
          const ack = readAckState();
          const activeCallKey = `${masterSession.id}:${mCust}:${masterSession.call_start_at || ''}`;
          const customerCallKey = `${masterSession.id}:${mCust}`;
          writeAckState(
            mStatus === 'active' ? activeCallKey : ack.activeKey,
            customerCallKey
          );
        }
      }
    }

    // 2. If no Master, look for the latest Assigned Lead matching CURRENT context
    let targetSession = masterSession;
    if (!targetSession) {
        const currentCampaignId = router.query.id;
        const currentCustomerId = router.query.customerId;

        const contextualAssigned = [...sessions].sort((a, b) =>
            new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
        ).find(s =>
            s.status === 'assigned' &&
            String(s.campaign_id) === String(currentCampaignId)
        );

        if (contextualAssigned && !!currentCustomerId) {
            targetSession = contextualAssigned;
        }
    }

    if (!targetSession) {
      if (typeof window !== 'undefined' && localStorage.getItem('manual_inspection_snapshot')) {
        localStorage.removeItem('manual_inspection_snapshot');
        setIsLocked(false);
      }
      setCurrentSession(null);
      return;
    }

    const hot = targetSession;
    setCurrentSession(hot);

    // NEW: URL-based Manual Mode Handling
    const isManualInUrl = router.query.isManual === 'true' || router.query.ismanual === 'true';
    if (isManualInUrl) {
      const status = hot.manual_status || hot.status;
      const isGenuinelyHot = status === 'active' || status === 'disposition_pending';
      const currentCustomerId = router.query.customerId;

      // If we are on a manual lead, we LOCK the redirection UNLESS
      // the server session has an ACTIVE/PENDING call for a DIFFERENT customer,
      // OR the server session now reports that manual mode is FALSE (Meaning it was just cleared).
      const isManualStillActive = hot.is_manual !== false;

      if (isGenuinelyHot && String(hot.customer_id) !== String(currentCustomerId)) {
        console.log("[Session-Context] 🚨 Server Hot Session detected for different lead. Overtaking manual lock:", hot.id);
        // Fall through to standard redirection below
      } else if (!isManualStillActive && String(hot.customer_id) === String(currentCustomerId)) {
        console.log("[Session-Context] 🔓 Manual flag cleared in DB for current lead. Releasing URL lock.");
        setIsLocked(false);
        // We do NOT return here, allowing the Sequential Assignment logic below to handle it.
      } else {
        setIsLocked(true);
        console.log("[Session-Context] 🔒 Manual Mode (URL) Active. Staying on lead:", currentCustomerId);
        return;
      }
    }

    // FALLBACK: Heritage Manual Lock (LocalStorage)
    const snapshotStr = typeof window !== 'undefined' ? localStorage.getItem('manual_inspection_snapshot') : null;
    if (snapshotStr) {
      try {
        const snapshot = JSON.parse(snapshotStr);
        const currentCampaignId = router.query.id;
        const currentCustomerId = router.query.customerId;

        if (String(currentCampaignId) === String(snapshot.campaign_id) &&
            String(currentCustomerId) === String(snapshot.customer_id)) {

          // Re-verify if server session has overtaken this lead with higher priority
          const hotStatus = hot.manual_status || hot.status;
          const isServerOvertaken = (hotStatus === 'active' || hotStatus === 'disposition_pending') &&
                                   String(hot.customer_id) !== String(currentCustomerId);

          if (!isServerOvertaken) {
            setIsLocked(true);
            return;
          }
        }
      } catch {
        localStorage.removeItem('manual_inspection_snapshot');
      }
    }

    // Perform Redirection logic
    const status = hot.manual_status || hot.status;
    const isActuallyHot = status === 'active' || status === 'disposition_pending';

    // Redirect for 'assigned' ONLY if we are already on a customer page of the SAME campaign
    const currentCampaignId = router.query.id;
    const isSequentialAssignment =
        status === 'assigned' &&
        !!router.query.customerId &&
        String(hot.campaign_id) === String(currentCampaignId);

    if (!isActuallyHot && !isSequentialAssignment) return;

    const targetCamp = hot.is_manual ? (hot.manual_campaign_id || hot.campaign_id) : hot.campaign_id;
    const targetCust = hot.is_manual ? (hot.manual_customer_id || hot.customer_id) : hot.customer_id;

    if (!targetCamp || !targetCust) return;

    const targetPath = `/portal/campaign/${targetCamp}/${targetCust}`;
    const maskPath = `/campaign/${targetCamp}/${targetCust}`;

    const currentPath = router.asPath.split('?')[0].replace(/\/$/, "");
    const normalizedTarget = targetPath.replace(/\/$/, "");
    const normalizedMask = maskPath.replace(/\/$/, "");

    const isAlreadyThere = currentPath === normalizedTarget || currentPath === normalizedMask;

    // DESKTOP-ONLY: One-time auto-redirect per new call so incoming/new calls pop open,
    // while allowing the agent to freely migrate to other pages with the floating mini-window.
    // Mobile (< 1024px or Flutter WebView) keeps original strict redirect behavior unchanged.
    const desktopOverlayMode = isDesktopCallOverlayAllowed();
    if (desktopOverlayMode && isActuallyHot) {
      const activeCallKey = `${hot.id}:${targetCust}:${hot.call_start_at || ''}`;
      const customerCallKey = `${hot.id}:${targetCust}`;
      const ack = readAckState();

      if (isAlreadyThere) {
        writeAckState(
          status === 'active' ? activeCallKey : ack.activeKey,
          customerCallKey
        );
        return;
      }

      if (status === 'active' && ack.activeKey === activeCallKey) {
        // Same active call already visited/acknowledged -> allow free navigation + floating window
        return;
      }

      if (status === 'disposition_pending' && ack.customerKey === customerCallKey) {
        // Call disconnected while agent was away -> stay on current page, mini-window turns Amber/Orange
        return;
      }

      // Brand-new incoming/outbound call not yet seen -> mark acknowledged & redirect ONCE
      writeAckState(
        status === 'active' ? activeCallKey : ack.activeKey,
        customerCallKey
      );
    }

    const now = Date.now();
    if (!isAlreadyThere && (lastRedirectPath.current !== normalizedTarget || (now - lastRedirectTime.current) > 3000)) {
       console.log(`[Session-Context] 🚀 Redirecting to: ${normalizedTarget}`);
       lastRedirectPath.current = normalizedTarget;
       lastRedirectTime.current = now;
       router.push(targetPath);
    }
  }, [router, hydrateActiveCallMeta]);

  const fetchSessions = useCallback(async () => {
    if (!user?.uid) return;
    try {
      const { data, error } = await supabase
        .from('call_sessions')
        .select('*')
        .eq('user_id', user.uid)
        .order('updated_at', { ascending: false })
        .limit(10);

      if (error) throw error;
      const latestSessions = data || [];
      setAllSessions(latestSessions);

      // ⚡ MULTI-DEVICE STAGED PREFETCH: Silently cache staged next lead into sessionStorage
      if (typeof window !== 'undefined') {
        latestSessions.forEach((s: CallSession) => {
          const stagedId = s.staged_next_lead_id;
          if (stagedId) {
            const cacheKey = `tfc_lead_preview_${stagedId}`;
            if (!sessionStorage.getItem(cacheKey)) {
              supabase
                .from('customers')
                .select('*')
                .eq('id', stagedId)
                .limit(1)
                .maybeSingle()
                .then(({ data: cust }) => {
                  if (cust) {
                    try {
                      sessionStorage.setItem(cacheKey, JSON.stringify(cust));
                      console.log('[Session-Context] ⚡ Multi-device staged lead pre-cached:', stagedId);
                    } catch {
                      // ignore
                    }
                  }
                }, () => {});
            }
          }
        });
      }

      handleRedirection(latestSessions);
    } catch (e) {
      console.error("[Session-Context] Fetch error:", e);
    } finally {
      setIsLoading(false);
    }
  }, [user?.uid, handleRedirection]);

  // Initial and Polling
  useEffect(() => {
    if (!mounted || !user?.uid) return;

    fetchSessions();
    const interval = setInterval(fetchSessions, 5000);

    return () => clearInterval(interval);
  }, [user?.uid, mounted, fetchSessions]);

  // Real-time
  useEffect(() => {
    if (!user?.uid) return;

    const channel = supabase
      .channel(`session_updates_${user.uid}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'call_sessions',
        filter: `user_id=eq.${user.uid}`
      }, () => {
        console.log("[Session-Context] ⚡ Real-time update detected.");
        fetchSessions();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.uid, fetchSessions]);

  const startManualLock = (session: CallSession) => {
    localStorage.setItem('manual_inspection_snapshot', JSON.stringify(session));
    setIsLocked(true);
  };

  const clearManualLock = () => {
    localStorage.removeItem('manual_inspection_snapshot');
    setIsLocked(false);
  };

  const clearActiveCallForCustomer = useCallback((disposedCustomerId: string) => {
    if (!disposedCustomerId) return;
    const normId = String(disposedCustomerId);
    setActiveCallMeta((prev) => {
      if (prev && String(prev.customerId) === normId) {
        clearAckState();
        return null;
      }
      return prev;
    });
    setCurrentSession((prev) => {
      if (!prev) return prev;
      const effId = prev.is_manual ? (prev.manual_customer_id || prev.customer_id) : prev.customer_id;
      return String(effId) === normId ? null : prev;
    });
  }, []);

  return (
    <SessionContext.Provider value={{
      currentSession,
      activeCallMeta,
      allSessions,
      isLoading,
      isLocked,
      startManualLock,
      clearManualLock,
      clearActiveCallForCustomer,
      refreshSessions: fetchSessions,
    }}>
      {children}
    </SessionContext.Provider>
  );
};

export const useSession = () => {
  const context = useContext(SessionContext);
  if (context === undefined) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return context;
};
