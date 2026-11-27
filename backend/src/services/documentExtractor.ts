import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import pdfParse from 'pdf-parse';
import type { OfferSourceType } from '@prisma/client';

export interface ExtractedDocument {
  sourceType: OfferSourceType;
  fileName: string;
  fileHash: string;
  textContent: string;
  pageCount?: number;
  sheetNames?: string[];
  rowCount?: number;
}

const MAX_LLM_INPUT_CHARS = 48_000;

/**
 * Wykrywa typ źródła na podstawie nazwy pliku i typu MIME.
 */
export function detectSourceType(fileName: string, mimeType?: string): OfferSourceType {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    return 'PDF';
  }
  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    mimeType?.includes('spreadsheet') ||
    mimeType?.includes('excel')
  ) {
    return 'XLSX';
  }
  if (lower.endsWith('.csv') || mimeType === 'text/csv') {
    return 'CSV';
  }
  return 'EMAIL_TEXT';
}

/**
 * Ekstrakcja tekstu z pliku PDF, arkusza XLSX/CSV lub surowej treści e-maila.
 * Arkusze są serializowane do czystego formatu tabelarycznego (TSV/Markdown),
 * aby LLM zachował 100% precyzji w przypisaniu kolumn do wierszy.
 */
export async function extractDocumentContent(
  buffer: Buffer,
  fileName: string,
  mimeType?: string
): Promise<ExtractedDocument> {
  const sourceType = detectSourceType(fileName, mimeType);
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

  if (sourceType === 'PDF') {
    const parsed = await pdfParse(buffer);
    const cleaned = normalizeWhitespace(parsed.text || '');

    if (cleaned.length < 20) {
      throw new Error(
        `Plik PDF "${fileName}" nie zawiera warstwy tekstowej (prawdopodobnie skan graficzny). Wymagany PDF z tekstem lub OCR.`
      );
    }

    return {
      sourceType,
      fileName,
      fileHash,
      textContent: cleaned.slice(0, MAX_LLM_INPUT_CHARS),
      pageCount: parsed.numpages,
    };
  }

  if (sourceType === 'XLSX' || sourceType === 'CSV') {
    const workbook = XLSX.read(buffer, {
      type: 'buffer',
      codepage: 65001,
      cellDates: true,
    });

    const sections: string[] = [];
    let totalRows = 0;

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;

      const rows = XLSX.utils.sheet_to_json<(string | number | boolean | Date | null)[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });

      if (rows.length === 0) continue;
      totalRows += rows.length;

      const formattedRows = rows
        .map((row) =>
          row
            .map((cell) => {
              if (cell instanceof Date) {
                return cell.toISOString().slice(0, 10);
              }
              return String(cell ?? '').replace(/\s+/g, ' ').trim();
            })
            .join(' | ')
        )
        .filter((line) => line.replace(/\|/g, '').trim().length > 0);

      sections.push(`=== ARKUSZ: ${sheetName} ===\n${formattedRows.join('\n')}`);
    }

    const combined = sections.join('\n\n').trim();
    if (!combined) {
      throw new Error(`Arkusz "${fileName}" jest pusty lub nie zawiera odczytywalnych danych.`);
    }

    return {
      sourceType,
      fileName,
      fileHash,
      textContent: combined.slice(0, MAX_LLM_INPUT_CHARS),
      sheetNames: workbook.SheetNames,
      rowCount: totalRows,
    };
  }

  // Surowy tekst e-maila
  const rawText = normalizeWhitespace(buffer.toString('utf-8'));
  if (rawText.length < 10) {
    throw new Error('Wklejona treść oferty jest zbyt krótka do analizy.');
  }

  return {
    sourceType: 'EMAIL_TEXT',
    fileName,
    fileHash,
    textContent: rawText.slice(0, MAX_LLM_INPUT_CHARS),
  };
}

function normalizeWhitespace(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
