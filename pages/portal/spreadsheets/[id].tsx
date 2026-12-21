import React, { useCallback, useEffect, useRef, useState } from "react";
import Head from "next/head";
import dynamic from "next/dynamic";
import { useRouter } from "next/router";
import {
  ArrowLeft,
  CloudCheck,
  CloudOff,
  CloudUpload,
  Eye,
  FileSpreadsheet,
  Home,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Sigma,
} from "lucide-react";
import { useUser } from "@/components/AppLayout";
import { useSession } from "@/context/SessionContext";
import { supabase } from "@/lib/supabase";
import { showError } from "@/lib/dialogUtils";
import {
  ActiveCellCoords,
  AgentSpreadsheetRecord,
  CallCellMeta,
  countWorkbookSheets,
  InsertFieldSpec,
  RibbonTabItem,
  UniverSheetEditorHandle,
} from "@/lib/spreadsheetTypes";
import FollowUpInsertModal from "@/components/spreadsheets/FollowUpInsertModal";

const UniverSheetEditor = dynamic(
  () => import("@/components/spreadsheets/UniverSheetEditor"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex flex-col items-center justify-center bg-white gap-3">
        <Loader2 className="w-7 h-7 text-[#4b33e8] animate-spin" />
        <p className="text-xs font-medium text-gray-500">Loading spreadsheet engine...</p>
      </div>
    ),
  }
);

type SaveStatus = "saved" | "saving" | "error";

export default function SpreadsheetEditorPage() {
  const router = useRouter();
  const { id } = router.query;
  const spreadsheetId = typeof id === "string" ? id : null;
  const { user, mounted } = useUser();
  const { startManualLock, activeCallMeta } = useSession();

  const [record, setRecord] = useState<AgentSpreadsheetRecord | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [justSynced, setJustSynced] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const justSyncedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorHandleRef = useRef<UniverSheetEditorHandle | null>(null);
  const [showFollowUpModal, setShowFollowUpModal] = useState(false);
  const [targetCell, setTargetCell] = useState<ActiveCellCoords>({ row: 0, col: 0, a1: "A1" });

  const triggerSyncCompletePop = useCallback(() => {
    setJustSynced(true);
    if (justSyncedTimerRef.current) {
      clearTimeout(justSyncedTimerRef.current);
    }
    justSyncedTimerRef.current = setTimeout(() => {
      setJustSynced(false);
    }, 650);
  }, []);

  useEffect(() => {
    return () => {
      if (justSyncedTimerRef.current) {
        clearTimeout(justSyncedTimerRef.current);
      }
    };
  }, []);
  const [externalReloadNonce, setExternalReloadNonce] = useState(0);
  const [ribbonTabs, setRibbonTabs] = useState<RibbonTabItem[]>([
    { key: "ribbon.start", label: "Start" },
    { key: "ribbon.formulas", label: "Formulas" },
    { key: "ribbon.view", label: "View" },
  ]);
  const [activeRibbonTab, setActiveRibbonTab] = useState<string>("ribbon.start");

  const handleRibbonTabsChange = useCallback((tabs: RibbonTabItem[], activeTab: string) => {
    if (tabs.length > 0) {
      setRibbonTabs(tabs);
    }
    if (activeTab) {
      setActiveRibbonTab(activeTab);
    }
  }, []);

  const handleEditorReady = useCallback((handle: UniverSheetEditorHandle | null) => {
    editorHandleRef.current = handle;
  }, []);

  const handleOpenFollowUpPicker = useCallback(() => {
    const activeCell = editorHandleRef.current?.getActiveCell() || { row: 0, col: 0, a1: "A1" };
    setTargetCell(activeCell);
    setShowFollowUpModal(true);
  }, []);

  // Global Ctrl + / shortcut to open Follow-Up Lead Picker from active spreadsheet cell
  useEffect(() => {
    if (!record) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "/" || e.code === "Slash")) {
        e.preventDefault();
        e.stopPropagation();
        handleOpenFollowUpPicker();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [record, handleOpenFollowUpPicker]);

  const handleInsertLeadFields = useCallback(
    (fields: InsertFieldSpec[], includeHeaders: boolean) => {
      editorHandleRef.current?.insertLeadRow({
        startRow: targetCell.row,
        startCol: targetCell.col,
        includeHeaders,
        fields,
      });
      setShowFollowUpModal(false);
    },
    [targetCell]
  );

  const handleCallCustomerFromSheet = useCallback(
    (meta: CallCellMeta) => {
      if (!meta.campaignId || !meta.customerId) return;
      if (user?.uid) {
        startManualLock({
          id: "manual-" + Date.now(),
          user_id: user.uid,
          campaign_id: meta.campaignId,
          customer_id: meta.customerId,
          status: "active",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
      router.push(`/portal/campaign/${meta.campaignId}/${meta.customerId}?isManual=true`);
    },
    [user?.uid, startManualLock, router]
  );

  const versionRef = useRef<number>(1);
  const isSavingRef = useRef<boolean>(false);
  const lastCommittedTitleRef = useRef<string>("");

  const fetchSpreadsheet = useCallback(
    async (isExternalReload = false) => {
      if (!spreadsheetId || !user?.uid) return;
      if (!isExternalReload) {
        setLoading(true);
        setNotFound(false);
      }

      try {
        const { data, error } = await supabase
          .from("agent_spreadsheets")
          .select("*")
          .eq("id", spreadsheetId)
          .eq("user_id", user.uid)
          .maybeSingle();

        if (error) {
          console.error("[SpreadsheetEditor] Fetch error:", error);
          if (!isExternalReload) {
            showError(error.message || "Failed to load spreadsheet.", "Error");
          }
          return;
        }

        if (!data) {
          setNotFound(true);
          setRecord(null);
          return;
        }

        const typed = data as AgentSpreadsheetRecord;
        versionRef.current = typed.version || 1;
        lastCommittedTitleRef.current = typed.title;
        setRecord(typed);
        setTitleInput(typed.title);
        setLastSavedAt(typed.updated_at);
        setSaveStatus("saved");
        if (isExternalReload) {
          setExternalReloadNonce((n) => n + 1);
        }
      } catch (err) {
        console.error("[SpreadsheetEditor] Unexpected error:", err);
      } finally {
        if (!isExternalReload) {
          setLoading(false);
        }
      }
    },
    [spreadsheetId, user?.uid]
  );

  useEffect(() => {
    if (router.isReady && mounted && user?.uid && spreadsheetId) {
      fetchSpreadsheet(false);
    }
  }, [router.isReady, mounted, user?.uid, spreadsheetId, fetchSpreadsheet]);

  // Same-agent multi-tab live sync via Supabase Realtime
  useEffect(() => {
    if (!mounted || !user?.uid || !spreadsheetId) return;

    const channel = supabase
      .channel(`agent-spreadsheet-${spreadsheetId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "agent_spreadsheets",
          filter: `id=eq.${spreadsheetId}`,
        },
        (payload) => {
          const incoming = payload.new as Partial<AgentSpreadsheetRecord> | null;
          if (!incoming) return;

          const incomingVersion = Number(incoming.version || 0);
          // Ignore echoes of our own saves
          if (incomingVersion <= versionRef.current || isSavingRef.current) {
            return;
          }

          fetchSpreadsheet(true);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "agent_spreadsheets",
          filter: `id=eq.${spreadsheetId}`,
        },
        () => {
          router.replace("/spreadsheets");
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [mounted, user?.uid, spreadsheetId, fetchSpreadsheet, router]);

  const handleDirty = useCallback(() => {
    setSaveStatus("saving");
  }, []);

  const handleSaveSnapshot = useCallback(
    async (snapshot: Record<string, unknown>) => {
      if (!spreadsheetId || !user?.uid) return;

      isSavingRef.current = true;
      setSaveStatus("saving");

      const nextVersion = versionRef.current + 1;
      const sheetCount = countWorkbookSheets(snapshot);
      const nowIso = new Date().toISOString();

      try {
        const { error } = await supabase
          .from("agent_spreadsheets")
          .update({
            workbook_data: snapshot,
            sheet_count: sheetCount,
            version: nextVersion,
            updated_at: nowIso,
          })
          .eq("id", spreadsheetId)
          .eq("user_id", user.uid);

        if (error) {
          throw error;
        }

        versionRef.current = nextVersion;
        setLastSavedAt(nowIso);
        setSaveStatus("saved");
        triggerSyncCompletePop();
      } catch (err) {
        console.error("[SpreadsheetEditor] Auto-save failed:", err);
        setSaveStatus("error");
      } finally {
        isSavingRef.current = false;
      }
    },
    [spreadsheetId, user?.uid, triggerSyncCompletePop]
  );

  const handleTitleSave = async () => {
    if (!spreadsheetId || !user?.uid) return;
    const trimmed = titleInput.trim() || "Untitled Spreadsheet";
    setTitleInput(trimmed);

    if (trimmed === lastCommittedTitleRef.current) return;

    isSavingRef.current = true;
    setSaveStatus("saving");
    const nextVersion = versionRef.current + 1;
    const nowIso = new Date().toISOString();

    try {
      const { error } = await supabase
        .from("agent_spreadsheets")
        .update({
          title: trimmed,
          version: nextVersion,
          updated_at: nowIso,
        })
        .eq("id", spreadsheetId)
        .eq("user_id", user.uid);

      if (error) throw error;

      versionRef.current = nextVersion;
      lastCommittedTitleRef.current = trimmed;
      setRecord((prev) => (prev ? { ...prev, title: trimmed } : prev));
      setLastSavedAt(nowIso);
      setSaveStatus("saved");
      triggerSyncCompletePop();
    } catch (err) {
      console.error("[SpreadsheetEditor] Title update failed:", err);
      setSaveStatus("error");
    } finally {
      isSavingRef.current = false;
    }
  };

  if (loading) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-[#f6f5f7] gap-3">
        <Loader2 className="w-8 h-8 text-[#4b33e8] animate-spin" />
        <p className="text-sm font-medium text-gray-600">Opening spreadsheet...</p>
      </div>
    );
  }

  if (notFound || !record) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-[#f6f5f7] p-6 text-center">
        <div className="bg-white border border-gray-200 rounded-2xl p-8 max-w-md w-full">
          <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center mx-auto mb-4">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <h1
            className="text-lg font-bold text-[#263238] mb-2"
            style={{ fontFamily: "'Poppins', sans-serif" }}
          >
            Spreadsheet Not Found
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 mb-6">
            This spreadsheet does not exist or you do not have permission to view it.
          </p>
          <button
            type="button"
            onClick={() => router.push("/spreadsheets")}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-xs font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Spreadsheets</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>{titleInput || "Spreadsheet"} | Rynxly</title>
      </Head>

      <div className="flex flex-col h-screen w-full bg-white overflow-hidden">
        {/* Compact Google-Sheets-Style Editor Header (No Export / No Import / No Share) */}
        <header className="h-[54px] shrink-0 bg-white border-b border-gray-200 px-3 sm:px-4 flex items-center justify-between gap-3 z-20">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => router.push("/spreadsheets")}
              className="p-1.5 flex items-center justify-center bg-transparent border-0 shadow-none text-gray-400 hover:text-gray-700 transition-colors shrink-0 cursor-pointer"
              title="Back to My Spreadsheets"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center justify-center bg-transparent shadow-none text-emerald-600 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>

            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              onBlur={handleTitleSave}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              maxLength={120}
              aria-label="Spreadsheet title"
              className="min-w-0 flex-1 max-w-sm px-2 py-1 text-sm font-semibold text-[#263238] bg-transparent border border-transparent hover:border-gray-200 focus:border-[#4b33e8] focus:bg-white rounded-lg focus:outline-none truncate transition-colors"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            />
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Ribbon Icons (Start / Formulas / View) before Cloud Sync */}
            {ribbonTabs.length > 0 && (
              <div className="flex items-center gap-2.5">
                {ribbonTabs.map((tab) => {
                  const isActive = activeRibbonTab === tab.key;
                  const normalized = `${tab.key} ${tab.label}`.toLowerCase();
                  const IconComponent = normalized.includes("start")
                    ? Home
                    : normalized.includes("formula")
                    ? Sigma
                    : normalized.includes("view")
                    ? Eye
                    : LayoutGrid;

                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setActiveRibbonTab(tab.key)}
                      title={tab.label}
                      aria-label={tab.label}
                      className={`p-1 flex items-center justify-center bg-transparent border-0 shadow-none transition-colors cursor-pointer ${
                        isActive
                          ? "text-[#4b33e8]"
                          : "text-gray-400 hover:text-gray-700"
                      }`}
                    >
                      <IconComponent className="w-[18px] h-[18px]" />
                    </button>
                  );
                })}
              </div>
            )}

            {/* Live Cloud Sync Icon Indicator */}
            <div
              className={`relative p-1 flex items-center justify-center bg-transparent border-0 shadow-none transition-all duration-300 ${
                saveStatus === "saving"
                  ? "text-[#4b33e8]"
                  : saveStatus === "error"
                  ? "text-red-500"
                  : justSynced
                  ? "text-emerald-600 scale-110"
                  : "text-emerald-600"
              }`}
              title={
                saveStatus === "saving"
                  ? "Syncing changes..."
                  : saveStatus === "error"
                  ? "Sync failed"
                  : lastSavedAt
                  ? `All changes synced (${new Date(lastSavedAt).toLocaleTimeString()})`
                  : "All changes synced"
              }
              aria-label={
                saveStatus === "saving"
                  ? "Syncing changes"
                  : saveStatus === "error"
                  ? "Sync failed"
                  : "All changes synced"
              }
            >
              {saveStatus === "saving" ? (
                <CloudUpload className="w-[18px] h-[18px] animate-bounce" />
              ) : saveStatus === "error" ? (
                <CloudOff className="w-[18px] h-[18px]" />
              ) : (
                <CloudCheck className="w-[18px] h-[18px]" />
              )}
            </div>

            <button
              type="button"
              onClick={() => fetchSpreadsheet(true)}
              className="p-1 flex items-center justify-center bg-transparent border-0 shadow-none text-gray-400 hover:text-gray-700 transition-colors cursor-pointer"
              title="Refresh latest saved data"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Full-Height Univer Spreadsheet Canvas */}
        <div className="flex-1 min-h-0 w-full relative">
          <UniverSheetEditor
            spreadsheetId={record.id}
            title={record.title}
            initialWorkbookData={record.workbook_data || {}}
            externalReloadNonce={externalReloadNonce}
            activeRibbonTab={activeRibbonTab}
            onRibbonTabsChange={handleRibbonTabsChange}
            onEditorReady={handleEditorReady}
            onCallCustomer={handleCallCustomerFromSheet}
            isCallDisabled={Boolean(activeCallMeta)}
            onDirty={handleDirty}
            onSaveSnapshot={handleSaveSnapshot}
          />
        </div>
      </div>

      {/* Ctrl + / Follow-Up Lead Insert Popup */}
      {user?.uid && (
        <FollowUpInsertModal
          isOpen={showFollowUpModal}
          userId={user.uid}
          organizationId={user.organization_id}
          isClient={user.isClient}
          targetCell={targetCell}
          onClose={() => setShowFollowUpModal(false)}
          onInsert={handleInsertLeadFields}
        />
      )}
    </>
  );
}
