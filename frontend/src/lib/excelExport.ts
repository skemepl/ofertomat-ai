import * as XLSX from 'xlsx';
import type { ComparisonMatrixPayload, MarginType } from '../types';
import { formatUnit, round2 } from './formatters';

interface ClientExcelExportParams {
  matrix: ComparisonMatrixPayload;
  selections: Record<string, string>; // canonicalProductId -> offerId
  marginType: MarginType;
  marginValue: number;
  rowMargins: Record<string, { type: MarginType; value: number }>;
}

/**
 * Natychmiastowy eksport zbiorczego arkusza XLSX po stronie klienta (SheetJS).
 * Generuje dwa arkusze: "Macierz Porównawcza" oraz "Wycena dla Klienta".
 */
export function exportMatrixToExcelClient({
  matrix,
  selections,
  marginType,
  marginValue,
  rowMargins,
}: ClientExcelExportParams): void {
  const wb = XLSX.utils.book_new();

  // --- Arkusz 1: Macierz Porównawcza ---
  const comparisonRows = matrix.rows.map((row, idx) => {
    const selectedOfferId = selections[row.canonicalProductId] ?? row.lowestOfferId;
    const selectedCell = selectedOfferId ? row.cells[selectedOfferId] : undefined;
    const selectedSupplier = matrix.suppliers.find((s) => s.offerId === selectedOfferId);
    const activeMargin = rowMargins[row.canonicalProductId] ?? {
      type: marginType,
      value: marginValue,
    };

    const buyUnitPln = selectedCell?.cenaNettoJednPln ?? 0;
    const sellUnitPln =
      activeMargin.type === 'FIXED_PLN'
        ? round2(buyUnitPln + activeMargin.value)
        : round2(buyUnitPln * (1 + activeMargin.value / 100));

    const record: Record<string, string | number> = {
      'Lp.': idx + 1,
      'Nazwa znormalizowana': row.nazwaZnormalizowana,
      SKU: row.kodProducentaSku ?? '—',
      Ilość: row.referenceQuantity,
      'J.m.': formatUnit(row.jednostka),
    };

    for (const sup of matrix.suppliers) {
      const cell = row.cells[sup.offerId];
      record[`${sup.supplierName} (PLN netto)`] = cell ? cell.cenaNettoJednPln : 'Brak';
    }

    record['Wybrany dostawca'] = selectedSupplier?.supplierName ?? '—';
    record['Cena zakupu netto (PLN)'] = buyUnitPln;
    record['Wartość zakupu netto (PLN)'] = round2(buyUnitPln * row.referenceQuantity);
    record['Narzut'] =
      activeMargin.type === 'FIXED_PLN'
        ? `+${activeMargin.value.toFixed(2)} PLN`
        : `+${activeMargin.value.toFixed(1)}%`;
    record['Cena sprzedaży netto (PLN)'] = sellUnitPln;
    record['Wartość sprzedaży netto (PLN)'] = round2(sellUnitPln * row.referenceQuantity);

    return record;
  });

  const wsMatrix = XLSX.utils.json_to_sheet(comparisonRows);
  wsMatrix['!cols'] = [
    { wch: 6 },
    { wch: 40 },
    { wch: 18 },
    { wch: 10 },
    { wch: 8 },
    ...matrix.suppliers.map(() => ({ wch: 22 })),
    { wch: 24 },
    { wch: 18 },
    { wch: 20 },
    { wch: 12 },
    { wch: 20 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMatrix, 'Macierz Porównawcza');

  // --- Arkusz 2: Wycena dla Klienta ---
  const clientRows = matrix.rows.map((row, idx) => {
    const selectedOfferId = selections[row.canonicalProductId] ?? row.lowestOfferId;
    const selectedCell = selectedOfferId ? row.cells[selectedOfferId] : undefined;
    const activeMargin = rowMargins[row.canonicalProductId] ?? {
      type: marginType,
      value: marginValue,
    };

    const buyUnitPln = selectedCell?.cenaNettoJednPln ?? 0;
    const sellUnitPln =
      activeMargin.type === 'FIXED_PLN'
        ? round2(buyUnitPln + activeMargin.value)
        : round2(buyUnitPln * (1 + activeMargin.value / 100));
    const netValue = round2(sellUnitPln * row.referenceQuantity);
    const vatRate = selectedCell?.stawkaVat ?? 23;
    const grossValue = round2(netValue * (1 + vatRate / 100));

    return {
      'Lp.': idx + 1,
      'Specyfikacja / Produkt': row.nazwaZnormalizowana,
      Ilość: row.referenceQuantity,
      'J.m.': formatUnit(row.jednostka),
      'Cena jedn. netto (PLN)': sellUnitPln,
      'Wartość netto (PLN)': netValue,
      'VAT (%)': vatRate,
      'Wartość brutto (PLN)': grossValue,
    };
  });

  const wsClient = XLSX.utils.json_to_sheet(clientRows);
  wsClient['!cols'] = [
    { wch: 6 },
    { wch: 44 },
    { wch: 10 },
    { wch: 8 },
    { wch: 20 },
    { wch: 20 },
    { wch: 10 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsClient, 'Wycena dla Klienta');

  const safeCode = matrix.project.code.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `OfertoMat_${safeCode}.xlsx`);
}
