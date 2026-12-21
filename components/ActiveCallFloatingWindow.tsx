import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import {
  AlertCircle,
  CornerUpLeft,
  GripHorizontal,
  Maximize2,
  Minus,
  Phone,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/context/UserContext";
import {
  isDesktopCallOverlayAllowed,
  useSession,
} from "@/context/SessionContext";
import { getCachedProviderDetails } from "@/lib/callingProviderClient";
import { SmartfloSessionStore } from "@/lib/smartfloSessionStore";
import { useSmartfloCallFlow } from "@/hooks/useSmartfloCallFlow";

const POSITION_STORAGE_KEY = "tfc_active_call_pip_pos_v1";
const VIEWPORT_MARGIN = 16;
const EXPANDED_WIDTH = 268;
const EXPANDED_HEIGHT = 158;
const PILL_WIDTH = 228;
const PILL_HEIGHT = 46;

function parseCallStartMs(isoOrTimestamp: string | null | undefined): number | null {
  if (!isoOrTimestamp) return null;
  const trimmed = String(isoOrTimestamp).trim();
  if (!trimmed) return null;
  const hasTz = /(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const normalized = hasTz ? trimmed : `${trimmed.replace(" ", "T")}Z`;
  const parsed = Date.parse(normalized);
  if (!Number.isNaN(parsed)) return parsed;
  const fallback = Date.parse(trimmed);
  return Number.isNaN(fallback) ? null : fallback;
}

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function getInitials(name: string): string {
  const parts = (name || "C").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "C";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function clampPosition(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number } {
  if (typeof window === "undefined") return { x, y };
  const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
  return {
    x: Math.min(Math.max(VIEWPORT_MARGIN, Math.round(x)), maxX),
    y: Math.min(Math.max(VIEWPORT_MARGIN, Math.round(y)), maxY),
  };
}

function getInitialPosition(): { x: number; y: number } {
  if (typeof window === "undefined") return { x: 24, y: 24 };
  try {
    const raw = sessionStorage.getItem(POSITION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: number; y?: number };
      if (typeof parsed.x === "number" && typeof parsed.y === "number") {
        return clampPosition(parsed.x, parsed.y, EXPANDED_WIDTH, EXPANDED_HEIGHT);
      }
    }
  } catch {
    // ignore storage errors
  }
  return clampPosition(
    window.innerWidth - EXPANDED_WIDTH - 24,
    window.innerHeight - EXPANDED_HEIGHT - 24,
    EXPANDED_WIDTH,
    EXPANDED_HEIGHT
  );
}

export default function ActiveCallFloatingWindow() {
  const router = useRouter();
  const { user } = useUser();
  const { activeCallMeta, refreshSessions } = useSession();

  const [isDesktop, setIsDesktop] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number }>(() =>
    getInitialPosition()
  );
  const [isDragging, setIsDragging] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    movedPx: number;
  } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const markingPendingRef = useRef<boolean>(false);

  // Desktop-only guard (window.innerWidth >= 1024 and not Flutter mobile WebView)
  useEffect(() => {
    const syncViewport = () => {
      const allowed = isDesktopCallOverlayAllowed();
      setIsDesktop(allowed);
      if (allowed) {
        const w = cardRef.current?.offsetWidth || (isMinimized ? PILL_WIDTH : EXPANDED_WIDTH);
        const h = cardRef.current?.offsetHeight || (isMinimized ? PILL_HEIGHT : EXPANDED_HEIGHT);
        setPosition((prev) => clampPosition(prev.x, prev.y, w, h));
      }
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, [isMinimized]);

  const isOnActiveCallPage = useMemo(() => {
    if (!activeCallMeta) return false;
    const currentPath = router.asPath.split("?")[0].replace(/\/$/, "");
    const normalizedTarget = activeCallMeta.targetPath.replace(/\/$/, "");
    const normalizedMask = `/campaign/${activeCallMeta.campaignId}/${activeCallMeta.customerId}`;
    return currentPath === normalizedTarget || currentPath === normalizedMask;
  }, [activeCallMeta, router.asPath]);

  const isAuthPage =
    router.pathname.includes("/login") ||
    router.pathname.includes("/signup");

  const shouldRender = Boolean(
    isDesktop && activeCallMeta && !isOnActiveCallPage && !isAuthPage
  );

  const isActiveCall = shouldRender && activeCallMeta?.status === "active";
  const isDispositionPending =
    shouldRender && activeCallMeta?.status === "disposition_pending";

  // Live 1-second timer tick only while mini window shows an active call
  useEffect(() => {
    if (!isActiveCall) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [isActiveCall]);

  // Background Smartflo hangup detector while agent is away from calling page
  // so call disconnect immediately turns the mini window Amber/Orange ("Disposition Pending")
  const handleBackgroundSmartfloEnd = useCallback(async () => {
    if (!activeCallMeta || activeCallMeta.status !== "active" || !user?.uid) return;
    if (markingPendingRef.current) return;
    markingPendingRef.current = true;

    try {
      const nowIso = new Date().toISOString();
      const profilePayload = {
        on_call: false,
        is_personal: false,
        idle_time: nowIso,
        updated_at: nowIso,
      };
      void supabase.from("user_profiles").update(profilePayload).eq("user_id", user.uid);
      void supabase.from("user_profiles").update(profilePayload).eq("id", user.uid);

      const {
        data: { session: authSession },
      } = await supabase.auth.getSession();

      if (authSession) {
        await fetch("/api/auth/update-call-session", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${authSession.access_token}`,
          },
          body: JSON.stringify({
            campaign_id: activeCallMeta.campaignId,
            customer_id: activeCallMeta.customerId,
            status: "disposition_pending",
            is_manual_event: activeCallMeta.isManual,
          }),
        });
      }

      await refreshSessions();
    } catch (err) {
      console.error("[ActiveCallFloatingWindow] Failed to mark disposition_pending:", err);
    } finally {
      setTimeout(() => {
        markingPendingRef.current = false;
      }, 2000);
    }
  }, [activeCallMeta, user?.uid, refreshSessions]);

  const cachedSmartflo = useMemo(() => {
    if (!isActiveCall || typeof window === "undefined") {
      return { provider: null as string | null, refId: null as string | null, callId: null as string | null };
    }
    const provider = getCachedProviderDetails()?.activeProvider ?? null;
    const stored = SmartfloSessionStore.getActiveSession();
    const matchesCustomer =
      !stored?.customerId ||
      !activeCallMeta?.customerId ||
      String(stored.customerId) === String(activeCallMeta.customerId);
    return {
      provider,
      refId: matchesCustomer ? stored?.ref_id || null : null,
      callId: matchesCustomer ? stored?.call_id || null : null,
    };
  }, [isActiveCall, activeCallMeta?.customerId]);

  useSmartfloCallFlow({
    phone: isActiveCall ? activeCallMeta?.decryptedPhone || null : null,
    customerId: isActiveCall ? activeCallMeta?.customerId || null : null,
    activeCallingProvider: isActiveCall ? cachedSmartflo.provider : null,
    isPlacingCall: false,
    isCalling: Boolean(isActiveCall && cachedSmartflo.provider === "smartflo"),
    isEndingCall: false,
    activeRefId: cachedSmartflo.refId,
    activeCallId: cachedSmartflo.callId,
    onCallEndDetected: handleBackgroundSmartfloEnd,
  });

  // Pointer drag handling with viewport clamping and click vs drag discrimination
  useEffect(() => {
    if (!isDragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      drag.movedPx = Math.max(drag.movedPx, Math.hypot(dx, dy));

      const w = cardRef.current?.offsetWidth || (isMinimized ? PILL_WIDTH : EXPANDED_WIDTH);
      const h = cardRef.current?.offsetHeight || (isMinimized ? PILL_HEIGHT : EXPANDED_HEIGHT);
      const clamped = clampPosition(drag.originX + dx, drag.originY + dy, w, h);
      setPosition(clamped);
    };

    const handlePointerUp = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      if (drag.movedPx >= 5) {
        suppressClickUntilRef.current = Date.now() + 220;
      }

      const w = cardRef.current?.offsetWidth || (isMinimized ? PILL_WIDTH : EXPANDED_WIDTH);
      const h = cardRef.current?.offsetHeight || (isMinimized ? PILL_HEIGHT : EXPANDED_HEIGHT);
      const finalPos = clampPosition(
        drag.originX + (e.clientX - drag.startClientX),
        drag.originY + (e.clientY - drag.startClientY),
        w,
        h
      );

      setPosition(finalPos);
      try {
        sessionStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(finalPos));
      } catch {
        // ignore
      }

      dragStateRef.current = null;
      setIsDragging(false);
      document.body.style.userSelect = "";
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [isDragging, isMinimized]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Allow interactive buttons inside header/footer to handle their own click cleanly
    if ((e.target as HTMLElement).closest("[data-no-drag='true']")) return;

    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: position.x,
      originY: position.y,
      movedPx: 0,
    };
    setIsDragging(true);
    document.body.style.userSelect = "none";
  };

  const handleReturnToCall = useCallback(() => {
    if (!activeCallMeta) return;
    if (Date.now() < suppressClickUntilRef.current) return;
    router.push(activeCallMeta.targetPath);
  }, [activeCallMeta, router]);

  if (!shouldRender || !activeCallMeta) return null;

  const startMs = parseCallStartMs(activeCallMeta.callStartAt);
  const elapsedSeconds = startMs ? Math.max(0, Math.floor((nowMs - startMs) / 1000)) : 0;
  const formattedTimer = formatDuration(elapsedSeconds);
  const initials = getInitials(activeCallMeta.customerName);

  // Minimized Pill Mode
  if (isMinimized) {
    return (
      <div
        ref={cardRef}
        onPointerDown={handlePointerDown}
        onClick={handleReturnToCall}
        style={{
          left: `${position.x}px`,
          top: `${position.y}px`,
        }}
        className={`fixed z-[9990] select-none rounded-full pl-3 pr-2 py-2 flex items-center gap-2.5 border transition-colors ${
          isDragging ? "cursor-grabbing" : "cursor-grab"
        } ${
          isDispositionPending
            ? "bg-gradient-to-r from-amber-500 to-orange-600 border-amber-300/70 text-white shadow-[0_14px_34px_rgba(234,88,12,0.36)]"
            : "bg-gradient-to-r from-[#4b33e8] to-[#3b25c9] border-indigo-300/40 text-white shadow-[0_14px_34px_rgba(75,51,232,0.34)]"
        }`}
        title="Drag to move • Click to return to calling page"
      >
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span
            className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
              isDispositionPending ? "bg-white" : "bg-emerald-300"
            }`}
          />
          <span
            className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
              isDispositionPending ? "bg-white" : "bg-emerald-300"
            }`}
          />
        </span>

        <span
          className={`text-[11px] font-mono font-bold tabular-nums shrink-0 ${
            isDispositionPending ? "text-amber-50" : "text-indigo-100"
          }`}
        >
          {isDispositionPending ? "Pending" : formattedTimer}
        </span>

        <span className="text-xs font-semibold truncate max-w-[110px]">
          {activeCallMeta.customerName}
        </span>

        <button
          type="button"
          data-no-drag="true"
          onClick={(e) => {
            e.stopPropagation();
            setIsMinimized(false);
          }}
          className="p-1 rounded-full hover:bg-white/15 text-white/80 hover:text-white transition-colors cursor-pointer shrink-0"
          title="Expand mini window"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  // Expanded WhatsApp-Style Floating Mini Window
  return (
    <div
      ref={cardRef}
      onPointerDown={handlePointerDown}
      onClick={handleReturnToCall}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: `${EXPANDED_WIDTH}px`,
      }}
      className={`fixed z-[9990] select-none rounded-2xl overflow-hidden border transition-colors ${
        isDragging ? "cursor-grabbing" : "cursor-grab"
      } ${
        isDispositionPending
          ? "bg-gradient-to-br from-amber-500 via-amber-600 to-orange-600 border-amber-300/75 text-white shadow-[0_18px_42px_rgba(234,88,12,0.36)]"
          : "bg-gradient-to-br from-[#4b33e8] via-[#452de0] to-[#361fc4] border-indigo-300/40 text-white shadow-[0_18px_42px_rgba(75,51,232,0.34)]"
      }`}
    >
      {/* Top Drag Header */}
      <div
        className={`px-3 py-2 flex items-center justify-between gap-2 border-b ${
          isDispositionPending
            ? "bg-black/10 border-white/15"
            : "bg-black/10 border-white/15"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-white/60 shrink-0" />
          <span className="relative flex h-2 w-2 shrink-0">
            <span
              className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                isDispositionPending ? "bg-white" : "bg-emerald-300"
              }`}
            />
            <span
              className={`relative inline-flex rounded-full h-2 w-2 ${
                isDispositionPending ? "bg-white" : "bg-emerald-300"
              }`}
            />
          </span>
          <span className="text-[11px] font-semibold tracking-wide truncate text-white">
            {isDispositionPending ? "Disposition Pending" : "On Call"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isDispositionPending && (
            <span className="text-[11px] font-mono font-bold text-indigo-100 tabular-nums">
              {formattedTimer}
            </span>
          )}
          <button
            type="button"
            data-no-drag="true"
            onClick={(e) => {
              e.stopPropagation();
              setIsMinimized(true);
            }}
            className="p-0.5 rounded hover:bg-white/15 text-white/75 hover:text-white transition-colors cursor-pointer"
            title="Minimize to pill"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Customer Details Body */}
      <div className="px-3.5 py-3 flex items-center gap-3">
        <div
          className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
            isDispositionPending
              ? "bg-white/20 text-white ring-1 ring-white/40"
              : "bg-white/15 text-white ring-1 ring-white/30"
          }`}
        >
          {isDispositionPending ? (
            <AlertCircle className="w-5 h-5" />
          ) : (
            initials
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p
            className="text-[13px] font-semibold text-white truncate leading-tight"
            title={activeCallMeta.customerName}
          >
            {activeCallMeta.customerName}
          </p>
          {activeCallMeta.maskedPhone && (
            <p
              className={`text-[11.5px] font-mono mt-0.5 flex items-center gap-1 truncate ${
                isDispositionPending ? "text-amber-50" : "text-indigo-100"
              }`}
            >
              <Phone className="w-3 h-3 shrink-0" />
              <span>{activeCallMeta.maskedPhone}</span>
            </p>
          )}
          {activeCallMeta.campaignName && (
            <p className="text-[10.5px] text-white/70 truncate mt-0.5">
              {activeCallMeta.campaignName}
            </p>
          )}
        </div>
      </div>

      {/* Return to Call Action Footer (No End Call button) */}
      <div className="px-3 pb-3 pt-0.5">
        <button
          type="button"
          data-no-drag="true"
          onClick={(e) => {
            e.stopPropagation();
            handleReturnToCall();
          }}
          className={`w-full py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer ${
            isDispositionPending
              ? "bg-white text-orange-600 hover:bg-amber-50"
              : "bg-white text-[#4b33e8] hover:bg-indigo-50"
          }`}
        >
          <CornerUpLeft className="w-3.5 h-3.5" />
          <span>Return to Call</span>
        </button>
      </div>
    </div>
  );
}
