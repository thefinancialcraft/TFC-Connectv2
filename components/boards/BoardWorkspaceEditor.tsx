"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  UploadCloud,
  X,
} from "lucide-react";
import {
  BlockNoteSchema,
  createFileBlockConfig,
  defaultBlockSpecs,
  fileParse,
  type PartialBlock,
} from "@blocknote/core";
import {
  createReactBlockSpec,
  FileBlockWrapper,
  FileNameWithIcon,
  useCreateBlockNote,
  type ReactCustomBlockRenderProps,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { supabase } from "@/lib/supabase";
import { showError } from "@/lib/dialogUtils";
import {
  BoardCanvasPayload,
  BoardWorkspaceEditorProps,
  sanitizeBlockNoteContent,
  sanitizeCanvasData,
} from "@/lib/boardTypes";

type FileBlockConfigType = ReturnType<typeof createFileBlockConfig>;

function PdfAwareFileBlockRender(
  props: ReactCustomBlockRenderProps<FileBlockConfigType>
) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [pdfHeight, setPdfHeight] = useState(460);
  const [isResizing, setIsResizing] = useState(false);
  const resizeStartRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const displayUrl = props.block.props.url || "";
  const fileName = props.block.props.name || "Document.pdf";

  const isPdf =
    Boolean(displayUrl) &&
    (/\.pdf(\?|#|$)/i.test(displayUrl) || /\.pdf$/i.test(fileName));

  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isExpanded]);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!resizeStartRef.current) return;
      const deltaY = e.clientY - resizeStartRef.current.startY;
      const nextHeight = Math.max(
        180,
        Math.min(1100, Math.round(resizeStartRef.current.startHeight + deltaY))
      );
      setPdfHeight(nextHeight);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      resizeStartRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isResizing]);

  const handleStartResize = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    resizeStartRef.current = { startY: e.clientY, startHeight: pdfHeight };
    setIsResizing(true);
    document.body.style.cursor = "ns-resize";
    document.body.style.userSelect = "none";
  };

  const viewerSrc = `${displayUrl}#toolbar=0&navpanes=0&view=FitH`;

  return (
    <FileBlockWrapper {...props}>
      {isPdf ? (
        <>
          <div
            contentEditable={false}
            className="board-pdf-inline-card w-full rounded-xl border border-gray-200 bg-white overflow-hidden my-1"
          >
            <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                <span
                  className="text-xs font-semibold text-[#263238] truncate"
                  title={fileName}
                >
                  {fileName}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!isCollapsed && (
                  <div className="inline-flex items-center gap-1 mr-1">
                    <button
                      type="button"
                      onClick={() => setPdfHeight((h) => Math.max(180, h - 100))}
                      disabled={pdfHeight <= 180}
                      className="p-1 text-gray-500 hover:text-[#4b33e8] disabled:opacity-35 bg-transparent border-0 shadow-none cursor-pointer"
                      title="Decrease height"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[10px] font-mono text-gray-400 tabular-nums min-w-[38px] text-center">
                      {pdfHeight}px
                    </span>
                    <button
                      type="button"
                      onClick={() => setPdfHeight((h) => Math.min(1100, h + 100))}
                      disabled={pdfHeight >= 1100}
                      className="p-1 text-gray-500 hover:text-[#4b33e8] disabled:opacity-35 bg-transparent border-0 shadow-none cursor-pointer"
                      title="Increase height"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setIsCollapsed((prev) => !prev)}
                  className="p-1 text-gray-500 hover:text-[#4b33e8] bg-transparent border-0 shadow-none cursor-pointer"
                  title={isCollapsed ? "Show PDF preview" : "Collapse PDF preview"}
                >
                  {isCollapsed ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setIsExpanded(true)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-gray-500 hover:text-[#4b33e8] bg-transparent border-0 shadow-none cursor-pointer shrink-0"
                  title="Open full-page PDF view"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Expand</span>
                </button>
              </div>
            </div>

            {!isCollapsed && (
              <>
                <iframe
                  src={viewerSrc}
                  title={fileName}
                  className={`w-full block border-0 bg-gray-100 ${
                    isResizing ? "pointer-events-none" : ""
                  }`}
                  style={{ height: `${pdfHeight}px` }}
                />

                {/* Bottom Drag-to-Resize Handle */}
                <div
                  onMouseDown={handleStartResize}
                  title="Drag to resize PDF height"
                  className="h-3 bg-gray-50 hover:bg-indigo-50 border-t border-gray-200 cursor-ns-resize flex items-center justify-center transition-colors select-none"
                >
                  <div className="w-10 h-1 rounded-full bg-gray-300" />
                </div>
              </>
            )}
          </div>

          {isExpanded &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                className="fixed inset-0 z-[120] bg-white flex flex-col w-screen h-screen"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="h-[52px] shrink-0 px-4 bg-white border-b border-gray-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                    <span
                      className="text-sm font-semibold text-[#263238] truncate"
                      title={fileName}
                    >
                      {fileName}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsExpanded(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-600 hover:text-[#4b33e8] bg-transparent border-0 shadow-none cursor-pointer"
                      title="Exit full-page view (Esc)"
                    >
                      <Minimize2 className="w-4 h-4" />
                      <span>Minimize</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsExpanded(false)}
                      className="p-1.5 text-gray-400 hover:text-gray-700 bg-transparent border-0 shadow-none cursor-pointer"
                      title="Close (Esc)"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <iframe
                  src={viewerSrc}
                  title={`${fileName} (Full Page)`}
                  className="w-full flex-1 block border-0 bg-gray-100"
                />
              </div>,
              document.body
            )}
        </>
      ) : (
        <FileNameWithIcon {...props} />
      )}
    </FileBlockWrapper>
  );
}

const createPdfAwareFileBlock = createReactBlockSpec(createFileBlockConfig(), {
  parse: fileParse(),
  render: (props) => <PdfAwareFileBlockRender {...props} />,
});

const boardBlockNoteSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    file: createPdfAwareFileBlock(),
  },
});

function computeElementsSignature(elements: readonly unknown[]): string {
  if (!Array.isArray(elements) || elements.length === 0) return "0";
  let versionSum = 0;
  let nonceXor = 0;
  let activeCount = 0;
  for (const el of elements) {
    if (!el || typeof el !== "object") continue;
    const item = el as { version?: number; versionNonce?: number; isDeleted?: boolean };
    if (!item.isDeleted) activeCount += 1;
    versionSum += Number(item.version || 0);
    nonceXor ^= Number(item.versionNonce || 0);
  }
  return `${elements.length}:${activeCount}:${versionSum}:${nonceXor}`;
}

function InnerBoardWorkspaceEditor({
  boardId,
  userId,
  initialDocContent,
  initialCanvasData,
  viewMode,
  readOnly,
  onDirty,
  onSaveData,
}: Omit<BoardWorkspaceEditorProps, "externalReloadNonce">) {
  const [splitPercent, setSplitPercent] = useState(44);
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== "undefined" && window.innerWidth >= 768
  );
  const [isDraggingFileOverDoc, setIsDraggingFileOverDoc] = useState(false);
  const dragDepthRef = useRef(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isDraggingSplitRef = useRef(false);

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const initialBlocks = useMemo(() => {
    if (Array.isArray(initialDocContent) && initialDocContent.length > 0) {
      return initialDocContent as PartialBlock[];
    }
    return undefined;
  }, [initialDocContent]);

  const uploadBoardFile = useCallback(
    async (file: File): Promise<string> => {
      if (readOnly) {
        throw new Error("Board is read-only.");
      }

      const maxBytes = 15 * 1024 * 1024; // 15 MB
      if (file.size > maxBytes) {
        showError("File size must be 15 MB or less.", "Upload Limit");
        throw new Error("File exceeds 15 MB limit");
      }

      const activeUserId =
        userId || (await supabase.auth.getSession()).data.session?.user?.id;
      if (!activeUserId) {
        showError("Please sign in again to upload files.", "Upload Error");
        throw new Error("User not authenticated");
      }

      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const uniquePrefix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const filePath = `${activeUserId}/${boardId}/${uniquePrefix}-${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from("workspace-board-files")
        .upload(filePath, file, {
          contentType: file.type || "application/octet-stream",
          upsert: true,
        });

      if (uploadError) {
        console.error("[BoardWorkspaceEditor] Storage upload failed:", uploadError);
        showError(uploadError.message || "Failed to upload file.", "Upload Failed");
        throw uploadError;
      }

      const { data: urlData } = supabase.storage
        .from("workspace-board-files")
        .getPublicUrl(filePath);

      if (!urlData?.publicUrl) {
        throw new Error("Could not resolve uploaded file URL");
      }

      return urlData.publicUrl;
    },
    [boardId, userId, readOnly]
  );

  const editor = useCreateBlockNote({
    schema: boardBlockNoteSchema,
    initialContent: initialBlocks,
    uploadFile: uploadBoardFile,
  });

  const docRef = useRef<unknown[]>(
    Array.isArray(initialDocContent) ? initialDocContent : []
  );
  const initialCanvasElements = Array.isArray(initialCanvasData?.elements)
    ? initialCanvasData.elements
    : [];
  const canvasRef = useRef<BoardCanvasPayload>({
    elements: initialCanvasElements,
    appState: initialCanvasData?.appState || {},
  });
  const lastCanvasSigRef = useRef<string>(
    computeElementsSignature(initialCanvasElements)
  );

  const isDirtyRef = useRef(false);
  const isHydratingRef = useRef(true);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDirtyRef = useRef(onDirty);
  const onSaveDataRef = useRef(onSaveData);
  const readOnlyRef = useRef(readOnly);

  useEffect(() => {
    onDirtyRef.current = onDirty;
  }, [onDirty]);

  useEffect(() => {
    onSaveDataRef.current = onSaveData;
  }, [onSaveData]);

  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);

  const flushSaveNow = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!isDirtyRef.current || readOnlyRef.current) return;
    isDirtyRef.current = false;

    const cleanDoc = sanitizeBlockNoteContent(docRef.current);
    const cleanCanvas = sanitizeCanvasData(canvasRef.current);

    onSaveDataRef.current({
      doc_content: cleanDoc,
      canvas_data: cleanCanvas,
    });
  }, []);

  const scheduleSave = useCallback(
    (delayMs = 550) => {
      if (readOnlyRef.current || isHydratingRef.current) return;
      isDirtyRef.current = true;
      onDirtyRef.current();
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        flushSaveNow();
      }, delayMs);
    },
    [flushSaveNow]
  );

  useEffect(() => {
    const hydrateTimer = setTimeout(() => {
      isHydratingRef.current = false;
    }, 450);

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") flushSaveNow();
    };
    const handleBeforeUnload = () => {
      flushSaveNow();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      clearTimeout(hydrateTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      flushSaveNow();
    };
  }, [flushSaveNow]);

  // Nudge Excalidraw to recalculate dimensions whenever layout switches to split/canvas
  useEffect(() => {
    if (viewMode === "split" || viewMode === "canvas") {
      const t = setTimeout(() => {
        window.dispatchEvent(new Event("resize"));
      }, 60);
      return () => clearTimeout(t);
    }
  }, [viewMode, splitPercent]);

  // Draggable split divider handlers
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingSplitRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(24, Math.min(76, pct));
      setSplitPercent(clamped);
    };
    const handleMouseUp = () => {
      if (isDraggingSplitRef.current) {
        isDraggingSplitRef.current = false;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  const handleDocChange = () => {
    if (readOnlyRef.current || isHydratingRef.current) return;
    docRef.current = editor.document as unknown[];
    scheduleSave(550);
  };

  const handleCanvasChange = useCallback(
    (elements: readonly unknown[], appState: Record<string, unknown>) => {
      if (readOnlyRef.current || isHydratingRef.current) return;
      const sig = computeElementsSignature(elements);
      if (sig === lastCanvasSigRef.current) return;
      lastCanvasSigRef.current = sig;
      canvasRef.current = {
        elements: [...elements],
        appState: {
          viewBackgroundColor: appState?.viewBackgroundColor,
          gridSize: appState?.gridSize ?? null,
        },
      };
      scheduleSave(600);
    },
    [scheduleSave]
  );

  const initialExcalidrawData = useMemo(
    () => ({
      elements: (Array.isArray(initialCanvasData?.elements)
        ? initialCanvasData.elements
        : []) as never[],
      appState: {
        viewBackgroundColor:
          typeof initialCanvasData?.appState?.viewBackgroundColor === "string"
            ? initialCanvasData.appState.viewBackgroundColor
            : "#ffffff",
        ...(typeof initialCanvasData?.appState?.gridSize === "number"
          ? { gridSize: initialCanvasData.appState.gridSize }
          : {}),
      },
    }),
    [initialCanvasData]
  );

  const showDoc = viewMode === "doc" || viewMode === "split";
  const showCanvas = viewMode === "canvas" || viewMode === "split";

  return (
    <div
      ref={containerRef}
      className="flex flex-col md:flex-row w-full h-full min-h-0 overflow-hidden bg-white"
    >
      {/* Left Pane: Notion-style BlockNote Document Editor */}
      {showDoc && (
        <div
          style={viewMode === "split" && isDesktop ? { width: `${splitPercent}%` } : undefined}
          onDragEnter={(e) => {
            if (readOnly) return;
            if (Array.from(e.dataTransfer.types || []).includes("Files")) {
              dragDepthRef.current += 1;
              setIsDraggingFileOverDoc(true);
            }
          }}
          onDragOver={(e) => {
            if (readOnly) return;
            if (Array.from(e.dataTransfer.types || []).includes("Files")) {
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDragLeave={(e) => {
            if (readOnly) return;
            if (Array.from(e.dataTransfer.types || []).includes("Files")) {
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) {
                setIsDraggingFileOverDoc(false);
              }
            }
          }}
          onDrop={() => {
            dragDepthRef.current = 0;
            setIsDraggingFileOverDoc(false);
          }}
          className={`board-doc-pane relative h-full overflow-y-auto bg-white min-w-0 ${
            viewMode === "split"
              ? "w-full h-1/2 md:h-full border-b md:border-b-0 md:border-r border-gray-200 shrink-0"
              : "w-full flex-1"
          }`}
        >
          {isDraggingFileOverDoc && !readOnly && (
            <div className="pointer-events-none absolute inset-3 z-30 rounded-2xl border-2 border-dashed border-[#4b33e8] bg-indigo-50/85 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 text-[#4b33e8]">
              <UploadCloud className="w-8 h-8 animate-bounce" />
              <p className="text-sm font-bold">Drop file here to upload</p>
              <p className="text-xs text-indigo-600/80">Images, PDFs, audio, video &amp; documents (max 15 MB)</p>
            </div>
          )}
          <BlockNoteView
            editor={editor}
            editable={!readOnly}
            theme="light"
            onChange={handleDocChange}
          />
        </div>
      )}

      {/* Draggable Split Divider (Desktop only) */}
      {viewMode === "split" && (
        <div
          onMouseDown={() => {
            isDraggingSplitRef.current = true;
            document.body.style.cursor = "col-resize";
            document.body.style.userSelect = "none";
          }}
          title="Drag to resize"
          className="hidden md:flex w-1.5 bg-gray-100 hover:bg-[#4b33e8]/30 cursor-col-resize items-center justify-center shrink-0 transition-colors"
        >
          <div className="w-0.5 h-8 rounded-full bg-gray-300" />
        </div>
      )}

      {/* Right Pane: Eraser-style Infinite Excalidraw Canvas (Export Disabled) */}
      <div
        className={`board-canvas-pane min-w-0 min-h-0 relative ${
          showCanvas
            ? viewMode === "split"
              ? "flex-1 h-1/2 md:h-full"
              : "flex-1 w-full h-full"
            : "hidden"
        }`}
      >
        <Excalidraw
          initialData={initialExcalidrawData}
          theme="light"
          viewModeEnabled={readOnly}
          onChange={(elements, appState) =>
            handleCanvasChange(
              elements as readonly unknown[],
              appState as unknown as Record<string, unknown>
            )
          }
          UIOptions={{
            canvasActions: {
              export: false,
              saveAsImage: false,
              loadScene: false,
              saveToActiveFile: false,
              toggleTheme: false,
              clearCanvas: !readOnly,
            },
          }}
        />
      </div>
    </div>
  );
}

export default function BoardWorkspaceEditor(props: BoardWorkspaceEditorProps) {
  return (
    <InnerBoardWorkspaceEditor
      key={`${props.boardId}-${props.externalReloadNonce}`}
      boardId={props.boardId}
      userId={props.userId}
      initialDocContent={props.initialDocContent}
      initialCanvasData={props.initialCanvasData}
      viewMode={props.viewMode}
      readOnly={props.readOnly}
      onDirty={props.onDirty}
      onSaveData={props.onSaveData}
    />
  );
}
