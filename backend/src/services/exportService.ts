import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { ComparisonMatrixPayload } from './comparisonService.js';

export interface MarginExportConfig {
  marginType: 'PERCENT' | 'FIXED_PLN';
  marginValue: number;
  selectedOverrides?: Record<string, string>; // canonicalProductId -> offerId
}

/**
 * Generuje gotowy, sformatowany arkusz zbiorczy XLSX (ExcelJS) zawierający:
 * - Arkusz 1: Macierz Porównawcza Dostawców z podświetleniem najniższych cen
 * - Arkusz 2: Wycena dla Klienta Końcowego z narzuconą marżą
 */
export async function generateComparisonXlsx(
  matrix: ComparisonMatrixPayload,
  config: MarginExportConfig
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'OfertoMat AI — Hunchos Software';
  workbook.created = new Date();

  // === ARKUSZ 1: MACIERZ PORÓWNAWCZA ===
  const sheet = workbook.addWorksheet('Macierz Porównawcza', {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }],
  });

  sheet.addRow([`OfertoMat AI — Zestawienie Ofert: ${matrix.project.name} (${matrix.project.code})`]);
  sheet.getRow(1).font = { bold: true, size: 14, color: { argb: 'FF0F172A' } };
  sheet.addRow([
    `Optymalny koszyk netto: ${matrix.summary.optimalBasketNetPln.toFixed(2)} PLN`,
    `Oszczędność vs najdroższa: ${matrix.summary.savingsVsHighestPln.toFixed(2)} PLN (${matrix.summary.savingsVsHighestPct}%)`,
    `Oszczędność vs średnia: ${matrix.summary.savingsVsAveragePln.toFixed(2)} PLN (${matrix.summary.savingsVsAveragePct}%)`,
  ]);
  sheet.addRow([]);

  const headerRowValues = [
    'Lp.',
    'Nazwa znormalizowana',
    'SKU',
    'Ilość',
    'J.m.',
    ...matrix.suppliers.map((s) => `${s.supplierName} (PLN netto/j.m.)`),
    'Wybrany dostawca',
    'Cena zakupu netto (PLN)',
    'Cena sprzedaży netto (PLN)',
    'Wartość sprzedaży netto (PLN)',
  ];

  const headerRow = sheet.addRow(headerRowValues);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

  let totalBuyNet = 0;
  let totalSellNet = 0;

  matrix.rows.forEach((row, index) => {
    const chosenOfferId =
      config.selectedOverrides?.[row.canonicalProductId] ??
      row.selectedOfferId ??
      row.lowestOfferId;
    const chosenCell = chosenOfferId ? row.cells[chosenOfferId] : undefined;
    const chosenSupplier = matrix.suppliers.find((s) => s.offerId === chosenOfferId);

    const buyUnitPln = chosenCell?.cenaNettoJednPln ?? 0;
    const sellUnitPln = applyMargin(buyUnitPln, config.marginType, config.marginValue);
    const buyValue = buyUnitPln * row.referenceQuantity;
    const sellValue = sellUnitPln * row.referenceQuantity;

    totalBuyNet += buyValue;
    totalSellNet += sellValue;

    const excelRow = sheet.addRow([
      index + 1,
      row.nazwaZnormalizowana,
      row.kodProducentaSku ?? '—',
      row.referenceQuantity,
      row.jednostka,
      ...matrix.suppliers.map((s) => row.cells[s.offerId]?.cenaNettoJednPln ?? 'Brak'),
      chosenSupplier?.supplierName ?? '—',
      buyUnitPln,
      sellUnitPln,
      round2(sellValue),
    ]);

    // Podświetl najniższe ceny na zielono
    matrix.suppliers.forEach((s, sIdx) => {
      const cell = row.cells[s.offerId];
      const excelCell = excelRow.getCell(6 + sIdx);
      if (cell) {
        excelCell.numFmt = '#,##0.00 "zł"';
        if (cell.isLowestPrice) {
          excelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
          excelCell.font = { bold: true, color: { argb: 'FF166534' } };
        } else if (cell.dostepnosc === 'OUT_OF_STOCK') {
          excelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          excelCell.font = { color: { argb: 'FF991B1B' } };
        }
      }
    });

    const lastIdx = 6 + matrix.suppliers.length;
    excelRow.getCell(lastIdx + 1).numFmt = '#,##0.00 "zł"';
    excelRow.getCell(lastIdx + 2).numFmt = '#,##0.00 "zł"';
    excelRow.getCell(lastIdx + 3).numFmt = '#,##0.00 "zł"';
  });

  // Podsumowanie
  sheet.addRow([]);
  const summaryRow = sheet.addRow([
    '',
    'PODSUMOWANIE NETTO',
    '',
    '',
    '',
    ...matrix.suppliers.map((s) => s.totalNetPln),
    `Zysk: ${round2(totalSellNet - totalBuyNet).toFixed(2)} PLN`,
    round2(totalBuyNet),
    '',
    round2(totalSellNet),
  ]);
  summaryRow.font = { bold: true };

  // Dopasuj szerokość kolumn
  sheet.columns.forEach((col, i) => {
    col.width = i === 1 ? 38 : i === 0 ? 6 : 20;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Generuje gotowe podsumowanie oferty sprzedaży dla klienta końcowego (PDF)
 * bez ujawniania cen zakupu i nazw hurtowni.
 */
export async function generateClientQuotePdf(
  matrix: ComparisonMatrixPayload,
  config: MarginExportConfig
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45 });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Nagłówek dokumentu
    doc.fontSize(20).fillColor('#0F172A').text('OFERTA HANDLOWA', { align: 'left' });
    doc
      .fontSize(10)
      .fillColor('#475569')
      .text(`Wygenerowano przez OfertoMat AI | Hunchos Software`, { align: 'left' });
    doc.moveDown(0.8);

    doc
      .fontSize(11)
      .fillColor('#0F172A')
      .text(`Projekt: ${matrix.project.name} (${matrix.project.code})`)
      .text(`Klient: ${matrix.project.clientName ?? 'Klient B2B'}`)
      .text(`Data wystawienia: ${new Date().toISOString().slice(0, 10)}`)
      .text(`Ważność oferty: 14 dni roboczych`);

    doc.moveDown(1);

    // Nagłówek tabeli
    const startX = 45;
    let y = doc.y;
    doc.rect(startX, y, 505, 22).fill('#0F172A');
    doc.fillColor('#FFFFFF').fontSize(9);
    doc.text('Lp.', startX + 6, y + 6, { width: 25 });
    doc.text('Pozycja / Specyfikacja', startX + 34, y + 6, { width: 230 });
    doc.text('Ilosc', startX + 270, y + 6, { width: 55, align: 'right' });
    doc.text('Cena netto', startX + 335, y + 6, { width: 80, align: 'right' });
    doc.text('Wartosc netto', startX + 420, y + 6, { width: 80, align: 'right' });

    y += 26;
    let totalNet = 0;
    let totalVat = 0;

    matrix.rows.forEach((row, idx) => {
      if (y > 730) {
        doc.addPage();
        y = 50;
      }

      const chosenOfferId =
        config.selectedOverrides?.[row.canonicalProductId] ??
        row.selectedOfferId ??
        row.lowestOfferId;
      const chosenCell = chosenOfferId ? row.cells[chosenOfferId] : undefined;
      const buyUnitPln = chosenCell?.cenaNettoJednPln ?? 0;
      const sellUnitPln = applyMargin(buyUnitPln, config.marginType, config.marginValue);
      const lineNet = round2(sellUnitPln * row.referenceQuantity);
      const vatRate = chosenCell?.stawkaVat ?? 23;

      totalNet += lineNet;
      totalVat += round2(lineNet * (vatRate / 100));

      if (idx % 2 === 1) {
        doc.rect(startX, y - 3, 505, 20).fill('#F8FAFC');
      }

      doc.fillColor('#0F172A').fontSize(8.5);
      doc.text(`${idx + 1}.`, startX + 6, y, { width: 25 });
      doc.text(asciiSafe(row.nazwaZnormalizowana), startX + 34, y, { width: 230 });
      doc.text(`${row.referenceQuantity} ${row.jednostka}`, startX + 270, y, {
        width: 55,
        align: 'right',
      });
      doc.text(`${sellUnitPln.toFixed(2)} PLN`, startX + 335, y, { width: 80, align: 'right' });
      doc.text(`${lineNet.toFixed(2)} PLN`, startX + 420, y, { width: 80, align: 'right' });

      y += 22;
    });

    y += 12;
    doc.moveTo(startX, y).lineTo(startX + 505, y).strokeColor('#CBD5E1').stroke();
    y += 10;

    const totalGross = round2(totalNet + totalVat);
    doc.fontSize(10).fillColor('#0F172A');
    doc.text(`Razem netto: ${totalNet.toFixed(2)} PLN`, startX + 300, y, { width: 200, align: 'right' });
    y += 16;
    doc.text(`VAT (23%): ${totalVat.toFixed(2)} PLN`, startX + 300, y, { width: 200, align: 'right' });
    y += 18;
    doc.fontSize(12).fillColor('#059669');
    doc.text(`RAZEM BRUTTO: ${totalGross.toFixed(2)} PLN`, startX + 280, y, {
      width: 220,
      align: 'right',
    });

    doc.end();
  });
}

function applyMargin(
  buyPrice: number,
  marginType: 'PERCENT' | 'FIXED_PLN',
  marginValue: number
): number {
  if (marginType === 'FIXED_PLN') {
    return round2(buyPrice + marginValue);
  }
  return round2(buyPrice * (1 + marginValue / 100));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Standardowe fonty PDFKit (Helvetica) wymagają bezpiecznego mapowania polskich znaków,
 * dopóki nie zostanie dołączony zewnętrzny font TTF (np. Inter/Roboto).
 */
function asciiSafe(text: string): string {
  const map: Record<string, string> = {
    ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z',
    Ą: 'A', Ć: 'C', Ę: 'E', Ł: 'L', Ń: 'N', Ó: 'O', Ś: 'S', Ź: 'Z', Ż: 'Z',
  };
  return text.replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (ch) => map[ch] ?? ch);
}
