export interface AgentSpreadsheetMeta {
  id: string;
  organization_id: string | null;
  user_id: string;
  title: string;
  sheet_count: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface AgentSpreadsheetRecord extends AgentSpreadsheetMeta {
  workbook_data: Record<string, unknown>;
}

export interface CallCellMeta {
  customerId: string;
  campaignId: string;
  customerName: string;
  maskedPhone: string;
}

export interface InsertFieldSpec {
  key: string;
  label: string;
  value: string;
  callMeta?: CallCellMeta;
}

export interface ActiveCellCoords {
  row: number;
  col: number;
  a1: string;
}

export interface RibbonTabItem {
  key: string;
  label: string;
}

export interface InsertLeadRowParams {
  startRow: number;
  startCol: number;
  includeHeaders: boolean;
  fields: InsertFieldSpec[];
}

export interface UniverSheetEditorHandle {
  getActiveCell: () => ActiveCellCoords;
  insertLeadRow: (params: InsertLeadRowParams) => boolean;
}

export function colIndexToLetters(colIndex: number): string {
  let n = colIndex + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || "A";
}

export const DEFAULT_A1_HINT_TEXT = "Try Ctrl + /";

function maskDigitSequence(digits: string): string {
  return `${digits.slice(0, 2)}${"*".repeat(Math.max(1, digits.length - 4))}${digits.slice(-2)}`;
}

/**
 * DLP security rule:
 * Masks numeric values with 10 to 14 digits (>= 10 and < 15) so only the
 * first 2 digits and last 2 digits remain visible, replacing middle digits with '*'.
 * Returns the masked string if masking is required, otherwise null.
 */
export function maskSensitiveNumericValue(raw: unknown): string | null {
  if (raw === null || raw === undefined || typeof raw === "boolean") {
    return null;
  }

  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) return null;
    const digits = String(Math.abs(raw));
    if (digits.length >= 10 && digits.length < 15) {
      return maskDigitSequence(digits);
    }
    return null;
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("=")) return null;

    // Pure numeric or phone-like formatted string (e.g. "+91 98765-43210", "98765 43210")
    if (/^[+\d\s().-]+$/.test(trimmed)) {
      const digits = trimmed.replace(/\D/g, "");
      if (digits.length >= 10 && digits.length < 15) {
        return maskDigitSequence(digits);
      }
      return null;
    }

    // Embedded 10–14 digit numeric sequence inside text (e.g. "Call 9876543210")
    const replaced = raw.replace(/(?<!\d)(\d{10,14})(?!\d)/g, (match) =>
      maskDigitSequence(match)
    );
    if (replaced !== raw) {
      return replaced;
    }
  }

  return null;
}

/**
 * Sanitizes a Univer workbook snapshot before persistence so no unmasked
 * 10–14 digit numeric values are saved to the database.
 */
export function sanitizeWorkbookSnapshot(
  snapshot: Record<string, unknown>
): Record<string, unknown> {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const sheets = (snapshot as { sheets?: Record<string, unknown> }).sheets;
  if (!sheets || typeof sheets !== "object") return snapshot;

  for (const sheetVal of Object.values(sheets)) {
    if (!sheetVal || typeof sheetVal !== "object") continue;
    const cellData = (sheetVal as { cellData?: Record<string, Record<string, Record<string, unknown>>> }).cellData;
    if (!cellData || typeof cellData !== "object") continue;

    for (const rowObj of Object.values(cellData)) {
      if (!rowObj || typeof rowObj !== "object") continue;
      for (const cell of Object.values(rowObj)) {
        if (!cell || typeof cell !== "object" || cell.f) continue;

        const maskedFromV = maskSensitiveNumericValue(cell.v);
        if (maskedFromV !== null) {
          cell.v = maskedFromV;
          cell.t = 1; // CellValueType.STRING
          if ("p" in cell) delete cell.p;
          continue;
        }

        const richStream = (cell.p as { body?: { dataStream?: string } } | undefined)?.body?.dataStream;
        if (typeof richStream === "string") {
          const cleanStream = richStream.replace(/[\r\n]+$/, "");
          const maskedFromRich = maskSensitiveNumericValue(cleanStream);
          if (maskedFromRich !== null) {
            cell.v = maskedFromRich;
            cell.t = 1;
            delete cell.p;
          }
        }
      }
    }
  }

  return snapshot;
}

export function createDefaultWorkbookData(workbookId: string, title: string): Record<string, unknown> {
  const sheetId = "sheet-1";
  return {
    id: workbookId,
    name: title || "Untitled Spreadsheet",
    appVersion: "3.0.0-alpha",
    locale: "enUS",
    styles: {},
    sheetOrder: [sheetId],
    sheets: {
      [sheetId]: {
        id: sheetId,
        name: "Sheet1",
        rowCount: 200,
        columnCount: 26,
        defaultRowHeight: 24,
        defaultColumnWidth: 110,
        cellData: {
          0: {
            0: {
              v: DEFAULT_A1_HINT_TEXT,
              s: {
                cl: { rgb: "#9CA3AF" },
                it: 1,
                ht: 2,
                vt: 2,
              },
            },
          },
        },
      },
    },
  };
}

export function countWorkbookSheets(workbookData: Record<string, unknown> | null | undefined): number {
  if (!workbookData || typeof workbookData !== "object") return 1;
  const sheetOrder = (workbookData as { sheetOrder?: unknown }).sheetOrder;
  if (Array.isArray(sheetOrder) && sheetOrder.length > 0) {
    return sheetOrder.length;
  }
  const sheets = (workbookData as { sheets?: unknown }).sheets;
  if (sheets && typeof sheets === "object") {
    const count = Object.keys(sheets as Record<string, unknown>).length;
    return count > 0 ? count : 1;
  }
  return 1;
}
