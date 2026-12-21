import { maskSensitiveNumericValue } from "./spreadsheetTypes";

export type BoardVisibility = "private" | "org";
export type BoardViewMode = "split" | "doc" | "canvas";

export interface WorkspaceBoardMeta {
  id: string;
  organization_id: string | null;
  user_id: string;
  parent_id: string | null;
  title: string;
  visibility: BoardVisibility;
  view_mode: BoardViewMode;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceBoardRecord extends WorkspaceBoardMeta {
  doc_content: unknown[];
  canvas_data: BoardCanvasPayload;
}

export interface BoardCanvasPayload {
  elements?: unknown[];
  appState?: Record<string, unknown>;
}

export interface BoardWorkspaceEditorProps {
  boardId: string;
  userId: string;
  initialDocContent: unknown[];
  initialCanvasData: BoardCanvasPayload;
  viewMode: BoardViewMode;
  readOnly: boolean;
  externalReloadNonce: number;
  onDirty: () => void;
  onSaveData: (payload: {
    doc_content: unknown[];
    canvas_data: BoardCanvasPayload;
  }) => Promise<void> | void;
}

/**
 * Recursively masks 10-14 digit numeric sequences inside BlockNote JSON blocks
 * so raw phone numbers are never stored in doc_content.
 */
export function sanitizeBlockNoteContent(blocks: unknown[]): unknown[] {
  if (!Array.isArray(blocks)) return [];

  const sanitizeNode = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(sanitizeNode);
    }
    if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(record)) {
        if (k === "text" && typeof v === "string") {
          const masked = maskSensitiveNumericValue(v);
          next[k] = masked !== null ? masked : v;
        } else {
          next[k] = sanitizeNode(v);
        }
      }
      return next;
    }
    return node;
  };

  return blocks.map(sanitizeNode);
}

/**
 * Masks 10-14 digit numeric sequences inside Excalidraw text elements before saving.
 */
export function sanitizeCanvasData(canvasData: BoardCanvasPayload): BoardCanvasPayload {
  const elements = Array.isArray(canvasData?.elements) ? canvasData.elements : [];
  const sanitizedElements = elements.map((el) => {
    if (!el || typeof el !== "object") return el;
    const item = el as Record<string, unknown>;
    if (typeof item.text === "string" || typeof item.originalText === "string") {
      const next = { ...item };
      if (typeof next.text === "string") {
        const masked = maskSensitiveNumericValue(next.text);
        if (masked !== null) next.text = masked;
      }
      if (typeof next.originalText === "string") {
        const maskedOrig = maskSensitiveNumericValue(next.originalText);
        if (maskedOrig !== null) next.originalText = maskedOrig;
      }
      return next;
    }
    return el;
  });

  // Only keep safe serializable appState properties (avoid storing non-serializable collaborators Map)
  const rawAppState = canvasData?.appState || {};
  const safeAppState: Record<string, unknown> = {};
  if (typeof rawAppState.viewBackgroundColor === "string") {
    safeAppState.viewBackgroundColor = rawAppState.viewBackgroundColor;
  }
  if (typeof rawAppState.gridSize === "number" || rawAppState.gridSize === null) {
    safeAppState.gridSize = rawAppState.gridSize;
  }

  return {
    elements: sanitizedElements,
    appState: safeAppState,
  };
}
