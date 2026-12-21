import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Head from "next/head";
import dynamic from "next/dynamic";
import { useRouter } from "next/router";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CloudCheck,
  CloudOff,
  CloudUpload,
  Columns2,
  FileText,
  Loader2,
  PanelLeft,
  Plus,
  RefreshCw,
  Shapes,
  Trash2,
} from "lucide-react";
import { useUser } from "@/components/AppLayout";
import { supabase } from "@/lib/supabase";
import { showError, showSuccess } from "@/lib/dialogUtils";
import {
  BoardCanvasPayload,
  BoardViewMode,
  WorkspaceBoardMeta,
  WorkspaceBoardRecord,
} from "@/lib/boardTypes";

const BoardWorkspaceEditor = dynamic(
  () => import("@/components/boards/BoardWorkspaceEditor"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex flex-col items-center justify-center bg-white gap-3">
        <Loader2 className="w-7 h-7 text-[#4b33e8] animate-spin" />
        <p className="text-xs font-medium text-gray-500">Loading workspace...</p>
      </div>
    ),
  }
);

type SaveStatus = "saved" | "saving" | "error";

export default function BoardEditorPage() {
  const router = useRouter();
  const { id } = router.query;
  const boardId = typeof id === "string" ? id : null;
  const { user, mounted } = useUser();

  const [record, setRecord] = useState<WorkspaceBoardRecord | null>(null);
  const [allBoards, setAllBoards] = useState<WorkspaceBoardMeta[]>([]);
  const [titleInput, setTitleInput] = useState("");
  const [viewMode, setViewMode] = useState<BoardViewMode>("split");
  const [showTree, setShowTree] = useState(false);
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const [creatingSubPageFor, setCreatingSubPageFor] = useState<string | null>(null);
  const [deletingPage, setDeletingPage] = useState<WorkspaceBoardMeta | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [justSynced, setJustSynced] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [externalReloadNonce, setExternalReloadNonce] = useState(0);

  const versionRef = useRef<number>(1);
  const isSavingRef = useRef<boolean>(false);
  const lastCommittedTitleRef = useRef<string>("");
  const justSyncedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerSyncCompletePop = useCallback(() => {
    setJustSynced(true);
    if (justSyncedTimerRef.current) clearTimeout(justSyncedTimerRef.current);
    justSyncedTimerRef.current = setTimeout(() => {
      setJustSynced(false);
    }, 650);
  }, []);

  useEffect(() => {
    return () => {
      if (justSyncedTimerRef.current) clearTimeout(justSyncedTimerRef.current);
    };
  }, []);

  const fetchTreeBoards = useCallback(async () => {
    if (!user?.uid) return;
    const { data } = await supabase
      .from("workspace_boards")
      .select(
        "id, organization_id, user_id, parent_id, title, visibility, view_mode, version, created_at, updated_at"
      )
      .eq("user_id", user.uid)
      .order("updated_at", { ascending: false });
    if (data) {
      setAllBoards(data as WorkspaceBoardMeta[]);
    }
  }, [user?.uid]);

  const fetchBoard = useCallback(
    async (isExternalReload = false) => {
      if (!boardId || !user?.uid) return;
      if (!isExternalReload) {
        setLoading(true);
        setNotFound(false);
      }

      try {
        const { data, error } = await supabase
          .from("workspace_boards")
          .select("*")
          .eq("id", boardId)
          .eq("user_id", user.uid)
          .maybeSingle();

        if (error) {
          console.error("[BoardEditor] Fetch error:", error);
          if (!isExternalReload) {
            showError(error.message || "Failed to load sketchbook.", "Error");
          }
          return;
        }

        if (!data) {
          setNotFound(true);
          setRecord(null);
          return;
        }

        const typed = data as WorkspaceBoardRecord;
        versionRef.current = typed.version || 1;
        lastCommittedTitleRef.current = typed.title;
        setRecord(typed);
        setTitleInput(typed.title);
        setViewMode(typed.view_mode || "split");
        setLastSavedAt(typed.updated_at);
        setSaveStatus("saved");
        if (typed.parent_id) {
          setExpandedParents((prev) => ({ ...prev, [typed.parent_id as string]: true }));
        }
        if (isExternalReload) {
          setExternalReloadNonce((n) => n + 1);
        }
      } catch (err) {
        console.error("[BoardEditor] Unexpected error:", err);
      } finally {
        if (!isExternalReload) setLoading(false);
      }
    },
    [boardId, user?.uid]
  );

  useEffect(() => {
    if (router.isReady && mounted && user?.uid && boardId) {
      fetchBoard(false);
      fetchTreeBoards();
    }
  }, [router.isReady, mounted, user?.uid, boardId, fetchBoard, fetchTreeBoards]);

  // Same-user multi-tab live sync via Supabase Realtime
  useEffect(() => {
    if (!mounted || !user?.uid || !boardId) return;

    const channel = supabase
      .channel(`workspace-board-${boardId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "workspace_boards",
          filter: `id=eq.${boardId}`,
        },
        (payload) => {
          const incoming = payload.new as Partial<WorkspaceBoardRecord> | null;
          if (!incoming) return;
          const incomingVersion = Number(incoming.version || 0);
          if (incomingVersion <= versionRef.current || isSavingRef.current) return;
          fetchBoard(true);
          fetchTreeBoards();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "workspace_boards",
          filter: `id=eq.${boardId}`,
        },
        () => {
          router.replace("/sketchbook");
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [mounted, user?.uid, boardId, fetchBoard, fetchTreeBoards, router]);

  const handleDirty = useCallback(() => {
    setSaveStatus("saving");
  }, []);

  const handleSaveData = useCallback(
    async (payload: { doc_content: unknown[]; canvas_data: BoardCanvasPayload }) => {
      if (!boardId || !user?.uid) return;

      isSavingRef.current = true;
      setSaveStatus("saving");
      const nextVersion = versionRef.current + 1;
      const nowIso = new Date().toISOString();

      try {
        const { error } = await supabase
          .from("workspace_boards")
          .update({
            doc_content: payload.doc_content,
            canvas_data: payload.canvas_data,
            version: nextVersion,
            updated_at: nowIso,
          })
          .eq("id", boardId)
          .eq("user_id", user.uid);

        if (error) throw error;

        versionRef.current = nextVersion;
        setLastSavedAt(nowIso);
        setSaveStatus("saved");
        triggerSyncCompletePop();
      } catch (err) {
        console.error("[BoardEditor] Auto-save failed:", err);
        setSaveStatus("error");
      } finally {
        isSavingRef.current = false;
      }
    },
    [boardId, user?.uid, triggerSyncCompletePop]
  );

  const handleTitleSave = async () => {
    if (!boardId || !user?.uid) return;
    const trimmed = titleInput.trim() || "Untitled Sketchbook";
    setTitleInput(trimmed);
    if (trimmed === lastCommittedTitleRef.current) return;

    isSavingRef.current = true;
    setSaveStatus("saving");
    const nextVersion = versionRef.current + 1;
    const nowIso = new Date().toISOString();

    try {
      const { error } = await supabase
        .from("workspace_boards")
        .update({ title: trimmed, version: nextVersion, updated_at: nowIso })
        .eq("id", boardId)
        .eq("user_id", user.uid);

      if (error) throw error;
      versionRef.current = nextVersion;
      lastCommittedTitleRef.current = trimmed;
      setRecord((prev) => (prev ? { ...prev, title: trimmed } : prev));
      setAllBoards((prev) =>
        prev.map((b) => (b.id === boardId ? { ...b, title: trimmed } : b))
      );
      setLastSavedAt(nowIso);
      setSaveStatus("saved");
      triggerSyncCompletePop();
    } catch (err) {
      console.error("[BoardEditor] Title update failed:", err);
      setSaveStatus("error");
    } finally {
      isSavingRef.current = false;
    }
  };

  const handleChangeViewMode = async (nextMode: BoardViewMode) => {
    setViewMode(nextMode);
    if (!boardId || !user?.uid) return;
    try {
      await supabase
        .from("workspace_boards")
        .update({ view_mode: nextMode })
        .eq("id", boardId)
        .eq("user_id", user.uid);
    } catch {
      // non-critical preference save
    }
  };

  const handleCreateQuickBoard = async (parentId: string | null) => {
    if (!user?.uid || creatingSubPageFor) return;

    setCreatingSubPageFor(parentId || "root");
    try {
      const { data, error } = await supabase
        .from("workspace_boards")
        .insert({
          organization_id: user.organization_id || null,
          user_id: user.uid,
          parent_id: parentId,
          title: parentId ? "Untitled Sub-page" : "Untitled Sketchbook",
          visibility: "private",
          view_mode: "split",
          doc_content: [],
          canvas_data: { elements: [], appState: {} },
          version: 1,
        })
        .select("id")
        .single();

      if (error || !data) throw error || new Error("Failed to create page");
      if (parentId) {
        setExpandedParents((prev) => ({ ...prev, [parentId]: true }));
      }
      await fetchTreeBoards();
      router.push(`/sketchbook/${data.id}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not create page.";
      showError(msg, "Error");
    } finally {
      setCreatingSubPageFor(null);
    }
  };

  const handleConfirmDeletePage = async () => {
    if (!deletingPage || !user?.uid || deleting) return;
    const target = deletingPage;
    setDeleting(true);
    try {
      const { error } = await supabase
        .from("workspace_boards")
        .delete()
        .eq("id", target.id)
        .eq("user_id", user.uid);

      if (error) throw error;

      setAllBoards((prev) =>
        prev.filter((b) => b.id !== target.id && b.parent_id !== target.id)
      );
      setDeletingPage(null);
      showSuccess("Page deleted.", "Deleted", 2000);

      // If the currently open page (or its parent) was deleted, navigate safely
      if (target.id === boardId || record?.parent_id === target.id) {
        if (target.parent_id && target.parent_id !== target.id) {
          router.replace(`/sketchbook/${target.parent_id}`);
        } else {
          router.replace("/sketchbook");
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to delete page.";
      showError(msg, "Delete Failed");
    } finally {
      setDeleting(false);
    }
  };

  // Tree grouping (strictly logged-in user's own pages)
  const childrenByParent = useMemo(() => {
    const map: Record<string, WorkspaceBoardMeta[]> = {};
    for (const b of allBoards) {
      if (b.parent_id) {
        if (!map[b.parent_id]) map[b.parent_id] = [];
        map[b.parent_id].push(b);
      }
    }
    return map;
  }, [allBoards]);

  const myRootPages = useMemo(
    () => allBoards.filter((b) => !b.parent_id),
    [allBoards]
  );

  if (loading) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-[#f6f5f7] gap-3">
        <Loader2 className="w-8 h-8 text-[#4b33e8] animate-spin" />
        <p className="text-sm font-medium text-gray-600">Opening sketchbook...</p>
      </div>
    );
  }

  if (notFound || !record) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-[#f6f5f7] p-6 text-center">
        <div className="bg-white border border-gray-200 rounded-2xl p-8 max-w-md w-full">
          <div className="text-red-500 flex items-center justify-center mb-3">
            <Columns2 className="w-7 h-7" />
          </div>
          <h1
            className="text-lg font-bold text-[#263238] mb-2"
            style={{ fontFamily: "'Poppins', sans-serif" }}
          >
            Sketchbook Not Found
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 mb-6">
            This sketchbook does not exist or you do not have permission to view it.
          </p>
          <button
            type="button"
            onClick={() => router.push("/sketchbook")}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-xs font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Sketchbook</span>
          </button>
        </div>
      </div>
    );
  }

  const renderTreeItem = (item: WorkspaceBoardMeta) => {
    const children = childrenByParent[item.id] || [];
    const isCurrent = item.id === boardId;
    const isExpanded = Boolean(expandedParents[item.id]);
    return (
      <div key={item.id} className="space-y-0.5">
        <div
          className={`group flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs transition-colors ${
            isCurrent
              ? "bg-[#4b33e8]/10 text-[#4b33e8] font-semibold"
              : "text-gray-600 hover:bg-gray-100/80 hover:text-gray-900"
          }`}
        >
          <button
            type="button"
            onClick={() =>
              setExpandedParents((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
            }
            className={`p-0.5 text-gray-400 hover:text-gray-700 cursor-pointer shrink-0 ${
              children.length === 0 ? "opacity-30" : ""
            }`}
          >
            {isExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </button>

          <button
            type="button"
            onClick={() => router.push(`/sketchbook/${item.id}`)}
            className="flex-1 text-left truncate cursor-pointer"
            title={item.title}
          >
            {item.title}
          </button>

          <button
            type="button"
            disabled={creatingSubPageFor !== null}
            onClick={(e) => {
              e.stopPropagation();
              handleCreateQuickBoard(item.id);
            }}
            className="opacity-0 group-hover:opacity-100 p-0.5 text-gray-400 hover:text-[#4b33e8] transition-opacity cursor-pointer shrink-0"
            title="Add nested sub-page"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDeletingPage(item);
            }}
            className="opacity-0 group-hover:opacity-100 p-0.5 text-gray-400 hover:text-red-600 transition-opacity cursor-pointer shrink-0"
            title="Delete page"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {isExpanded && children.length > 0 && (
          <div className="pl-4 ml-3 border-l border-gray-200 space-y-0.5">
            {children.map((child) => (
              <div
                key={child.id}
                className={`group/sub flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors ${
                  child.id === boardId
                    ? "bg-[#4b33e8]/10 text-[#4b33e8] font-semibold"
                    : "text-gray-500 hover:text-gray-900 hover:bg-gray-100/70"
                }`}
              >
                <button
                  type="button"
                  onClick={() => router.push(`/sketchbook/${child.id}`)}
                  className="flex-1 text-left truncate cursor-pointer"
                  title={child.title}
                >
                  {child.title}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeletingPage(child);
                  }}
                  className="opacity-0 group-hover/sub:opacity-100 p-0.5 text-gray-400 hover:text-red-600 transition-opacity cursor-pointer shrink-0"
                  title="Delete sub-page"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <Head>
        <title>{titleInput || "Sketchbook"} | Rynxly</title>
      </Head>

      <div className="flex flex-col h-screen w-full bg-white overflow-hidden">
        {/* Minimal Editor Header */}
        <header className="h-[54px] shrink-0 bg-white border-b border-gray-200 px-3 sm:px-4 flex items-center justify-between gap-3 z-20">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => router.push("/sketchbook")}
              className="p-1.5 flex items-center justify-center bg-transparent border-0 shadow-none text-gray-400 hover:text-gray-700 transition-colors shrink-0 cursor-pointer"
              title="Back to Sketchbook"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowTree((prev) => !prev)}
              className={`p-1.5 flex items-center justify-center bg-transparent border-0 shadow-none transition-colors shrink-0 cursor-pointer ${
                showTree ? "text-[#4b33e8]" : "text-gray-400 hover:text-gray-700"
              }`}
              title="Toggle Pages Tree"
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              onBlur={handleTitleSave}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              maxLength={120}
              aria-label="Sketchbook title"
              className="min-w-0 flex-1 max-w-sm px-2 py-1 text-sm font-semibold text-[#263238] bg-transparent border border-transparent hover:border-gray-200 focus:border-[#4b33e8] focus:bg-white rounded-lg focus:outline-none truncate transition-colors"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            />
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Layout Mode Icons: Doc | Split | Canvas */}
            <div className="flex items-center gap-2.5">
              {(
                [
                  { mode: "doc", label: "Doc Only (Notion)", Icon: FileText },
                  { mode: "split", label: "Split View (Doc + Canvas)", Icon: Columns2 },
                  { mode: "canvas", label: "Canvas Only (Whiteboard)", Icon: Shapes },
                ] as const
              ).map(({ mode, label, Icon }) => {
                const isActive = viewMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleChangeViewMode(mode)}
                    title={label}
                    aria-label={label}
                    className={`p-1 flex items-center justify-center bg-transparent border-0 shadow-none transition-colors cursor-pointer ${
                      isActive ? "text-[#4b33e8]" : "text-gray-400 hover:text-gray-700"
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" />
                  </button>
                );
              })}
            </div>

            {/* Animated Cloud Sync Icon */}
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
              onClick={() => {
                fetchBoard(true);
                fetchTreeBoards();
              }}
              className="p-1 flex items-center justify-center bg-transparent border-0 shadow-none text-gray-400 hover:text-gray-700 transition-colors cursor-pointer"
              title="Refresh latest saved data"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body: Collapsible Private Pages Tree + Split Editor */}
        <div className="flex-1 min-h-0 flex w-full overflow-hidden">
          {showTree && (
            <aside className="w-56 shrink-0 bg-[#FAFAFA] border-r border-gray-200 p-3 overflow-y-auto space-y-1">
              <div className="flex items-center justify-between px-2 mb-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  My Pages
                </span>
                <button
                  type="button"
                  disabled={creatingSubPageFor !== null}
                  onClick={() => handleCreateQuickBoard(null)}
                  className="p-0.5 text-gray-400 hover:text-[#4b33e8] cursor-pointer"
                  title="New page"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              {myRootPages.length === 0 ? (
                <p className="px-2 text-[11px] text-gray-400">No pages yet</p>
              ) : (
                myRootPages.map((p) => renderTreeItem(p))
              )}
            </aside>
          )}

          <div className="flex-1 min-w-0 min-h-0 relative">
            <BoardWorkspaceEditor
              boardId={record.id}
              userId={user?.uid || ""}
              initialDocContent={Array.isArray(record.doc_content) ? record.doc_content : []}
              initialCanvasData={record.canvas_data || { elements: [], appState: {} }}
              viewMode={viewMode}
              readOnly={false}
              externalReloadNonce={externalReloadNonce}
              onDirty={handleDirty}
              onSaveData={handleSaveData}
            />
          </div>
        </div>
      </div>

      {/* Delete Page Confirmation Modal */}
      {deletingPage && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !deleting && setDeletingPage(null)}
        >
          <div
            className="bg-white rounded-2xl border border-gray-200 w-full max-w-sm p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              className="text-base font-bold text-[#263238] mb-2"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              Delete {deletingPage.parent_id ? "Sub-page" : "Page"}?
            </h2>
            <p className="text-xs sm:text-sm text-gray-600 mb-5 leading-relaxed">
              Are you sure you want to permanently delete{" "}
              <span className="font-semibold text-gray-900">{deletingPage.title}</span>
              {!deletingPage.parent_id ? " and its nested sub-pages" : ""}? This action cannot be
              undone.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeletingPage(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDeletePage}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
