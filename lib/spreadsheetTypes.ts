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
