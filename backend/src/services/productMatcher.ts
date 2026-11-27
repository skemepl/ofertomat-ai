import OpenAI from 'openai';
import type { AvailabilityStatus, CanonicalProduct, UnitType } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import type { ExtractedOfferItem } from '../schemas/extraction.schema.js';

export interface NormalizedUnitResult {
  targetUnit: UnitType;
  normalizedQuantity: number;
  normalizedUnitPrice: number;
  convertedFromUnit: string | null;
  conversionFactor: number | null;
  originalUnitPrice: number;
}

const SYNONYM_MAP: Array<[RegExp, string | ((match: string, group1: string) => string)]> = [
  [/\bpanel\s+[śs]cienny\b/gi, 'plyta warstwowa pir'],
  [/\bp[łl]yta\s+warstwowa\b/gi, 'plyta warstwowa'],
  [/\bantracyt(owy)?\b/gi, 'ral7016'],
  [/\bgrafit(owy)?\b/gi, 'ral7016'],
  [/\bbia[łl]y\b/gi, 'ral9010'],
  [/\bsrebrny\b/gi, 'ral9006'],
  [/\bczarny\b/gi, 'ral9005'],
  [/\b(\d+)\s*cm\b/gi, (_match: string, n: string) => `${Number(n) * 10}mm`],
  [/\b(\d+)\s*mm\b/gi, '$1mm'],
  [/\bral\s*(\d{4})\b/gi, 'ral$1'],
  [/\bwe[łl]na\s+skalna\b/gi, 'welna mineralna'],
  [/\bwkr[ęe]ty\s+samowierc[ąa]ce\b/gi, 'wkret farmerski'],
];

const STOP_WORDS = new Set([
  'do',
  'na',
  'z',
  'ze',
  'w',
  'i',
  'lub',
  'dla',
  'typ',
  'seria',
  'gat',
  'gatunek',
  'klasa',
  'wymiar',
  'kolor',
  'grubosc',
  'gr',
]);

/**
 * Konwertuje jednostkę ze schematu LLM na enum Prisma `UnitType`.
 */
export function mapUnitToEnum(unit: ExtractedOfferItem['jednostka']): UnitType {
  switch (unit) {
    case 'm2':
      return 'M2';
    case 'mb':
      return 'MB';
    case 'kg':
      return 'KG';
    case 'kpl.':
      return 'KPL';
    case 'l':
      return 'L';
    case 'opak.':
      return 'OPAK';
    default:
      return 'SZT';
  }
}

export function mapAvailabilityToEnum(avail: ExtractedOfferItem['dostepnosc']): AvailabilityStatus {
  switch (avail) {
    case 'dostepny':
      return 'IN_STOCK';
    case 'mala_ilosc':
      return 'LOW_STOCK';
    case 'na_zamowienie':
      return 'ON_ORDER';
    case 'brak':
      return 'OUT_OF_STOCK';
    default:
      return 'UNKNOWN';
  }
}

/**
 * Silnik przeliczania jednostek:
 * np. jeśli dostawca wycenił 1 paczkę (3,6 m²) za 432 zł, przelicza na 120 zł / m²
 * oraz zwiększa ilość do m², aby wszystkie oferty były w pełni porównywalne.
 */
export function normalizeItemUnits(item: ExtractedOfferItem): NormalizedUnitResult {
  const originalUnit = mapUnitToEnum(item.jednostka);
  const dims = item.wymiary_lub_opakowanie;

  if (originalUnit === 'OPAK' && dims?.powierzchnia_m2_w_opakowaniu && dims.powierzchnia_m2_w_opakowaniu > 0) {
    const factor = dims.powierzchnia_m2_w_opakowaniu;
    return {
      targetUnit: 'M2',
      normalizedQuantity: round4(item.ilosc * factor),
      normalizedUnitPrice: round4(item.cena_netto_jedn / factor),
      convertedFromUnit: 'OPAK',
      conversionFactor: factor,
      originalUnitPrice: item.cena_netto_jedn,
    };
  }

  if (originalUnit === 'OPAK' && dims?.sztuk_w_opakowaniu && dims.sztuk_w_opakowaniu > 0) {
    const factor = dims.sztuk_w_opakowaniu;
    return {
      targetUnit: 'SZT',
      normalizedQuantity: round4(item.ilosc * factor),
      normalizedUnitPrice: round4(item.cena_netto_jedn / factor),
      convertedFromUnit: 'OPAK',
      conversionFactor: factor,
      originalUnitPrice: item.cena_netto_jedn,
    };
  }

  if (originalUnit === 'SZT' && dims?.dlugosc_mb_w_sztuce && dims.dlugosc_mb_w_sztuce > 0) {
    const factor = dims.dlugosc_mb_w_sztuce;
    return {
      targetUnit: 'MB',
      normalizedQuantity: round4(item.ilosc * factor),
      normalizedUnitPrice: round4(item.cena_netto_jedn / factor),
      convertedFromUnit: 'SZT',
      conversionFactor: factor,
      originalUnitPrice: item.cena_netto_jedn,
    };
  }

  return {
    targetUnit: originalUnit,
    normalizedQuantity: item.ilosc,
    normalizedUnitPrice: item.cena_netto_jedn,
    convertedFromUnit: null,
    conversionFactor: null,
    originalUnitPrice: item.cena_netto_jedn,
  };
}

/**
 * Normalizuje nazwę produktu do kanonicznego klucza tokenowego (odpornego na kolejność słów,
 * polskie znaki, jednostki cm/mm oraz synonimy kolorów RAL).
 */
export function buildCanonicalKey(rawName: string): string {
  let text = rawName.toLowerCase();
  for (const [pattern, replacement] of SYNONYM_MAP) {
    text =
      typeof replacement === 'string'
        ? text.replace(pattern, replacement)
        : text.replace(pattern, replacement);
  }

  text = stripPolishDiacritics(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = Array.from(
    new Set(
      text
        .split(' ')
        .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    )
  ).sort();

  return tokens.join('_').slice(0, 240) || 'produkt_bez_nazwy';
}

/**
 * Dopasowuje pozycję z oferty do istniejącego `CanonicalProduct` lub tworzy nowy.
 * Hierarchia dopasowania:
 *   1. Dokładny kod SKU producenta (pewność 1.0)
 *   2. Identyczny klucz znormalizowany (pewność 0.96)
 *   3. Hybrydowy fuzzy matching tokenów (Jaccard + bigramy Dice) + opcjonalne OpenAI Embeddings
 */
export async function matchOrCreateCanonicalProduct(
  item: ExtractedOfferItem,
  targetUnit: UnitType,
  existingProducts: CanonicalProduct[]
): Promise<{ product: CanonicalProduct; matchConfidence: number; created: boolean }> {
  const cleanSku = item.kod_producenta_sku?.trim().toUpperCase() || null;
  const candidateKey = buildCanonicalKey(item.nazwa_znormalizowana || item.nazwa_oryginalna);

  // 1. Exact SKU match
  if (cleanSku) {
    const bySku = existingProducts.find(
      (p) => p.manufacturerSku && p.manufacturerSku.toUpperCase() === cleanSku
    );
    if (bySku) {
      return { product: bySku, matchConfidence: 1.0, created: false };
    }
  }

  // 2. Exact normalized key match
  const byKey = existingProducts.find((p) => p.normalizedKey === candidateKey);
  if (byKey) {
    return { product: byKey, matchConfidence: 0.96, created: false };
  }

  // 3. Fuzzy token + bigram similarity + optional embeddings
  const candidateEmbedding = await maybeComputeEmbedding(item.nazwa_znormalizowana);
  let bestMatch: CanonicalProduct | null = null;
  let bestScore = 0;

  for (const existing of existingProducts) {
    const lexicalScore = computeHybridSimilarity(candidateKey, existing.normalizedKey);
    let finalScore = lexicalScore;

    if (candidateEmbedding && Array.isArray(existing.embeddingJson)) {
      const semanticScore = cosineSimilarity(candidateEmbedding, existing.embeddingJson as number[]);
      finalScore = lexicalScore * 0.45 + semanticScore * 0.55;
    }

    // Bonus za zgodność jednostki bazowej
    if (existing.baseUnit === targetUnit) {
      finalScore = Math.min(1, finalScore + 0.04);
    }

    if (finalScore > bestScore) {
      bestScore = finalScore;
      bestMatch = existing;
    }
  }

  if (bestMatch && bestScore >= 0.74) {
    return {
      product: bestMatch,
      matchConfidence: round4(bestScore),
      created: false,
    };
  }

  // 4. Tworzymy nowy kanoniczny produkt w bazie wiedzy
  const uniqueKey = existingProducts.some((p) => p.normalizedKey === candidateKey)
    ? `${candidateKey}_${Date.now().toString(36)}`
    : candidateKey;

  const created = await prisma.canonicalProduct.create({
    data: {
      canonicalName: item.nazwa_znormalizowana,
      normalizedKey: uniqueKey,
      manufacturerSku: cleanSku,
      baseUnit: targetUnit,
      attributesJson: extractTechnicalAttributes(item.nazwa_znormalizowana),
      embeddingJson: candidateEmbedding ?? undefined,
    },
  });

  existingProducts.push(created);

  return {
    product: created,
    matchConfidence: 1.0,
    created: true,
  };
}

function computeHybridSimilarity(keyA: string, keyB: string): number {
  const tokensA = new Set(keyA.split('_').filter(Boolean));
  const tokensB = new Set(keyB.split('_').filter(Boolean));

  // Sprawdzenie twardych parametrów technicznych (np. 100mm vs 120mm nie mogą się zmatchować!)
  const dimsA = extractNumericTokens(tokensA);
  const dimsB = extractNumericTokens(tokensB);
  if (dimsA.size > 0 && dimsB.size > 0) {
    const sharedDim = [...dimsA].some((d) => dimsB.has(d));
    if (!sharedDim) return 0.15;
  }

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union === 0 ? 0 : intersection / union;

  const dice = sorensenDice(keyA.replace(/_/g, ' '), keyB.replace(/_/g, ' '));
  return jaccard * 0.65 + dice * 0.35;
}

function extractNumericTokens(tokens: Set<string>): Set<string> {
  const result = new Set<string>();
  for (const t of tokens) {
    if (/^\d+(mm|ral)?$/.test(t) || /^ral\d{4}$/.test(t)) {
      result.add(t);
    }
  }
  return result;
}

function sorensenDice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      matches++;
    }
  }

  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

function extractTechnicalAttributes(name: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const ral = name.match(/RAL\s*(\d{4})/i);
  if (ral) attrs.color = `RAL${ral[1]}`;
  const mm = name.match(/(\d+)\s*mm/i);
  if (mm) attrs.thicknessMm = `${mm[1]}mm`;
  return attrs;
}

async function maybeComputeEmbedding(text: string): Promise<number[] | null> {
  if (!env.ENABLE_EMBEDDINGS || !env.OPENAI_API_KEY || env.OPENAI_API_KEY.startsWith('sk-your-')) {
    return null;
  }
  try {
    const client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
    const res = await client.embeddings.create({
      model: env.OPENAI_EMBEDDING_MODEL,
      input: text,
    });
    return res.data[0]?.embedding ?? null;
  } catch {
    return null;
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function stripPolishDiacritics(input: string): string {
  return input
    .replace(/ą/g, 'a')
    .replace(/ć/g, 'c')
    .replace(/ę/g, 'e')
    .replace(/ł/g, 'l')
    .replace(/ń/g, 'n')
    .replace(/ó/g, 'o')
    .replace(/ś/g, 's')
    .replace(/[źż]/g, 'z');
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
