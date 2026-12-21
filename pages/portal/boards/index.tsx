import React, { useCallback, useEffect, useMemo, useState } from "react";
import Head from "next/head";
import { useRouter } from "next/router";
import {
  ArrowUpRight,
  Columns2,
  FileText,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  Plus,
  Search,
  Shapes,
  Trash2,
  X,
} from "lucide-react";
import { useUser } from "@/components/AppLayout";
import { supabase } from "@/lib/supabase";
import { showError, showSuccess } from "@/lib/dialogUtils";
import { BoardViewMode, WorkspaceBoardMeta } from "@/lib/boardTypes";

function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (isNaN(date.getTime())) return "Just now";
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getModeLabel(mode: BoardViewMode): string {
  if (mode === "doc") return "Doc";
  if (mode === "canvas") return "Canvas";
  return "Split";
}

export default function BoardsPage() {
  const router = useRouter();
  const { user, mounted } = useUser();

  const [boards, setBoards] = useState<WorkspaceBoardMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // Create modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newViewMode, setNewViewMode] = useState<BoardViewMode>("split");
  const [creating, setCreating] = useState(false);

  // Rename modal
  const [renamingBoard, setRenamingBoard] = useState<WorkspaceBoardMeta | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  // Delete modal
  const [deletingBoard, setDeletingBoard] = useState<WorkspaceBoardMeta | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchBoards = useCallback(
    async (silent = false) => {
      if (!user?.uid) return;
      if (!silent) setLoading(true);
      try {
        const { data, error } = await supabase
          .from("workspace_boards")
          .select(
            "id, organization_id, user_id, parent_id, title, visibility, view_mode, version, created_at, updated_at"
          )
          .eq("user_id", user.uid)
          .order("updated_at", { ascending: false });

        if (error) {
          console.error("[Sketchbook] Fetch error:", error);
          if (!silent) showError(error.message || "Failed to load sketchbooks.", "Error");
          return;
        }

        setBoards((data as WorkspaceBoardMeta[]) || []);
      } catch (err) {
        console.error("[Sketchbook] Unexpected fetch error:", err);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [user?.uid]
  );

  useEffect(() => {
    if (mounted && user?.uid) {
      fetchBoards();
    }
  }, [mounted, user?.uid, fetchBoards]);

  // Live sync list when same user updates boards in another tab
  useEffect(() => {
    if (!mounted || !user?.uid) return;

    const channel = supabase
      .channel(`workspace-boards-list-${user.uid}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "workspace_boards",
          filter: `user_id=eq.${user.uid}`,
        },
        () => {
          fetchBoards(true);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [mounted, user?.uid, fetchBoards]);

  // Count nested sub-pages per board
  const subPageCountMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const b of boards) {
      if (b.parent_id) {
        map[b.parent_id] = (map[b.parent_id] || 0) + 1;
      }
    }
    return map;
  }, [boards]);

  const rootBoards = useMemo(
    () => boards.filter((b) => !b.parent_id),
    [boards]
  );

  const displayedBoards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rootBoards;
    return rootBoards.filter((b) => b.title.toLowerCase().includes(q));
  }, [rootBoards, searchQuery]);

  const handleCreateBoard = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user?.uid || creating) return;

    const cleanTitle = newTitle.trim() || "Untitled Sketchbook";
    setCreating(true);
    try {
      const { data, error } = await supabase
        .from("workspace_boards")
        .insert({
          organization_id: user.organization_id || null,
          user_id: user.uid,
          parent_id: null,
          title: cleanTitle,
          visibility: "private",
          view_mode: newViewMode,
          doc_content: [],
          canvas_data: { elements: [], appState: {} },
          version: 1,
        })
        .select("id")
        .single();

      if (error || !data) throw error || new Error("Could not create sketchbook");

      setShowCreateModal(false);
      setNewTitle("");
      setNewViewMode("split");
      router.push(`/sketchbook/${data.id}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to create sketchbook.";
      showError(msg, "Create Failed");
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingBoard || !user?.uid || savingRename) return;
    const cleanTitle = renameTitle.trim();
    if (!cleanTitle) return;

    setSavingRename(true);
    try {
      const { error } = await supabase
        .from("workspace_boards")
        .update({ title: cleanTitle })
        .eq("id", renamingBoard.id)
        .eq("user_id", user.uid);

      if (error) throw error;

      setBoards((prev) =>
        prev.map((b) =>
          b.id === renamingBoard.id
            ? { ...b, title: cleanTitle, updated_at: new Date().toISOString() }
            : b
        )
      );
      setRenamingBoard(null);
      setRenameTitle("");
      showSuccess("Sketchbook renamed.", "Updated", 2000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to rename sketchbook.";
      showError(msg, "Rename Failed");
    } finally {
      setSavingRename(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingBoard || !user?.uid || deleting) return;
    setDeleting(true);
    try {
      const { error } = await supabase
        .from("workspace_boards")
        .delete()
        .eq("id", deletingBoard.id)
        .eq("user_id", user.uid);

      if (error) throw error;

      setBoards((prev) =>
        prev.filter((b) => b.id !== deletingBoard.id && b.parent_id !== deletingBoard.id)
      );
      setDeletingBoard(null);
      showSuccess("Sketchbook deleted.", "Deleted", 2000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to delete sketchbook.";
      showError(msg, "Delete Failed");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Head>
        <title>Sketchbook | Rynxly</title>
      </Head>

      <div className="container mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-24 lg:pb-10 max-w-7xl">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div className="flex items-center gap-2.5">
            <div className="text-[#4b33e8] flex items-center justify-center shrink-0">
              <Columns2 className="w-6 h-6" />
            </div>
            <h1
              className="text-xl sm:text-2xl font-bold text-[#263238]"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              Sketchbook
            </h1>
          </div>

          <button
            type="button"
            onClick={() => {
              setNewTitle("");
              setNewViewMode("split");
              setShowCreateModal(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-sm font-semibold transition-all active:scale-[0.98] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Sketchbook</span>
          </button>
        </div>

        {/* Transparent Search + Count + View Switcher */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search your sketchbooks..."
              className="w-full pl-10 pr-4 py-2 text-sm text-gray-800 bg-transparent border border-gray-200 rounded-xl focus:outline-none focus:border-[#4b33e8] transition-colors"
            />
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3">
            <span className="text-xs font-medium text-gray-500">
              {displayedBoards.length}{" "}
              {displayedBoards.length === 1 ? "sketchbook" : "sketchbooks"}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`p-1.5 bg-transparent border-0 shadow-none transition-colors cursor-pointer ${
                  viewMode === "grid"
                    ? "text-[#4b33e8]"
                    : "text-gray-400 hover:text-gray-700"
                }`}
                title="Grid View"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`p-1.5 bg-transparent border-0 shadow-none transition-colors cursor-pointer ${
                  viewMode === "list"
                    ? "text-[#4b33e8]"
                    : "text-gray-400 hover:text-gray-700"
                }`}
                title="List View"
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="bg-white border border-gray-200/90 rounded-xl overflow-hidden animate-pulse"
              >
                <div className="h-[112px] bg-gray-50 border-b border-gray-100" />
                <div className="p-3.5 space-y-2">
                  <div className="h-4 bg-gray-100 rounded w-3/4" />
                  <div className="h-3 bg-gray-100 rounded w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : displayedBoards.length === 0 ? (
          <div className="bg-white border border-dashed border-gray-300 rounded-2xl py-16 px-6 text-center">
            <div className="text-[#4b33e8] flex items-center justify-center mb-3">
              <Columns2 className="w-8 h-8" />
            </div>
            <h2
              className="text-base sm:text-lg font-bold text-[#263238] mb-1"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              {searchQuery ? "No matching sketchbooks" : "No sketchbooks yet"}
            </h2>
            <p className="text-xs sm:text-sm text-[#787E9D] max-w-sm mx-auto mb-6">
              {searchQuery
                ? "Try a different search keyword or create a new sketchbook."
                : "Create your first personal Doc + Infinite Whiteboard Canvas."}
            </p>
            {!searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setNewTitle("");
                  setNewViewMode("split");
                  setShowCreateModal(true);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-sm font-semibold transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create Sketchbook</span>
              </button>
            )}
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {displayedBoards.map((board) => {
              const subCount = subPageCountMap[board.id] || 0;
              const ModeIcon =
                board.view_mode === "doc"
                  ? FileText
                  : board.view_mode === "canvas"
                  ? Shapes
                  : Columns2;

              return (
                <div
                  key={board.id}
                  onClick={() => router.push(`/sketchbook/${board.id}`)}
                  className="group bg-white border border-gray-200/90 hover:border-[#4b33e8]/50 rounded-xl overflow-hidden transition-all duration-200 hover:-translate-y-0.5 cursor-pointer flex flex-col"
                >
                  {/* Mode-Aware Mini Workspace Preview */}
                  <div className="relative h-[112px] bg-[#fafafe] border-b border-gray-100 flex flex-col justify-between select-none overflow-hidden">
                    {board.view_mode === "doc" ? (
                      /* Mini Notion Doc Preview */
                      <div className="flex-1 bg-white px-4 py-3 flex flex-col justify-center gap-2">
                        <div className="h-2.5 w-24 rounded-full bg-[#263238]/20 group-hover:bg-[#4b33e8]/30 transition-colors" />
                        <div className="space-y-1.5">
                          <div className="h-1.5 w-full rounded-full bg-gray-200/80" />
                          <div className="h-1.5 w-4/5 rounded-full bg-gray-200/70" />
                        </div>
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <span className="w-2.5 h-2.5 rounded-[3px] border border-[#4b33e8]/45 bg-[#4b33e8]/10 shrink-0" />
                          <div className="h-1.5 w-2/3 rounded-full bg-gray-200/80" />
                        </div>
                      </div>
                    ) : board.view_mode === "canvas" ? (
                      /* Mini Infinite Whiteboard Canvas Preview */
                      <div
                        className="flex-1 relative flex items-center justify-center px-4"
                        style={{
                          backgroundImage:
                            "radial-gradient(circle, rgba(148,163,184,0.28) 1px, transparent 1px)",
                          backgroundSize: "10px 10px",
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-12 h-7 rounded-md bg-white border border-gray-300/80 group-hover:border-[#4b33e8]/60 flex items-center justify-center transition-colors">
                            <span className="w-6 h-1.5 rounded-full bg-gray-300/80" />
                          </div>
                          <div className="w-5 h-[1.5px] bg-gray-300 group-hover:bg-[#4b33e8]/60 transition-colors" />
                          <div className="w-12 h-7 rounded-md bg-indigo-50/80 border border-[#4b33e8]/35 group-hover:border-[#4b33e8] flex items-center justify-center transition-colors">
                            <span className="w-6 h-1.5 rounded-full bg-[#4b33e8]/45" />
                          </div>
                          <div className="w-5 h-[1.5px] bg-gray-300 group-hover:bg-[#4b33e8]/60 transition-colors" />
                          <div className="w-7 h-7 rounded-full bg-white border border-gray-300/80 group-hover:border-emerald-400 flex items-center justify-center transition-colors">
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/50" />
                          </div>
                        </div>
                      </div>
                    ) : (
                      /* Mini Split Workspace (Doc + Canvas) Preview */
                      <div className="flex-1 grid grid-cols-2 min-h-0">
                        <div className="bg-white border-r border-gray-200/70 px-3 py-2.5 flex flex-col justify-center gap-1.5">
                          <div className="h-2 w-14 rounded-full bg-[#263238]/20 group-hover:bg-[#4b33e8]/30 transition-colors" />
                          <div className="h-1.5 w-full rounded-full bg-gray-200/80" />
                          <div className="h-1.5 w-3/4 rounded-full bg-gray-200/70" />
                          <div className="flex items-center gap-1 pt-0.5">
                            <span className="w-2 h-2 rounded-[2px] border border-[#4b33e8]/40 bg-[#4b33e8]/10 shrink-0" />
                            <div className="h-1.5 w-12 rounded-full bg-gray-200/75" />
                          </div>
                        </div>
                        <div
                          className="relative flex flex-col items-center justify-center gap-1.5 px-2"
                          style={{
                            backgroundImage:
                              "radial-gradient(circle, rgba(148,163,184,0.28) 1px, transparent 1px)",
                            backgroundSize: "9px 9px",
                          }}
                        >
                          <div className="w-14 h-5 rounded bg-white border border-gray-300/80 group-hover:border-[#4b33e8]/60 flex items-center justify-center transition-colors">
                            <span className="w-7 h-1 rounded-full bg-gray-300/80" />
                          </div>
                          <div className="w-[1.5px] h-2 bg-gray-300 group-hover:bg-[#4b33e8]/60 transition-colors" />
                          <div className="w-14 h-5 rounded bg-indigo-50/80 border border-[#4b33e8]/35 group-hover:border-[#4b33e8] flex items-center justify-center transition-colors">
                            <span className="w-7 h-1 rounded-full bg-[#4b33e8]/45" />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Mini Bottom Status Strip */}
                    <div className="h-[22px] bg-[#f5f5fb] border-t border-gray-200/70 px-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="px-1.5 py-0.5 bg-white border border-gray-200/80 rounded text-[9px] font-semibold text-gray-600 leading-none">
                          {getModeLabel(board.view_mode)}
                        </span>
                        {subCount > 0 && (
                          <span className="text-[9.5px] font-medium text-gray-400 truncate">
                            +{subCount} {subCount === 1 ? "page" : "pages"}
                          </span>
                        )}
                      </div>
                      <ArrowUpRight className="w-3.5 h-3.5 text-[#4b33e8] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                    </div>
                  </div>

                  {/* Clean Compact Card Footer */}
                  <div className="px-3.5 py-3 flex items-start justify-between gap-2 bg-white">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="mt-0.5 text-[#4b33e8] flex items-center justify-center shrink-0">
                        <ModeIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3
                          className="text-[13.5px] font-semibold text-[#263238] group-hover:text-[#4b33e8] transition-colors truncate"
                          style={{ fontFamily: "'Poppins', sans-serif" }}
                          title={board.title}
                        >
                          {board.title}
                        </h3>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-gray-400">
                          <span>
                            {subCount > 0
                              ? `${subCount} ${subCount === 1 ? "sub-page" : "sub-pages"}`
                              : "Personal sketchbook"}
                          </span>
                          <span>·</span>
                          <span className="truncate">{formatRelativeTime(board.updated_at)}</span>
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0 pt-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingBoard(board);
                          setRenameTitle(board.title);
                        }}
                        className="p-1 flex items-center justify-center bg-transparent border-0 shadow-none text-gray-400 hover:text-[#4b33e8] transition-colors cursor-pointer"
                        title="Rename"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeletingBoard(board);
                        }}
                        className="p-1 flex items-center justify-center bg-transparent border-0 shadow-none text-gray-400 hover:text-red-600 transition-colors cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200">
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      Title
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      Layout
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      Sub-pages
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      Updated
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {displayedBoards.map((board) => {
                    const subCount = subPageCountMap[board.id] || 0;
                    const ModeIcon =
                      board.view_mode === "doc"
                        ? FileText
                        : board.view_mode === "canvas"
                        ? Shapes
                        : Columns2;
                    return (
                      <tr
                        key={board.id}
                        onClick={() => router.push(`/sketchbook/${board.id}`)}
                        className="group hover:bg-indigo-50/40 transition-colors cursor-pointer"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <ModeIcon className="w-4 h-4 text-[#4b33e8] shrink-0" />
                            <span className="text-sm font-semibold text-[#263238] group-hover:text-[#4b33e8] transition-colors">
                              {board.title}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-gray-600 font-medium">
                          {getModeLabel(board.view_mode)}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-gray-500">
                          {subCount}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-gray-500">
                          {formatRelativeTime(board.updated_at)}
                        </td>
                        <td
                          className="px-5 py-3.5 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingBoard(board);
                                setRenameTitle(board.title);
                              }}
                              className="p-1 text-gray-400 hover:text-[#4b33e8] cursor-pointer"
                              title="Rename"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingBoard(board)}
                              className="p-1 text-gray-400 hover:text-red-600 cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Create Board Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !creating && setShowCreateModal(false)}
        >
          <div
            className="bg-white rounded-2xl border border-gray-200 w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Columns2 className="w-5 h-5 text-[#4b33e8]" />
                <h2
                  className="text-base font-bold text-[#263238]"
                  style={{ fontFamily: "'Poppins', sans-serif" }}
                >
                  New Sketchbook
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !creating && setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateBoard} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                  Sketchbook Name
                </label>
                <input
                  type="text"
                  autoFocus
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Daily Notes & Mindmap"
                  maxLength={120}
                  className="w-full px-3.5 py-2.5 text-sm text-gray-800 border border-gray-200 rounded-xl focus:outline-none focus:border-[#4b33e8]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                  Default Layout
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { key: "doc", label: "Doc Only", Icon: FileText },
                      { key: "split", label: "Split View", Icon: Columns2 },
                      { key: "canvas", label: "Canvas Only", Icon: Shapes },
                    ] as const
                  ).map(({ key, label, Icon }) => {
                    const active = newViewMode === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setNewViewMode(key)}
                        className={`p-2.5 rounded-xl border text-xs font-semibold flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? "border-[#4b33e8] bg-indigo-50/60 text-[#4b33e8]"
                            : "border-gray-200 text-gray-600 hover:border-gray-300"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Create &amp; Open</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Modal */}
      {renamingBoard && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !savingRename && setRenamingBoard(null)}
        >
          <div
            className="bg-white rounded-2xl border border-gray-200 w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2
                className="text-base font-bold text-[#263238]"
                style={{ fontFamily: "'Poppins', sans-serif" }}
              >
                Rename Sketchbook
              </h2>
              <button
                type="button"
                onClick={() => !savingRename && setRenamingBoard(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmRename} className="space-y-4">
              <input
                type="text"
                autoFocus
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
                maxLength={120}
                className="w-full px-3.5 py-2.5 text-sm text-gray-800 border border-gray-200 rounded-xl focus:outline-none focus:border-[#4b33e8]"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingRename}
                  onClick={() => setRenamingBoard(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRename || !renameTitle.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {savingRename && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Modal */}
      {deletingBoard && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !deleting && setDeletingBoard(null)}
        >
          <div
            className="bg-white rounded-2xl border border-gray-200 w-full max-w-sm p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              className="text-base font-bold text-[#263238] mb-2"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              Delete Sketchbook?
            </h2>
            <p className="text-xs sm:text-sm text-gray-600 mb-5 leading-relaxed">
              Permanently delete{" "}
              <span className="font-semibold text-gray-900">{deletingBoard.title}</span>{" "}
              and any nested sub-pages? This cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeletingBoard(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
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
