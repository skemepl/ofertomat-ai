import React, { useMemo, useState } from 'react';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  Percent,
  RotateCcw,
  Search,
  ShoppingCart,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AvailabilityStatus,
  ComparisonMatrixPayload,
  MarginType,
  MatrixCell,
  MatrixRow,
} from '../types';
import { exportMatrixToExcelClient } from '../lib/excelExport';
import {
  formatCurrency,
  formatPln,
  formatUnit,
  getAvailabilityMeta,
  round2,
} from '../lib/formatters';

interface ComparisonMatrixProps {
  matrix: ComparisonMatrixPayload;
  onCellUpdate: (
    canonicalProductId: string,
    offerId: string,
    itemId: string,
    patch: {
      cenaNettoJednPln: number;
      dostepnosc: AvailabilityStatus;
      czasDostawyDni: number | null;
    }
  ) => Promise<void> | void;
  onExportPdf: (config: {
    marginType: MarginType;
    marginValue: number;
    selectedOverrides: Record<string, string>;
  }) => Promise<void> | void;
}

interface EditingCellState {
  canonicalProductId: string;
  offerId: string;
  offerItemId: string;
  priceInput: string;
  availability: AvailabilityStatus;
  leadTimeInput: string;
}

const columnHelper = createColumnHelper<MatrixRow>();

export const ComparisonMatrix: React.FC<ComparisonMatrixProps> = ({
  matrix,
  onCellUpdate,
  onExportPdf,
}) => {
  // Stan wyboru dostawcy dla każdej pozycji (domyślnie: Optymalny Koszyk / Split Order)
  const [selections, setSelections] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const row of matrix.rows) {
      const target = row.selectedOfferId ?? row.lowestOfferId;
      if (target) initial[row.canonicalProductId] = target;
    }
    return initial;
  });

  // Tryb wyboru: 'SPLIT_ORDER' (Optymalny Koszyk) | 'SINGLE_SUPPLIER' | 'CUSTOM'
  const [selectionMode, setSelectionMode] = useState<'SPLIT_ORDER' | 'SINGLE_SUPPLIER' | 'CUSTOM'>(
    'SPLIT_ORDER'
  );

  // Kalkulator marży na żywo (globalny + opcjonalne nadpisania per pozycja)
  const [marginType, setMarginType] = useState<MarginType>(matrix.project.defaultMarginType);
  const [marginValue, setMarginValue] = useState<number>(matrix.project.defaultMarginValue);
  const [rowMargins, setRowMargins] = useState<
    Record<string, { type: MarginType; value: number }>
  >({});

  // Wyszukiwanie, sortowanie i edycja inline
  const [globalFilter, setGlobalFilter] = useState('');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [editingCell, setEditingCell] = useState<EditingCellState | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Przełącznik trybu "Optymalny Koszyk" (Split Order)
  const activateOptimalBasket = () => {
    const next: Record<string, string> = {};
    for (const row of matrix.rows) {
      if (row.lowestOfferId) {
        next[row.canonicalProductId] = row.lowestOfferId;
      }
    }
    setSelections(next);
    setSelectionMode('SPLIT_ORDER');
  };

  // Wybór jednego dostawcy dla wszystkich dostępnych pozycji
  const selectEntireSupplier = (offerId: string) => {
    const next: Record<string, string> = {};
    for (const row of matrix.rows) {
      if (row.cells[offerId]) {
        next[row.canonicalProductId] = offerId;
      } else if (row.lowestOfferId) {
        next[row.canonicalProductId] = row.lowestOfferId;
      }
    }
    setSelections(next);
    setSelectionMode('SINGLE_SUPPLIER');
  };

  // Ręczny wybór pojedynczej komórki
  const handleSelectCell = (canonicalProductId: string, offerId: string) => {
    setSelections((prev) => ({ ...prev, [canonicalProductId]: offerId }));
    setSelectionMode('CUSTOM');
  };

  // Kalkulacje finansowe na żywo (Koszt zakupu, Oszczędności, Cena sprzedaży, Zysk/Marża)
  const liveFinancials = useMemo(() => {
    let selectedBuyNetPln = 0;
    let highestTotalNetPln = 0;
    let averageTotalNetPln = 0;
    let totalSellNetPln = 0;
    let totalSellGrossPln = 0;

    const splitBySupplier: Record<string, { supplierName: string; itemsCount: number; totalNetPln: number }> =
      {};

    for (const row of matrix.rows) {
      const offerId = selections[row.canonicalProductId] ?? row.lowestOfferId;
      const cell = offerId ? row.cells[offerId] : undefined;
      const activeMargin = rowMargins[row.canonicalProductId] ?? {
        type: marginType,
        value: marginValue,
      };

      const buyUnit = cell?.cenaNettoJednPln ?? 0;
      const buyLine = buyUnit * row.referenceQuantity;
      const sellUnit =
        activeMargin.type === 'FIXED_PLN'
          ? round2(buyUnit + activeMargin.value)
          : round2(buyUnit * (1 + activeMargin.value / 100));
      const sellLineNet = sellUnit * row.referenceQuantity;
      const vatRate = cell?.stawkaVat ?? 23;
      const sellLineGross = sellLineNet * (1 + vatRate / 100);

      selectedBuyNetPln += buyLine;
      totalSellNetPln += sellLineNet;
      totalSellGrossPln += sellLineGross;

      if (row.highestPricePln !== null) {
        highestTotalNetPln += row.highestPricePln * row.referenceQuantity;
      }
      if (row.averagePricePln !== null) {
        averageTotalNetPln += row.averagePricePln * row.referenceQuantity;
      }

      if (offerId && cell) {
        const sup = matrix.suppliers.find((s) => s.offerId === offerId);
        if (!splitBySupplier[offerId]) {
          splitBySupplier[offerId] = {
            supplierName: sup?.supplierName ?? 'Dostawca',
            itemsCount: 0,
            totalNetPln: 0,
          };
        }
        splitBySupplier[offerId].itemsCount += 1;
        splitBySupplier[offerId].totalNetPln = round2(
          splitBySupplier[offerId].totalNetPln + buyLine
        );
      }
    }

    selectedBuyNetPln = round2(selectedBuyNetPln);
    highestTotalNetPln = round2(highestTotalNetPln);
    averageTotalNetPln = round2(averageTotalNetPln);
    totalSellNetPln = round2(totalSellNetPln);
    totalSellGrossPln = round2(totalSellGrossPln);

    const savingsVsHighestPln = round2(Math.max(0, highestTotalNetPln - selectedBuyNetPln));
    const savingsVsHighestPct =
      highestTotalNetPln > 0 ? round2((savingsVsHighestPln / highestTotalNetPln) * 100) : 0;

    const savingsVsAveragePln = round2(Math.max(0, averageTotalNetPln - selectedBuyNetPln));
    const savingsVsAveragePct =
      averageTotalNetPln > 0 ? round2((savingsVsAveragePln / averageTotalNetPln) * 100) : 0;

    const totalProfitPln = round2(totalSellNetPln - selectedBuyNetPln);
    const effectiveMarginPct =
      totalSellNetPln > 0 ? round2((totalProfitPln / totalSellNetPln) * 100) : 0;

    return {
      selectedBuyNetPln,
      highestTotalNetPln,
      averageTotalNetPln,
      savingsVsHighestPln,
      savingsVsHighestPct,
      savingsVsAveragePln,
      savingsVsAveragePct,
      totalSellNetPln,
      totalSellGrossPln,
      totalProfitPln,
      effectiveMarginPct,
      splitBreakdown: Object.values(splitBySupplier),
    };
  }, [matrix.rows, matrix.suppliers, selections, marginType, marginValue, rowMargins]);

  // Filtrowanie wierszy (np. tylko pozycje z alertami)
  const filteredRows = useMemo(() => {
    if (!onlyAlerts) return matrix.rows;
    return matrix.rows.filter((row) =>
      Object.values(row.cells).some(
        (c) =>
          c.wymagaWeryfikacji ||
          c.dostepnosc === 'OUT_OF_STOCK' ||
          c.dostepnosc === 'ON_ORDER' ||
          c.isLongLeadTime
      )
    );
  }, [matrix.rows, onlyAlerts]);

  const startInlineEdit = (row: MatrixRow, cell: MatrixCell, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingCell({
      canonicalProductId: row.canonicalProductId,
      offerId: cell.offerId,
      offerItemId: cell.offerItemId,
      priceInput: String(cell.cenaNettoJednPln),
      availability: cell.dostepnosc,
      leadTimeInput: cell.czasDostawyDni !== null ? String(cell.czasDostawyDni) : '',
    });
  };

  const commitInlineEdit = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!editingCell) return;
    const parsedPrice = Number(editingCell.priceInput.replace(',', '.'));
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) return;

    const parsedLead = editingCell.leadTimeInput.trim()
      ? Number(editingCell.leadTimeInput)
      : null;

    await onCellUpdate(
      editingCell.canonicalProductId,
      editingCell.offerId,
      editingCell.offerItemId,
      {
        cenaNettoJednPln: round2(parsedPrice),
        dostepnosc: editingCell.availability,
        czasDostawyDni: parsedLead !== null && Number.isFinite(parsedLead) ? parsedLead : null,
      }
    );
    setEditingCell(null);
  };

  // Definicja kolumn TanStack Table
  const columns = useMemo(() => {
    const productCol = columnHelper.accessor('nazwaZnormalizowana', {
      id: 'product',
      header: ({ column }) => (
        <button
          type="button"
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className="flex items-center gap-1.5 text-left font-semibold text-slate-700 hover:text-slate-900"
        >
          <span>Pozycja znormalizowana / SKU</span>
          <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
        </button>
      ),
      cell: ({ row }) => {
        const item = row.original;
        const histDelta = item.historicalPriceDeltaPct;
        return (
          <div className="min-w-[260px] max-w-[320px] space-y-1">
            <div className="font-semibold text-slate-900 leading-snug">
              {item.nazwaZnormalizowana}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {item.kodProducentaSku && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                  SKU: {item.kodProducentaSku}
                </span>
              )}
              <span className="rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-700">
                {item.referenceQuantity} {formatUnit(item.jednostka)}
              </span>
              {item.historicalAvgPricePln !== null && histDelta !== null && (
                <span
                  title={`Średnia cena zakupu z ostatnich miesięcy: ${formatPln(item.historicalAvgPricePln)}`}
                  className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium ${
                    histDelta > 3
                      ? 'bg-rose-50 text-rose-700'
                      : histDelta < -1
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <History className="h-3 w-3" />
                  {histDelta > 0 ? `+${histDelta}%` : `${histDelta}%`} vs hist.
                </span>
              )}
            </div>
          </div>
        );
      },
    });

    const supplierCols = matrix.suppliers.map((sup) =>
      columnHelper.display({
        id: `sup_${sup.offerId}`,
        header: () => (
          <div className="min-w-[200px] space-y-1 text-left">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 truncate" title={sup.supplierName}>
                {sup.supplierName}
              </span>
              <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                {sup.sourceType === 'EMAIL_TEXT' ? 'MAIL' : sup.sourceType}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              {sup.currency !== 'PLN' && (
                <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                  {sup.currency} • NBP {sup.exchangeRateToPln.toFixed(4)}
                </span>
              )}
              {sup.leadTimeDays !== null && (
                <span className="inline-flex items-center gap-0.5">
                  <Clock className="h-3 w-3" /> {sup.leadTimeDays} dni
                </span>
              )}
              <span>• {sup.coveredItemsCount}/{matrix.rows.length} poz.</span>
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-bold text-slate-800">
                {formatPln(sup.totalNetPln)}
              </span>
              <button
                type="button"
                onClick={() => selectEntireSupplier(sup.offerId)}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50"
              >
                Wybierz całość
              </button>
            </div>
          </div>
        ),
        cell: ({ row }) => {
          const item = row.original;
          const cell = item.cells[sup.offerId];

          if (!cell) {
            return (
              <div className="flex h-full min-h-[76px] items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 text-xs text-slate-400">
                Brak w ofercie
              </div>
            );
          }

          const isSelected = selections[item.canonicalProductId] === sup.offerId;
          const isEditing =
            editingCell?.canonicalProductId === item.canonicalProductId &&
            editingCell?.offerId === sup.offerId;

          const availMeta = getAvailabilityMeta(cell.dostepnosc);

          // Tryb edycji inline komórki
          if (isEditing && editingCell) {
            return (
              <div
                onClick={(e) => e.stopPropagation()}
                className="space-y-2 rounded-lg border-2 border-blue-500 bg-white p-2.5 shadow-sm"
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-blue-700">
                  <span>Korekta ręczna (PLN netto)</span>
                  <button
                    type="button"
                    onClick={() => setEditingCell(null)}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  value={editingCell.priceInput}
                  onChange={(e) =>
                    setEditingCell({ ...editingCell, priceInput: e.target.value })
                  }
                  className="w-full rounded border border-slate-300 px-2 py-1 text-sm font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
                  autoFocus
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={editingCell.availability}
                    onChange={(e) =>
                      setEditingCell({
                        ...editingCell,
                        availability: e.target.value as AvailabilityStatus,
                      })
                    }
                    className="rounded border border-slate-300 px-1.5 py-1 text-[11px] text-slate-700"
                  >
                    <option value="IN_STOCK">Od ręki</option>
                    <option value="LOW_STOCK">Mała ilość</option>
                    <option value="ON_ORDER">Na zamówienie</option>
                    <option value="OUT_OF_STOCK">Brak</option>
                    <option value="UNKNOWN">Nieznana</option>
                  </select>
                  <input
                    type="number"
                    placeholder="Dni"
                    value={editingCell.leadTimeInput}
                    onChange={(e) =>
                      setEditingCell({ ...editingCell, leadTimeInput: e.target.value })
                    }
                    className="rounded border border-slate-300 px-1.5 py-1 text-[11px] text-slate-700"
                  />
                </div>
                <button
                  type="button"
                  onClick={commitInlineEdit}
                  className="flex w-full items-center justify-center gap-1 rounded bg-blue-600 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <Check className="h-3.5 w-3.5" /> Zapisz zmianę
                </button>
              </div>
            );
          }

          // Kolorystyka tła komórki (zielony dla najniższej ceny, alerty żółte/czerwone)
          let cardClasses =
            'group relative cursor-pointer rounded-lg border p-2.5 transition-all ';
          if (cell.dostepnosc === 'OUT_OF_STOCK') {
            cardClasses += isSelected
              ? 'border-rose-500 bg-rose-50 ring-2 ring-rose-500/30'
              : 'border-rose-200 bg-rose-50/70 hover:border-rose-300';
          } else if (cell.isLowestPrice) {
            cardClasses += isSelected
              ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500/30 shadow-sm'
              : 'border-emerald-300 bg-emerald-50/80 hover:border-emerald-400';
          } else if (cell.wymagaWeryfikacji) {
            cardClasses += isSelected
              ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-400/30'
              : 'border-amber-300 bg-amber-50/60 hover:border-amber-400';
          } else {
            cardClasses += isSelected
              ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50';
          }

          return (
            <div
              onClick={() => handleSelectCell(item.canonicalProductId, sup.offerId)}
              className={cardClasses}
            >
              {/* Górny pasek: cena netto PLN + znacznik wyboru + przycisk edycji inline */}
              <div className="flex items-start justify-between gap-1">
                <div>
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className={`text-sm font-bold ${
                        cell.isLowestPrice ? 'text-emerald-800' : 'text-slate-900'
                      }`}
                    >
                      {formatPln(cell.cenaNettoJednPln)}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      / {formatUnit(item.jednostka)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Razem: <strong className="text-slate-700">{formatPln(cell.wartoscNettoPln)}</strong>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Korekta ręczna komórki (inline edit)"
                    onClick={(e) => startInlineEdit(item, cell, e)}
                    className="rounded p-1 text-slate-400 opacity-0 transition hover:bg-white hover:text-blue-600 group-hover:opacity-100"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <div
                    className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 bg-white text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </div>
                </div>
              </div>

              {/* Oryginalna waluta lub przelicznik paczki */}
              <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
                {cell.isLowestPrice && (
                  <span className="rounded bg-emerald-600 px-1.5 py-0.5 font-semibold text-white">
                    NAJTANIEJ
                  </span>
                )}
                {!cell.isLowestPrice && cell.priceDiffFromLowestPct > 0 && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                    +{cell.priceDiffFromLowestPct}%
                  </span>
                )}
                {sup.currency !== 'PLN' && (
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                    {formatCurrency(cell.cenaNettoJedn, sup.currency)}
                  </span>
                )}
                {cell.przeliczonoZJednostki && cell.wspolczynnikPrzeliczenia && (
                  <span
                    title={`Przeliczono automatycznie z ${cell.przeliczonoZJednostki} (współczynnik: ${cell.wspolczynnikPrzeliczenia})`}
                    className="rounded bg-violet-50 px-1.5 py-0.5 font-medium text-violet-700"
                  >
                    z {cell.przeliczonoZJednostki} (×{cell.wspolczynnikPrzeliczenia})
                  </span>
                )}
              </div>

              {/* Status dostępności i termin dostawy */}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                    availMeta.tone === 'emerald'
                      ? 'bg-emerald-100/70 text-emerald-800'
                      : availMeta.tone === 'amber'
                        ? 'bg-amber-100 text-amber-800'
                        : availMeta.tone === 'red'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {availMeta.tone === 'red' || availMeta.tone === 'amber' ? (
                    <AlertTriangle className="h-3 w-3" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  {availMeta.label}
                </span>

                {cell.czasDostawyDni !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium ${
                      cell.isLongLeadTime
                        ? 'bg-amber-100 text-amber-900'
                        : 'text-slate-500'
                    }`}
                    title={
                      cell.isLongLeadTime
                        ? 'Znacznie dłuższy czas dostawy względem najszybszej oferty!'
                        : 'Deklarowany termin realizacji'
                    }
                  >
                    <Clock className="h-3 w-3" />
                    {cell.czasDostawyDni}d
                  </span>
                )}
              </div>

              {/* Ostrzeżenie parsowania lub oryginalna nazwa przy niższym dopasowaniu */}
              {cell.wymagaWeryfikacji && cell.uwagiParsowania && (
                <div className="mt-1.5 flex items-start gap-1 rounded bg-amber-100/80 px-1.5 py-1 text-[10px] leading-tight text-amber-900">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{cell.uwagiParsowania}</span>
                </div>
              )}

              {cell.reczniePoprawione && (
                <div className="mt-1 text-[10px] font-medium text-blue-600">
                  ✓ Skorygowano ręcznie
                </div>
              )}
            </div>
          );
        },
      })
    );

    const salesCol = columnHelper.display({
      id: 'clientQuote',
      header: () => (
        <div className="min-w-[180px] text-right">
          <div className="font-semibold text-slate-900">Wycena sprzedaży</div>
          <div className="text-[11px] font-normal text-slate-500">
            Marża: {marginType === 'PERCENT' ? `+${marginValue}%` : `+${formatPln(marginValue)}`}
          </div>
        </div>
      ),
      cell: ({ row }) => {
        const item = row.original;
        const selectedOfferId = selections[item.canonicalProductId] ?? item.lowestOfferId;
        const cell = selectedOfferId ? item.cells[selectedOfferId] : undefined;
        const customMargin = rowMargins[item.canonicalProductId];
        const activeMargin = customMargin ?? { type: marginType, value: marginValue };

        const buyUnit = cell?.cenaNettoJednPln ?? 0;
        const sellUnit =
          activeMargin.type === 'FIXED_PLN'
            ? round2(buyUnit + activeMargin.value)
            : round2(buyUnit * (1 + activeMargin.value / 100));
        const sellLine = round2(sellUnit * item.referenceQuantity);
        const profitLine = round2(sellLine - buyUnit * item.referenceQuantity);

        return (
          <div className="min-w-[180px] space-y-1 text-right">
            <div className="text-sm font-bold text-slate-900">{formatPln(sellUnit)}</div>
            <div className="text-xs font-semibold text-blue-700">
              Netto: {formatPln(sellLine)}
            </div>
            <div className="text-[11px] text-emerald-700">
              Zysk: +{formatPln(profitLine)}
            </div>
            <div className="flex items-center justify-end gap-1 pt-0.5">
              <span className="text-[10px] text-slate-400">Narzut:</span>
              <input
                type="number"
                step="0.5"
                value={activeMargin.value}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val >= 0) {
                    setRowMargins((prev) => ({
                      ...prev,
                      [item.canonicalProductId]: { type: activeMargin.type, value: val },
                    }));
                  }
                }}
                className="w-16 rounded border border-slate-200 px-1.5 py-0.5 text-right text-[11px] font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              />
              <span className="text-[10px] text-slate-500">
                {activeMargin.type === 'PERCENT' ? '%' : 'zł'}
              </span>
            </div>
          </div>
        );
      },
    });

    return [productCol, ...supplierCols, salesCol];
  }, [
    matrix.suppliers,
    matrix.rows.length,
    selections,
    editingCell,
    marginType,
    marginValue,
    rowMargins,
  ]);

  const table = useReactTable({
    data: filteredRows,
    columns,
    state: {
      globalFilter,
      sorting,
    },
    onGlobalFilterChange: setGlobalFilter,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const handleExcelExport = () => {
    exportMatrixToExcelClient({
      matrix,
      selections,
      marginType,
      marginValue,
      rowMargins,
    });
  };

  const handlePdfExportClick = async () => {
    setIsExportingPdf(true);
    try {
      await onExportPdf({
        marginType,
        marginValue,
        selectedOverrides: selections,
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Pasek KPI: Oszczędności, Optymalny Koszyk, Wycena Sprzedaży */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              Oszczędność (Split Order)
            </span>
            <TrendingDown className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-emerald-800">
            {formatPln(liveFinancials.savingsVsHighestPln)}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-emerald-700">
            <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold">
              -{liveFinancials.savingsVsHighestPct}% vs najdroższa
            </span>
            <span className="text-slate-500">
              (-{formatPln(liveFinancials.savingsVsAveragePln)} vs śr.)
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Koszt zakupu (Wybrany koszyk)
            </span>
            <ShoppingCart className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-slate-900">
            {formatPln(liveFinancials.selectedBuyNetPln)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Podział na <strong>{liveFinancials.splitBreakdown.length}</strong>{' '}
            {liveFinancials.splitBreakdown.length === 1 ? 'dostawcę' : 'dostawców'}
          </div>
        </div>

        <div className="rounded-xl border border-blue-200 bg-gradient-to-br from-blue-50/70 to-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-blue-700">
              Wycena sprzedaży (Klient)
            </span>
            <TrendingUp className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-blue-900">
            {formatPln(liveFinancials.totalSellNetPln)}
          </div>
          <div className="mt-1 text-xs text-slate-600">
            Brutto: <strong>{formatPln(liveFinancials.totalSellGrossPln)}</strong>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Twój zysk netto (Marża)
            </span>
            <Percent className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-slate-900">
            +{formatPln(liveFinancials.totalProfitPln)}
          </div>
          <div className="mt-1 text-xs text-emerald-700 font-medium">
            Efektywna marża sprzedaży: {liveFinancials.effectiveMarginPct}%
          </div>
        </div>
      </div>

      {/* 2. Pasek Narzędzi: Optymalny Koszyk + Kalkulator Marży na żywo + Eksport */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        {/* Lewa strona: Tryb Split Order + Filtry */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={activateOptimalBasket}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
              selectionMode === 'SPLIT_ORDER'
                ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700'
                : 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            Optymalny Koszyk (Split Order)
          </button>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              placeholder="Szukaj pozycji lub SKU..."
              className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setOnlyAlerts((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              onlyAlerts
                ? 'border-amber-500 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Tylko alerty ({matrix.summary.itemsNeedingReviewCount})
          </button>
        </div>

        {/* Środek / Prawa: Kalkulator marży na żywo + Przyciski eksportu */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
            <span className="text-xs font-semibold text-slate-600">Marża:</span>
            <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMarginType('PERCENT');
                  setRowMargins({});
                }}
                className={`rounded px-2 py-0.5 ${
                  marginType === 'PERCENT'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                %
              </button>
              <button
                type="button"
                onClick={() => {
                  setMarginType('FIXED_PLN');
                  setRowMargins({});
                }}
                className={`rounded px-2 py-0.5 ${
                  marginType === 'FIXED_PLN'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                PLN
              </button>
            </div>

            <input
              type="range"
              min={0}
              max={marginType === 'PERCENT' ? 50 : 100}
              step={marginType === 'PERCENT' ? 1 : 2}
              value={marginValue}
              onChange={(e) => {
                setMarginValue(Number(e.target.value));
                setRowMargins({});
              }}
              className="w-24 accent-blue-600"
            />

            <input
              type="number"
              min={0}
              step={0.5}
              value={marginValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0) {
                  setMarginValue(v);
                  setRowMargins({});
                }
              }}
              className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 text-right text-sm font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
            />
            {Object.keys(rowMargins).length > 0 && (
              <button
                type="button"
                title="Resetuj indywidualne marże pozycji"
                onClick={() => setRowMargins({})}
                className="text-slate-400 hover:text-slate-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleExcelExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-white px-3.5 py-2 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Eksport XLSX
          </button>

          <button
            type="button"
            onClick={handlePdfExportClick}
            disabled={isExportingPdf}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60"
          >
            <FileText className="h-4 w-4" />
            {isExportingPdf ? 'Generowanie...' : 'Oferta dla Klienta (PDF)'}
          </button>
        </div>
      </div>

      {/* 3. Podsumowanie podziału zamówienia (Split Order Breakdown) */}
      {liveFinancials.splitBreakdown.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-100/70 px-4 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <Layers className="h-3.5 w-3.5 text-blue-600" />
            Podział zamówienia:
          </span>
          {liveFinancials.splitBreakdown.map((part) => (
            <span
              key={part.supplierName}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 font-medium text-slate-700 shadow-sm"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span>{part.supplierName}</span>
              <span className="text-slate-400">({part.itemsCount} poz.)</span>
              <strong className="text-slate-900">{formatPln(part.totalNetPln)}</strong>
            </span>
          ))}
        </div>
      )}

      {/* 4. Interaktywna Tabela Porównawcza (TanStack Table) */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/90">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      className="border-r border-slate-200/70 px-3.5 py-3 align-top last:border-r-0"
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-200">
              {table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="py-12 text-center text-sm text-slate-500"
                  >
                    Brak pozycji spełniających kryteria wyszukiwania.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/50">
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className="border-r border-slate-100 px-3.5 py-3 align-top last:border-r-0"
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
