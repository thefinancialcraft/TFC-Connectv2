"use client";

import React, { useEffect, useRef } from "react";
import { PhoneCall } from "lucide-react";
import {
  IRibbonService,
  UniverSheetsCorePreset,
} from "@univerjs/preset-sheets-core";
import UniverPresetSheetsCoreEnUS from "@univerjs/preset-sheets-core/locales/en-US";
import {
  CommandType,
  createUniver,
  LocaleService,
  LocaleType,
  mergeLocales,
  type IDisposable,
  type IWorkbookData,
} from "@univerjs/presets";
import "@univerjs/preset-sheets-core/lib/index.css";
import {
  CallCellMeta,
  colIndexToLetters,
  DEFAULT_A1_HINT_TEXT,
  maskSensitiveNumericValue,
  RibbonTabItem,
  sanitizeWorkbookSnapshot,
  UniverSheetEditorHandle,
} from "@/lib/spreadsheetTypes";

interface CallPopupExtraProps {
  callMeta: CallCellMeta;
  disabled?: boolean;
  onHoverStart: () => void;
  onHoverEnd: () => void;
  onCall: (meta: CallCellMeta) => void;
}

interface UniverCanvasPopupProps {
  popup?: {
    extraProps?: CallPopupExtraProps;
  };
  extraProps?: CallPopupExtraProps;
}

function TfcCellCallPopup(props: UniverCanvasPopupProps) {
  const extra = props.popup?.extraProps ?? props.extraProps;
  if (!extra?.callMeta) return null;

  return (
    <div
      onMouseEnter={extra.onHoverStart}
      onMouseLeave={extra.onHoverEnd}
      className="pl-1"
    >
      <button
        type="button"
        disabled={extra.disabled}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (extra.disabled) return;
          extra.onCall(extra.callMeta);
        }}
        title={
          extra.disabled
            ? "Finish active call first"
            : `Call ${extra.callMeta.customerName} (${extra.callMeta.maskedPhone})`
        }
        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
          extra.disabled
            ? "bg-gray-300 text-gray-500 cursor-not-allowed"
            : "bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
        }`}
      >
        <PhoneCall className="w-3 h-3 shrink-0" />
        <span>Call</span>
      </button>
    </div>
  );
}

function isSheetCellDataEmpty(
  cellData: Record<string, Record<string, { v?: unknown; p?: unknown; f?: unknown }>> | undefined
): boolean {
  if (!cellData || typeof cellData !== "object") return true;
  for (const rowObj of Object.values(cellData)) {
    if (!rowObj || typeof rowObj !== "object") continue;
    for (const cell of Object.values(rowObj)) {
      if (!cell || typeof cell !== "object") continue;
      if (cell.v !== undefined && cell.v !== null && String(cell.v) !== "") return false;
      if (cell.f !== undefined && cell.f !== null && String(cell.f) !== "") return false;
      if (cell.p !== undefined && cell.p !== null) return false;
    }
  }
  return true;
}

export interface UniverSheetEditorProps {
  spreadsheetId: string;
  title: string;
  initialWorkbookData: Record<string, unknown>;
  externalReloadNonce: number;
  activeRibbonTab?: string;
  onRibbonTabsChange?: (tabs: RibbonTabItem[], activeTab: string) => void;
  onEditorReady?: (handle: UniverSheetEditorHandle | null) => void;
  onCallCustomer?: (meta: CallCellMeta) => void;
  isCallDisabled?: boolean;
  onDirty: () => void;
  onSaveSnapshot: (snapshot: Record<string, unknown>) => Promise<void> | void;
}

export default function UniverSheetEditor({
  spreadsheetId,
  title,
  initialWorkbookData,
  externalReloadNonce,
  activeRibbonTab,
  onRibbonTabsChange,
  onEditorReady,
  onCallCustomer,
  isCallDisabled = false,
  onDirty,
  onSaveSnapshot,
}: UniverSheetEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const ribbonServiceRef = useRef<IRibbonService | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDirtyRef = useRef(false);
  const isHydratingRef = useRef(true);
  const onDirtyRef = useRef(onDirty);
  const onSaveSnapshotRef = useRef(onSaveSnapshot);
  const onRibbonTabsChangeRef = useRef(onRibbonTabsChange);
  const onEditorReadyRef = useRef(onEditorReady);
  const onCallCustomerRef = useRef(onCallCustomer);
  const isCallDisabledRef = useRef(isCallDisabled);
  const initialDataRef = useRef(initialWorkbookData);
  const titleRef = useRef(title);

  useEffect(() => {
    onDirtyRef.current = onDirty;
  }, [onDirty]);

  useEffect(() => {
    onSaveSnapshotRef.current = onSaveSnapshot;
  }, [onSaveSnapshot]);

  useEffect(() => {
    onRibbonTabsChangeRef.current = onRibbonTabsChange;
  }, [onRibbonTabsChange]);

  useEffect(() => {
    onEditorReadyRef.current = onEditorReady;
  }, [onEditorReady]);

  useEffect(() => {
    onCallCustomerRef.current = onCallCustomer;
  }, [onCallCustomer]);

  useEffect(() => {
    isCallDisabledRef.current = isCallDisabled;
  }, [isCallDisabled]);

  useEffect(() => {
    if (activeRibbonTab && ribbonServiceRef.current) {
      ribbonServiceRef.current.setActivatedTab(activeRibbonTab);
    }
  }, [activeRibbonTab]);

  useEffect(() => {
    initialDataRef.current = initialWorkbookData;
  }, [initialWorkbookData]);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    isHydratingRef.current = true;
    isDirtyRef.current = false;

    const { univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US,
      locales: {
        [LocaleType.EN_US]: mergeLocales(UniverPresetSheetsCoreEnUS),
      },
      presets: [
        UniverSheetsCorePreset({
          container,
        }),
      ],
    });

    const rawData = initialDataRef.current || {};
    const hasSheets =
      rawData &&
      typeof rawData === "object" &&
      "sheets" in rawData &&
      rawData.sheets &&
      Object.keys(rawData.sheets as Record<string, unknown>).length > 0;

    const workbookPayload: Partial<IWorkbookData> = hasSheets
      ? ({
          ...(rawData as Partial<IWorkbookData>),
          id: (rawData as Partial<IWorkbookData>).id || spreadsheetId,
          name: titleRef.current || (rawData as Partial<IWorkbookData>).name || "Untitled Spreadsheet",
        } as Partial<IWorkbookData>)
      : {
          id: spreadsheetId,
          name: titleRef.current || "Untitled Spreadsheet",
          sheetOrder: ["sheet-1"],
          sheets: {
            "sheet-1": {
              id: "sheet-1",
              name: "Sheet1",
              rowCount: 200,
              columnCount: 26,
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

    // If an existing workbook's first sheet is completely blank, seed A1 with light grey "Try Ctrl + /"
    if (workbookPayload.sheets) {
      const sheetOrder = workbookPayload.sheetOrder;
      const firstSheetId =
        Array.isArray(sheetOrder) && sheetOrder.length > 0
          ? sheetOrder[0]
          : Object.keys(workbookPayload.sheets)[0];
      const firstSheet = firstSheetId ? workbookPayload.sheets[firstSheetId] : undefined;
      if (
        firstSheet &&
        isSheetCellDataEmpty(
          firstSheet.cellData as Record<
            string,
            Record<string, { v?: unknown; p?: unknown; f?: unknown }>
          >
        )
      ) {
        workbookPayload.sheets = {
          ...workbookPayload.sheets,
          [firstSheetId]: {
            ...firstSheet,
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
        };
      }
    }

    univerAPI.createWorkbook(workbookPayload);

    // Bridge Univer's ribbon tabs (Start / Formulas / View) to the custom top header
    let ribbonSub: { unsubscribe: () => void } | null = null;
    let activeTabSub: { unsubscribe: () => void } | null = null;
    try {
      const injector = univer.__getInjector();
      const ribbonService = injector.get(IRibbonService);
      const localeService = injector.get(LocaleService);
      ribbonServiceRef.current = ribbonService;

      let latestTabs: RibbonTabItem[] = [];
      let latestActive = "ribbon.start";

      ribbonSub = ribbonService.ribbon$.subscribe((groups) => {
        latestTabs = (groups || []).map((g) => ({
          key: g.key,
          label: localeService.t(g.title || g.key),
        }));
        onRibbonTabsChangeRef.current?.(latestTabs, latestActive);
      });

      activeTabSub = ribbonService.activatedTab$.subscribe((tabKey) => {
        latestActive = tabKey || "ribbon.start";
        onRibbonTabsChangeRef.current?.(latestTabs, latestActive);
      });
    } catch (err) {
      console.warn("[UniverSheetEditor] Could not attach ribbon bridge:", err);
    }

    // Allow Univer initial render/calculation commands to settle before enabling auto-save
    const hydrationTimer = setTimeout(() => {
      isHydratingRef.current = false;
    }, 400);

    const flushSaveNow = () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (!isDirtyRef.current) return;
      isDirtyRef.current = false;

      try {
        const activeWorkbook = univerAPI.getActiveWorkbook();
        if (!activeWorkbook) return;
        const snapshot = sanitizeWorkbookSnapshot(
          activeWorkbook.save() as unknown as Record<string, unknown>
        );
        if (snapshot) {
          onSaveSnapshotRef.current(snapshot);
        }
      } catch (err) {
        console.error("[UniverSheetEditor] Failed to capture workbook snapshot:", err);
      }
    };

    const scheduleSave = (delayMs = 550) => {
      isDirtyRef.current = true;
      onDirtyRef.current();
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        flushSaveNow();
      }, delayMs);
    };

    // Hover Call Button Popup management on masked phone cells
    let activePopupDisposable: IDisposable | null = null;
    let activePopupCellKey: string | null = null;
    let hidePopupTimer: ReturnType<typeof setTimeout> | null = null;
    let isPointerOnPopup = false;

    const disposeActivePopup = () => {
      if (hidePopupTimer) {
        clearTimeout(hidePopupTimer);
        hidePopupTimer = null;
      }
      if (activePopupDisposable) {
        try {
          activePopupDisposable.dispose();
        } catch {
          // ignore
        }
        activePopupDisposable = null;
      }
      activePopupCellKey = null;
      isPointerOnPopup = false;
    };

    const scheduleHidePopup = () => {
      if (hidePopupTimer) clearTimeout(hidePopupTimer);
      hidePopupTimer = setTimeout(() => {
        if (!isPointerOnPopup) {
          disposeActivePopup();
        }
      }, 220);
    };

    const pointerMoveDisposable = univerAPI.addEvent(
      univerAPI.Event.CellPointerMove,
      (params) => {
        const { worksheet, row, column } = params;
        if (!worksheet || row < 0 || column < 0) {
          if (activePopupDisposable && !isPointerOnPopup) {
            scheduleHidePopup();
          }
          return;
        }

        const cellKey = `${worksheet.getSheetId()}:${row}:${column}`;
        if (cellKey === activePopupCellKey) {
          if (hidePopupTimer) {
            clearTimeout(hidePopupTimer);
            hidePopupTimer = null;
          }
          return;
        }

        try {
          const cellRange = worksheet.getRange(row, column, 1, 1);
          const customMeta = cellRange.getCustomMetaData() as { tfcCallLink?: CallCellMeta } | null;
          const callMeta = customMeta?.tfcCallLink;

          if (callMeta && callMeta.customerId && callMeta.campaignId) {
            disposeActivePopup();
            const popup = cellRange.attachPopup({
              componentKey: TfcCellCallPopup as unknown as string,
              direction: "right",
              offset: [-2, 0],
              extraProps: {
                callMeta,
                disabled: isCallDisabledRef.current,
                onHoverStart: () => {
                  isPointerOnPopup = true;
                  if (hidePopupTimer) {
                    clearTimeout(hidePopupTimer);
                    hidePopupTimer = null;
                  }
                },
                onHoverEnd: () => {
                  isPointerOnPopup = false;
                  scheduleHidePopup();
                },
                onCall: (meta: CallCellMeta) => {
                  disposeActivePopup();
                  onCallCustomerRef.current?.(meta);
                },
              },
            });

            if (popup) {
              activePopupDisposable = popup;
              activePopupCellKey = cellKey;
            }
          } else if (activePopupDisposable && !isPointerOnPopup) {
            scheduleHidePopup();
          }
        } catch {
          // ignore transient coordinate lookup issues
        }
      }
    );

    const scrollDisposable = univerAPI.addEvent(univerAPI.Event.Scroll, () => {
      if (activePopupDisposable) {
        disposeActivePopup();
      }
    });

    // Expose imperative handle to parent page for Ctrl+/ active cell capture & row auto-fill
    const handle: UniverSheetEditorHandle = {
      getActiveCell: () => {
        try {
          const activeWorkbook = univerAPI.getActiveWorkbook();
          const activeSheet = activeWorkbook?.getActiveSheet();
          const activeRange = activeSheet?.getActiveRange();
          if (activeRange) {
            const row = activeRange.getRow();
            const col = activeRange.getColumn();
            return {
              row,
              col,
              a1: `${colIndexToLetters(col)}${row + 1}`,
            };
          }
        } catch (err) {
          console.warn("[UniverSheetEditor] Could not read active cell:", err);
        }
        return { row: 0, col: 0, a1: "A1" };
      },

      insertLeadRow: ({ startRow, startCol, includeHeaders, fields }) => {
        if (!fields || fields.length === 0) return false;
        try {
          const activeWorkbook = univerAPI.getActiveWorkbook();
          const activeSheet = activeWorkbook?.getActiveSheet();
          if (!activeSheet) return false;

          const neededCols = startCol + fields.length;
          const maxCols = activeSheet.getMaxColumns();
          if (neededCols > maxCols) {
            activeSheet.insertColumnsAfter(maxCols - 1, neededCols - maxCols);
          }

          let headerRow: number | null = null;
          let valueRow = startRow;

          if (includeHeaders) {
            if (startRow === 0) {
              headerRow = 0;
              valueRow = 1;
            } else {
              headerRow = startRow - 1;
              valueRow = startRow;
            }
          }

          const neededRows = valueRow + 1;
          const maxRows = activeSheet.getMaxRows();
          if (neededRows > maxRows) {
            activeSheet.insertRowsAfter(maxRows - 1, neededRows - maxRows);
          }

          if (headerRow !== null) {
            const headerRange = activeSheet.getRange(headerRow, startCol, 1, fields.length);
            headerRange.setValues([fields.map((f) => f.label)]);
            headerRange.setFontWeight("bold");
            headerRange.setFontStyle("normal");
            headerRange.setFontColor("#111827");
          }

          const valueRange = activeSheet.getRange(valueRow, startCol, 1, fields.length);
          valueRange.setValues([fields.map((f) => f.value)]);
          valueRange.setFontStyle("normal");
          valueRange.setFontColor("#1F2937");

          // Attach persistent call metadata to masked phone cell(s)
          fields.forEach((field, idx) => {
            if (field.callMeta) {
              const phoneCellRange = activeSheet.getRange(valueRow, startCol + idx, 1, 1);
              phoneCellRange.setCustomMetaData({ tfcCallLink: field.callMeta });
              phoneCellRange.setFontColor("#059669");
            }
          });

          scheduleSave(350);
          return true;
        } catch (err) {
          console.error("[UniverSheetEditor] Failed to insert lead columns:", err);
          return false;
        }
      },
    };

    onEditorReadyRef.current?.(handle);

    let isApplyingSecurityMask = false;

    const commandDisposable = univerAPI.addEvent(
      univerAPI.Event.CommandExecuted,
      (event) => {
        if (isHydratingRef.current) return;
        if (event.type !== CommandType.MUTATION) return;
        if (!event.id || !event.id.startsWith("sheet.mutation.")) return;

        // Live DLP masking: mask any 10–14 digit numeric cell value on edit or paste
        if (!isApplyingSecurityMask && event.id === "sheet.mutation.set-range-values") {
          const params = event.params as {
            subUnitId?: string;
            cellValue?: Record<
              string,
              Record<
                string,
                {
                  v?: unknown;
                  f?: unknown;
                  p?: { body?: { dataStream?: string } };
                } | null
              >
            >;
          } | null;

          const cellMatrix = params?.cellValue;
          if (cellMatrix && typeof cellMatrix === "object") {
            const cellsToMask: Array<{ row: number; col: number; maskedValue: string }> = [];

            for (const [rKey, rowMap] of Object.entries(cellMatrix)) {
              const rowIdx = Number(rKey);
              if (!Number.isInteger(rowIdx) || !rowMap || typeof rowMap !== "object") continue;

              for (const [cKey, cell] of Object.entries(rowMap)) {
                const colIdx = Number(cKey);
                if (!Number.isInteger(colIdx) || !cell || typeof cell !== "object" || cell.f) {
                  continue;
                }

                let masked = maskSensitiveNumericValue(cell.v);
                if (masked === null && typeof cell.p?.body?.dataStream === "string") {
                  const cleanRich = cell.p.body.dataStream.replace(/[\r\n]+$/, "");
                  masked = maskSensitiveNumericValue(cleanRich);
                }

                if (masked !== null) {
                  cellsToMask.push({ row: rowIdx, col: colIdx, maskedValue: masked });
                }
              }
            }

            if (cellsToMask.length > 0) {
              const targetSubUnitId = params?.subUnitId;
              queueMicrotask(() => {
                try {
                  isApplyingSecurityMask = true;
                  const activeWorkbook = univerAPI.getActiveWorkbook();
                  const targetSheet = targetSubUnitId
                    ? activeWorkbook?.getSheetBySheetId(targetSubUnitId)
                    : activeWorkbook?.getActiveSheet();

                  if (targetSheet) {
                    for (const item of cellsToMask) {
                      targetSheet.getRange(item.row, item.col, 1, 1).setValue(item.maskedValue);
                    }
                  }
                } catch (err) {
                  console.error("[UniverSheetEditor] Failed to mask sensitive cell value:", err);
                } finally {
                  isApplyingSecurityMask = false;
                }
              });
            }
          }
        }

        scheduleSave(550);
      }
    );

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushSaveNow();
      }
    };

    const handleBeforeUnload = () => {
      flushSaveNow();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      clearTimeout(hydrationTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      disposeActivePopup();
      onEditorReadyRef.current?.(null);
      flushSaveNow();
      pointerMoveDisposable.dispose();
      scrollDisposable.dispose();
      ribbonSub?.unsubscribe();
      activeTabSub?.unsubscribe();
      ribbonServiceRef.current = null;
      commandDisposable.dispose();
      univer.dispose();
    };
  }, [spreadsheetId, externalReloadNonce]);

  return (
    <div className="univer-custom-ribbon-host w-full h-full relative bg-white">
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}
