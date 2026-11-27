import OpenAI from 'openai';
import { env } from '../config/env.js';
import {
  ExtractedOfferSchema,
  OFFER_EXTRACTION_JSON_SCHEMA,
  type ExtractedOffer,
  type ExtractedOfferItem,
} from '../schemas/extraction.schema.js';
import type { ExtractedDocument } from './documentExtractor.js';

const SYSTEM_PROMPT = `Jesteś precyzyjnym silnikiem AI (OfertoMat AI) do ekstrakcji i normalizacji ofert cenowych B2B w branży budowlanej, instalacyjnej, przemysłowej i hurtowej (Polska/UE).

Twoim zadaniem jest przeanalizowanie surowego tekstu oferty (z PDF, arkusza XLSX/CSV lub e-maila) i zwrócenie ustrukturyzowanego obiektu JSON ściśle zgodnego ze schematem.

KRYTYCZNE ZASADY NORMALIZACJI:
1. Nazwa znormalizowana (nazwa_znormalizowana):
   - Ujednolicaj synonimy branżowe, np. "Panel ścienny 10cm antracyt" -> "Płyta warstwowa PIR 100mm RAL7016".
   - Zawsze przeliczaj wymiary na milimetry (10cm -> 100mm, 12 cm -> 120mm).
   - Zamieniaj nazwy kolorów na kody RAL jeśli są jednoznaczne (antracyt -> RAL7016, grafit -> RAL7016, biały -> RAL9010, srebrny -> RAL9006, czarny -> RAL9005).
2. Ceny i waluty:
   - Wszystkie ceny muszą być cenami NETTO. Jeśli oferta podaje tylko ceny brutto, przelicz je na netto dzieląc przez (1 + stawka_vat/100) i zapisz informację w uwagi_parsowania.
   - Jeśli oferta zawiera rabat (np. -15%), w cena_netto_jedn wpisz cenę PO RABACIE.
   - Zadbaj, aby wartosc_netto = round(ilosc * cena_netto_jedn, 2).
3. Jednostki i przeliczniki:
   - Rozpoznaj czy cena jest za paczkę/opakowanie (opak.) czy za m2/szt./mb.
   - Jeśli w opisie są wymiary paczki (np. "paczka 3,6 m2", "op. 100 szt.", "sztanga 6m"), bezwzględnie wypełnij obiekt wymiary_lub_opakowanie.
4. Dostępność i terminy:
   - "od ręki", "magazyn", "24h" -> dostepnosc: "dostepny", czas_dostawy_dni: 1-2.
   - "końcówka serii", "ostatnie sztuki" -> "mala_ilosc".
   - "na zamówienie", "produkcja 2-3 tyg." -> "na_zamowienie", przelicz tygodnie na dni robocze (1 tydz. = 5 dni rob.).
   - "brak", "niedostępny" -> "brak".
5. Nie pomijaj żadnej pozycji towarowej. Pomiń jedynie wiersze podsumowań ("RAZEM", "SUMA NETTO", "VAT").`;

let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI | null {
  if (!env.OPENAI_API_KEY || env.OPENAI_API_KEY.startsWith('sk-your-')) {
    return null;
  }
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  }
  return openaiClient;
}

/**
 * Wywołuje LLM ze ścisłym JSON Schema (Structured Outputs) i waliduje wynik przez Zod.
 * Jeśli klucz OPENAI_API_KEY nie jest skonfigurowany, uruchamia deterministyczny parser heurystyczny,
 * dzięki czemu aplikacja pozostaje w pełni testowalna lokalnie bez kosztów API.
 */
export async function extractOfferWithAI(doc: ExtractedDocument): Promise<{
  offer: ExtractedOffer;
  usedFallback: boolean;
}> {
  const client = getOpenAIClient();

  if (!client) {
    return {
      offer: parseOfferHeuristically(doc),
      usedFallback: true,
    };
  }

  const userPrompt = [
    `Nazwa pliku / źródła: ${doc.fileName}`,
    `Typ źródła: ${doc.sourceType}`,
    `--- POCZĄTEK TREŚCI OFERTY ---`,
    doc.textContent,
    `--- KONIEC TREŚCI OFERTY ---`,
  ].join('\n');

  const completion = await client.chat.completions.create({
    model: env.OPENAI_MODEL,
    temperature: 0.05,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: OFFER_EXTRACTION_JSON_SCHEMA,
    },
  });

  const rawContent = completion.choices[0]?.message?.content;
  if (!rawContent) {
    throw new Error('Model AI zwrócił pustą odpowiedź podczas ekstrakcji oferty.');
  }

  const parsedJson = JSON.parse(rawContent);
  const validated = ExtractedOfferSchema.parse(parsedJson);

  // Sanity-check i korekta spójności arytmetycznej (ilosc * cena_netto_jedn)
  validated.pozycje = validated.pozycje.map((item) => {
    const computedValue = round2(item.ilosc * item.cena_netto_jedn);
    const diff = Math.abs(computedValue - item.wartosc_netto);
    const notes = item.uwagi_parsowania ? [item.uwagi_parsowania] : [];

    if (diff > 1.0 && item.cena_netto_jedn > 0) {
      notes.push(
        `Skorygowano rozbieżność wartości netto (${item.wartosc_netto.toFixed(2)} -> ${computedValue.toFixed(2)}).`
      );
    }

    return {
      ...item,
      wartosc_netto: item.wartosc_netto > 0 ? item.wartosc_netto : computedValue,
      uwagi_parsowania: notes.length > 0 ? notes.join(' ') : null,
    };
  });

  return { offer: validated, usedFallback: false };
}

/**
 * Deterministyczny parser awaryjny dla środowisk dev/offline bez klucza OPENAI_API_KEY.
 * Obsługuje tabele CSV/XLSX rozdzielane znakiem "|" lub ";" oraz linie ofertowe z e-maili.
 */
function parseOfferHeuristically(doc: ExtractedDocument): ExtractedOffer {
  const lines = doc.textContent
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const currencyMatch = doc.textContent.match(/\b(EUR|USD|GBP|PLN)\b/i);
  const currency = (currencyMatch?.[1]?.toUpperCase() as ExtractedOffer['waluta']) || 'PLN';

  const nipMatch = doc.textContent.match(/NIP[:\s]*([\d-]{10,13})/i);
  const emailMatch = doc.textContent.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const dateMatch = doc.textContent.match(/\b(202\d-\d{2}-\d{2})\b/);

  const supplierName =
    extractSupplierFromHeader(lines, doc.fileName) || `Dostawca (${doc.fileName.replace(/\.[^.]+$/, '')})`;

  const items: ExtractedOfferItem[] = [];

  for (const line of lines) {
    // Pomijamy nagłówki i podsumowania
    if (/^(===|lp\.?|nazwa|razem|suma|podsumowanie|uwagi|warunki|nip|data)/i.test(line)) {
      continue;
    }

    const parsed = tryParseTabularLine(line) ?? tryParseEmailItemLine(line);
    if (parsed) {
      items.push(parsed);
    }
  }

  return {
    dostawca_nazwa: supplierName,
    dostawca_nip: nipMatch ? nipMatch[1].replace(/-/g, '') : null,
    dostawca_email: emailMatch ? emailMatch[0] : null,
    numer_oferty: `AUTO/${new Date().getFullYear()}/${Math.floor(1000 + Math.random() * 9000)}`,
    data_oferty: dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10),
    waznosc_oferty: null,
    waluta: currency,
    warunki_dostawy: /odbi[oó]r\s+w[łl]asny/i.test(doc.textContent)
      ? 'Odbiór własny'
      : 'Dostawa na budowę (do potwierdzenia)',
    termin_realizacji_dni: extractLeadTimeDays(doc.textContent) ?? 5,
    warunki_platnosci: 'Przelew 14 dni',
    pewnosc_calosci: items.length > 0 ? 0.72 : 0.3,
    pozycje: items,
  };
}

function extractSupplierFromHeader(lines: string[], fileName: string): string | null {
  for (const line of lines.slice(0, 8)) {
    const match = line.match(/(?:dostawca|firma|od|sprzedawca|hurtownia)[:\s]+(.{3,80})/i);
    if (match) return match[1].trim();
  }
  const cleanFile = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return cleanFile.length >= 3 ? cleanFile : null;
}

function tryParseTabularLine(line: string): ExtractedOfferItem | null {
  const delimiter = line.includes('|') ? '|' : line.includes(';') ? ';' : null;
  if (!delimiter) return null;

  const cols = line.split(delimiter).map((c) => c.trim()).filter(Boolean);
  if (cols.length < 3) return null;

  // Szukamy kolumny tekstowej (nazwa) oraz kolumn liczbowych (ilość, cena)
  const nameCol = cols.find((c) => /[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]{4,}/.test(c));
  if (!nameCol) return null;

  const numericCols = cols
    .map((c) => parsePolishNumber(c))
    .filter((n): n is number => n !== null && n > 0);

  if (numericCols.length < 2) return null;

  const quantity = numericCols[0];
  const unitPrice = numericCols[1];
  const unit = detectUnit(line);
  const skuMatch = line.match(/\b([A-Z]{2,5}[-_][A-Z0-9]{2,10})\b/);

  return {
    nazwa_oryginalna: nameCol,
    nazwa_znormalizowana: normalizeNameHeuristically(nameCol),
    kod_producenta_sku: skuMatch ? skuMatch[1] : null,
    ilosc: quantity,
    jednostka: unit,
    cena_netto_jedn: unitPrice,
    wartosc_netto: round2(quantity * unitPrice),
    stawka_vat: 23,
    dostepnosc: detectAvailability(line),
    dostepnosc_opis: null,
    czas_dostawy_dni: extractLeadTimeDays(line),
    wymiary_lub_opakowanie: extractPackageDimensions(nameCol),
    pewnosc_ekstrakcji: 0.72,
    uwagi_parsowania: 'Sparsowano w trybie lokalnym (brak klucza OPENAI_API_KEY) — zalecana weryfikacja.',
  };
}

function tryParseEmailItemLine(line: string): ExtractedOfferItem | null {
  // Wzorzec np.: "- Płyta PIR 100mm RAL7016 - 250 m2 x 124,50 zł netto"
  const match = line.match(
    /^[-*•\d.)\s]*(.{6,140}?)\s*[-–:]\s*(\d+(?:[.,]\d+)?)\s*(m2|m²|mb|szt\.?|kg|kpl\.?|opak\.?|pacz(?:ka|ki|ek)?)\s*(?:x|po|@|\*)\s*(\d+(?:[.,]\d+)?)/i
  );
  if (!match) return null;

  const rawName = match[1].trim();
  const quantity = parsePolishNumber(match[2]) ?? 1;
  const unit = detectUnit(match[3]);
  const unitPrice = parsePolishNumber(match[4]) ?? 0;

  return {
    nazwa_oryginalna: rawName,
    nazwa_znormalizowana: normalizeNameHeuristically(rawName),
    kod_producenta_sku: null,
    ilosc: quantity,
    jednostka: unit,
    cena_netto_jedn: unitPrice,
    wartosc_netto: round2(quantity * unitPrice),
    stawka_vat: 23,
    dostepnosc: detectAvailability(line),
    dostepnosc_opis: null,
    czas_dostawy_dni: extractLeadTimeDays(line),
    wymiary_lub_opakowanie: extractPackageDimensions(rawName),
    pewnosc_ekstrakcji: 0.74,
    uwagi_parsowania: 'Sparsowano z tekstu e-maila (tryb lokalny bez klucza OpenAI).',
  };
}

function normalizeNameHeuristically(name: string): string {
  return name
    .replace(/\b(\d+)\s*cm\b/gi, (_, cm) => `${Number(cm) * 10}mm`)
    .replace(/\b(antracyt|grafit|grafitowy)\b/gi, 'RAL7016')
    .replace(/\bbia[łl]y\b/gi, 'RAL9010')
    .replace(/\bpanel\s+[śs]cienny\b/gi, 'Płyta warstwowa PIR')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPackageDimensions(text: string): ExtractedOfferItem['wymiary_lub_opakowanie'] {
  const m2Match = text.match(/(?:paczka|opak\.?|op\.?)\s*(\d+(?:[.,]\d+)?)\s*(?:m2|m²)/i);
  const mbMatch = text.match(/(?:sztanga|odcinek|d[łl]\.?)\s*(\d+(?:[.,]\d+)?)\s*(?:m\b|mb)/i);
  const pcsMatch = text.match(/(?:op\.?|opak\.?|karton)\s*(\d+)\s*szt/i);

  if (!m2Match && !mbMatch && !pcsMatch) return null;
  return {
    powierzchnia_m2_w_opakowaniu: m2Match ? parsePolishNumber(m2Match[1]) : null,
    dlugosc_mb_w_sztuce: mbMatch ? parsePolishNumber(mbMatch[1]) : null,
    sztuk_w_opakowaniu: pcsMatch ? parsePolishNumber(pcsMatch[1]) : null,
  };
}

function detectUnit(text: string): ExtractedOfferItem['jednostka'] {
  if (/\b(m2|m²|mkw)\b/i.test(text)) return 'm2';
  if (/\b(mb|metr\s*bie)/i.test(text)) return 'mb';
  if (/\b(kg|kilogram)/i.test(text)) return 'kg';
  if (/\b(kpl\.?|komplet)/i.test(text)) return 'kpl.';
  if (/\b(opak\.?|pacz|karton)/i.test(text)) return 'opak.';
  if (/\b(l|litr)\b/i.test(text)) return 'l';
  return 'szt.';
}

function detectAvailability(text: string): ExtractedOfferItem['dostepnosc'] {
  if (/brak|niedost[ęe]pn/i.test(text)) return 'brak';
  if (/zam[oó]wien|produkcj|tyg/i.test(text)) return 'na_zamowienie';
  if (/ma[łl]a\s+ilo|ostatni|ko[ńn]c[oó]wk/i.test(text)) return 'mala_ilosc';
  if (/od\s+r[ęe]ki|magazyn|dost[ęe]pn|24h/i.test(text)) return 'dostepny';
  return 'nieznana';
}

function extractLeadTimeDays(text: string): number | null {
  const weeks = text.match(/(\d+)\s*(?:tyg|tygodni)/i);
  if (weeks) return Number(weeks[1]) * 5;
  const days = text.match(/(\d+)\s*(?:dni|dzie[ńn])/i);
  if (days) return Number(days[1]);
  if (/24h|od\s+r[ęe]ki/i.test(text)) return 1;
  return null;
}

function parsePolishNumber(raw: string): number | null {
  const cleaned = raw.replace(/[^\d,.-]/g, '').replace(/\s+/g, '');
  if (!cleaned) return null;
  // Obsługa polskiego formatu "1 234,56" -> "1234.56"
  const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
