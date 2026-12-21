import React, { useCallback, useEffect, useMemo, useState } from "react";
import Head from "next/head";
import { useRouter } from "next/router";
import {
  FileSpreadsheet,
  Plus,
  Search,
  Pencil,
  Trash2,
  LayoutGrid,
  List,
  ArrowUpRight,
  X,
  Loader2,
} from "lucide-react";
import { useUser } from "@/components/AppLayout";
import { supabase } from "@/lib/supabase";
import { showError, showSuccess } from "@/lib/dialogUtils";
import {
  AgentSpreadsheetMeta,
  createDefaultWorkbookData,
} from "@/lib/spreadsheetTypes";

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

export default function SpreadsheetsPage() {
  const router = useRouter();
  const { user, mounted } = useUser();

  const [spreadsheets, setSpreadsheets] = useState<AgentSpreadsheetMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);

  // Rename modal state
  const [renamingSheet, setRenamingSheet] = useState<AgentSpreadsheetMeta | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  // Delete confirmation modal state
  const [deletingSheet, setDeletingSheet] = useState<AgentSpreadsheetMeta | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchSpreadsheets = useCallback(async (silent = false) => {
    if (!user?.uid) return;
    if (!silent) setLoading(true);
    try {
      const { data, error } = await supabase
        .from("agent_spreadsheets")
        .select("id, organization_id, user_id, title, sheet_count, version, created_at, updated_at")
        .eq("user_id", user.uid)
        .order("updated_at", { ascending: false });

      if (error) {
        console.error("[Spreadsheets] Fetch error:", error);
        if (!silent) {
          showError(error.message || "Failed to load spreadsheets.", "Error");
        }
        return;
      }

      setSpreadsheets((data as AgentSpreadsheetMeta[]) || []);
    } catch (err) {
      console.error("[Spreadsheets] Unexpected fetch error:", err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    if (mounted && user?.uid) {
      fetchSpreadsheets();
    }
  }, [mounted, user?.uid, fetchSpreadsheets]);

  // Live sync list when same agent creates/updates/deletes sheets in another tab
  useEffect(() => {
    if (!mounted || !user?.uid) return;

    const channel = supabase
      .channel(`agent-spreadsheets-list-${user.uid}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "agent_spreadsheets",
          filter: `user_id=eq.${user.uid}`,
        },
        () => {
          fetchSpreadsheets(true);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [mounted, user?.uid, fetchSpreadsheets]);

  const filteredSpreadsheets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return spreadsheets;
    return spreadsheets.filter((s) => s.title.toLowerCase().includes(q));
  }, [spreadsheets, searchQuery]);

  const handleCreateSpreadsheet = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user?.uid || creating) return;

    const cleanTitle = newTitle.trim() || "Untitled Spreadsheet";
    setCreating(true);
    try {
      const tempWorkbookId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `wb-${Date.now()}`;

      const initialWorkbook = createDefaultWorkbookData(tempWorkbookId, cleanTitle);

      const { data, error } = await supabase
        .from("agent_spreadsheets")
        .insert({
          organization_id: user.organization_id || null,
          user_id: user.uid,
          title: cleanTitle,
          workbook_data: initialWorkbook,
          sheet_count: 1,
          version: 1,
        })
        .select("id, organization_id, user_id, title, sheet_count, version, created_at, updated_at")
        .single();

      if (error || !data) {
        throw error || new Error("Could not create spreadsheet");
      }

      setShowCreateModal(false);
      setNewTitle("");
      router.push(`/spreadsheets/${data.id}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to create spreadsheet.";
      showError(msg, "Create Failed");
    } finally {
      setCreating(false);
    }
  };

  const handleOpenRename = (sheet: AgentSpreadsheetMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingSheet(sheet);
    setRenameTitle(sheet.title);
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingSheet || !user?.uid || savingRename) return;
    const cleanTitle = renameTitle.trim();
    if (!cleanTitle) return;

    setSavingRename(true);
    try {
      const { error } = await supabase
        .from("agent_spreadsheets")
        .update({ title: cleanTitle })
        .eq("id", renamingSheet.id)
        .eq("user_id", user.uid);

      if (error) throw error;

      setSpreadsheets((prev) =>
        prev.map((s) =>
          s.id === renamingSheet.id
            ? { ...s, title: cleanTitle, updated_at: new Date().toISOString() }
            : s
        )
      );
      setRenamingSheet(null);
      setRenameTitle("");
      showSuccess("Spreadsheet renamed.", "Updated", 2000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to rename spreadsheet.";
      showError(msg, "Rename Failed");
    } finally {
      setSavingRename(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingSheet || !user?.uid || deleting) return;
    setDeleting(true);
    try {
      const { error } = await supabase
        .from("agent_spreadsheets")
        .delete()
        .eq("id", deletingSheet.id)
        .eq("user_id", user.uid);

      if (error) throw error;

      setSpreadsheets((prev) => prev.filter((s) => s.id !== deletingSheet.id));
      setDeletingSheet(null);
      showSuccess("Spreadsheet deleted.", "Deleted", 2000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to delete spreadsheet.";
      showError(msg, "Delete Failed");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Head>
        <title>Spreadsheets | Rynxly</title>
      </Head>

      <div className="container mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-24 lg:pb-10 max-w-7xl">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div className="flex items-center gap-2.5">
            <div className="text-emerald-600 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <h1
              className="text-xl sm:text-2xl font-bold text-[#263238]"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              My Spreadsheets
            </h1>
          </div>

          <button
            type="button"
            onClick={() => {
              setNewTitle("");
              setShowCreateModal(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-sm font-semibold transition-all active:scale-[0.98] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Spreadsheet</span>
          </button>
        </div>

        {/* Toolbar: Search + View Switcher + Count */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search your spreadsheets..."
              className="w-full pl-10 pr-4 py-2 text-sm text-gray-800 bg-transparent border border-gray-200 rounded-xl focus:outline-none focus:border-[#4b33e8] transition-colors"
            />
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3">
            <span className="text-xs font-medium text-gray-500">
              {filteredSpreadsheets.length}{" "}
              {filteredSpreadsheets.length === 1 ? "spreadsheet" : "spreadsheets"}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`p-1.5 flex items-center justify-center bg-transparent border-0 shadow-none transition-colors cursor-pointer ${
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
                className={`p-1.5 flex items-center justify-center bg-transparent border-0 shadow-none transition-colors cursor-pointer ${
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
        ) : filteredSpreadsheets.length === 0 ? (
          <div className="bg-white border border-dashed border-gray-300 rounded-2xl py-16 px-6 text-center">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center mb-4">
              <FileSpreadsheet className="w-7 h-7" />
            </div>
            <h2
              className="text-base sm:text-lg font-bold text-[#263238] mb-1"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              {searchQuery ? "No matching spreadsheets" : "No spreadsheets yet"}
            </h2>
            <p className="text-xs sm:text-sm text-[#787E9D] max-w-sm mx-auto mb-6">
              {searchQuery
                ? "Try a different search keyword or create a new spreadsheet."
                : "Create your first personal spreadsheet with formulas, multiple tabs, and live auto-save."}
            </p>
            {!searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setNewTitle("");
                  setShowCreateModal(true);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-sm font-semibold transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create Spreadsheet</span>
              </button>
            )}
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredSpreadsheets.map((sheet) => {
              const tabCount = sheet.sheet_count || 1;
              return (
                <div
                  key={sheet.id}
                  onClick={() => router.push(`/spreadsheets/${sheet.id}`)}
                  className="group bg-white border border-gray-200/90 hover:border-[#4b33e8]/50 rounded-xl overflow-hidden transition-all duration-200 hover:-translate-y-0.5 cursor-pointer flex flex-col"
                >
                  {/* Mini Spreadsheet Sheet Preview */}
                  <div className="relative h-[112px] bg-[#fafcfb] border-b border-gray-100 flex flex-col justify-between select-none overflow-hidden">
                    <div className="flex-1 flex flex-col">
                      {/* Column Headers A B C D */}
                      <div className="grid grid-cols-[20px_1fr_1fr_1fr] bg-[#f3f6f4] border-b border-gray-200/70 text-[9px] font-mono text-gray-400">
                        <div className="h-[18px] border-r border-gray-200/70" />
                        <div className="h-[18px] border-r border-gray-200/70 flex items-center justify-center">
                          A
                        </div>
                        <div className="h-[18px] border-r border-gray-200/70 flex items-center justify-center">
                          B
                        </div>
                        <div className="h-[18px] flex items-center justify-center">
                          C
                        </div>
                      </div>

                      {/* Mini Grid Rows */}
                      {[1, 2, 3].map((rowNum) => (
                        <div
                          key={rowNum}
                          className="grid grid-cols-[20px_1fr_1fr_1fr] flex-1 border-b border-gray-100 last:border-b-0"
                        >
                          <div className="bg-[#f8faf9] border-r border-gray-200/60 flex items-center justify-center text-[8.5px] font-mono text-gray-400">
                            {rowNum}
                          </div>
                          <div
                            className={`border-r border-gray-100 px-2 flex items-center transition-colors ${
                              rowNum === 1
                                ? "bg-emerald-50/40 group-hover:bg-emerald-50/80 ring-inset group-hover:ring-1 group-hover:ring-emerald-400/70"
                                : ""
                            }`}
                          >
                            <span
                              className={`h-1.5 rounded-full ${
                                rowNum === 1
                                  ? "w-10 bg-emerald-300/70"
                                  : rowNum === 2
                                  ? "w-12 bg-gray-200/80"
                                  : "w-8 bg-gray-200/70"
                              }`}
                            />
                          </div>
                          <div className="border-r border-gray-100 px-2 flex items-center">
                            <span
                              className={`h-1.5 rounded-full ${
                                rowNum === 1
                                  ? "w-9 bg-gray-300/60"
                                  : rowNum === 2
                                  ? "w-7 bg-gray-200/70"
                                  : "w-11 bg-gray-200/60"
                              }`}
                            />
                          </div>
                          <div className="px-2 flex items-center">
                            <span
                              className={`h-1.5 rounded-full ${
                                rowNum === 1
                                  ? "w-8 bg-gray-300/60"
                                  : rowNum === 2
                                  ? "w-10 bg-indigo-200/70"
                                  : "w-6 bg-gray-200/60"
                              }`}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Mini Bottom Sheet Tab Bar */}
                    <div className="h-[22px] bg-[#f4f6f5] border-t border-gray-200/70 px-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="px-2 py-0.5 bg-white border-t-2 border-t-emerald-500 border-x border-gray-200/70 rounded-t text-[9px] font-medium text-gray-600 leading-none">
                          Sheet1
                        </span>
                        {tabCount > 1 && (
                          <span className="text-[9px] font-medium text-gray-400 px-1">
                            +{tabCount - 1}
                          </span>
                        )}
                      </div>
                      <ArrowUpRight className="w-3.5 h-3.5 text-[#4b33e8] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                    </div>
                  </div>

                  {/* Clean Card Footer */}
                  <div className="px-3.5 py-3 flex items-start justify-between gap-2 bg-white">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="mt-0.5 text-emerald-600 flex items-center justify-center shrink-0">
                        <FileSpreadsheet className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3
                          className="text-[13.5px] font-semibold text-[#263238] group-hover:text-[#4b33e8] transition-colors truncate"
                          style={{ fontFamily: "'Poppins', sans-serif" }}
                          title={sheet.title}
                        >
                          {sheet.title}
                        </h3>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-gray-400">
                          <span>
                            {tabCount} {tabCount === 1 ? "sheet" : "sheets"}
                          </span>
                          <span>·</span>
                          <span className="truncate">{formatRelativeTime(sheet.updated_at)}</span>
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0 pt-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={(e) => handleOpenRename(sheet, e)}
                        className="p-1 flex items-center justify-center bg-transparent border-0 shadow-none text-gray-400 hover:text-[#4b33e8] transition-colors cursor-pointer"
                        title="Rename"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeletingSheet(sheet);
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
                      Name
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      Sheets
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      Last Updated
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredSpreadsheets.map((sheet) => (
                    <tr
                      key={sheet.id}
                      onClick={() => router.push(`/spreadsheets/${sheet.id}`)}
                      className="group hover:bg-indigo-50/40 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="text-emerald-600 flex items-center justify-center shrink-0">
                            <FileSpreadsheet className="w-5 h-5" />
                          </div>
                          <span className="text-sm font-semibold text-[#263238] group-hover:text-[#4b33e8] transition-colors">
                            {sheet.title}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-gray-600 font-medium">
                        {sheet.sheet_count || 1} {sheet.sheet_count === 1 ? "tab" : "tabs"}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-gray-500">
                        {formatRelativeTime(sheet.updated_at)}
                      </td>
                      <td
                        className="px-5 py-3.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => router.push(`/spreadsheets/${sheet.id}`)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-[#4b33e8] hover:bg-indigo-50 transition-colors cursor-pointer"
                            title="Open"
                          >
                            <ArrowUpRight className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleOpenRename(sheet, e)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-[#4b33e8] hover:bg-indigo-50 transition-colors cursor-pointer"
                            title="Rename"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingSheet(sheet)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Create Spreadsheet Modal */}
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
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <h2
                  className="text-base font-bold text-[#263238]"
                  style={{ fontFamily: "'Poppins', sans-serif" }}
                >
                  New Spreadsheet
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !creating && setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSpreadsheet} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                  Spreadsheet Name
                </label>
                <input
                  type="text"
                  autoFocus
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Daily Call Tracker"
                  maxLength={120}
                  className="w-full px-3.5 py-2.5 text-sm text-gray-800 border border-gray-200 rounded-xl focus:outline-none focus:border-[#4b33e8]"
                />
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
                  <span>Create & Open</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Modal */}
      {renamingSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !savingRename && setRenamingSheet(null)}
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
                Rename Spreadsheet
              </h2>
              <button
                type="button"
                onClick={() => !savingRename && setRenamingSheet(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmRename} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                  New Name
                </label>
                <input
                  type="text"
                  autoFocus
                  value={renameTitle}
                  onChange={(e) => setRenameTitle(e.target.value)}
                  maxLength={120}
                  className="w-full px-3.5 py-2.5 text-sm text-gray-800 border border-gray-200 rounded-xl focus:outline-none focus:border-[#4b33e8]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingRename}
                  onClick={() => setRenamingSheet(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRename || !renameTitle.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#4b33e8] hover:bg-[#3b25c9] text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {savingRename && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Name</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !deleting && setDeletingSheet(null)}
        >
          <div
            className="bg-white rounded-2xl border border-gray-200 w-full max-w-sm p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              className="text-base font-bold text-[#263238] mb-2"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              Delete Spreadsheet?
            </h2>
            <p className="text-xs sm:text-sm text-gray-600 mb-5 leading-relaxed">
              Are you sure you want to permanently delete{" "}
              <span className="font-semibold text-gray-900">{deletingSheet.title}</span>?
              This action cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeletingSheet(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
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
