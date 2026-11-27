import { prisma } from '../lib/prisma.js';

export interface MatrixSupplierColumn {
  offerId: string;
  supplierId: string;
  supplierName: string;
  offerNumber: string | null;
  offerDate: string | null;
  currency: string;
  exchangeRateToPln: number;
  deliveryTerms: string | null;
  leadTimeDays: number | null;
  paymentTerms: string | null;
  parseStatus: string;
  parseError: string | null;
  sourceType: string;
  originalFileName: string | null;
  totalNetPln: number;
  coveredItemsCount: number;
}

export interface MatrixCell {
  offerItemId: string;
  offerId: string;
  supplierId: string;
  nazwaOryginalna: string;
  ilosc: number;
  jednostka: string;
  cenaNettoJedn: number;
  cenaNettoJednPln: number;
  wartoscNettoPln: number;
  stawkaVat: number;
  dostepnosc: string;
  dostepnoscOpis: string | null;
  czasDostawyDni: number | null;
  przeliczonoZJednostki: string | null;
  wspolczynnikPrzeliczenia: number | null;
  pewnoscDopasowania: number;
  wymagaWeryfikacji: boolean;
  uwagiParsowania: string | null;
  reczniePoprawione: boolean;
  isLowestPrice: boolean;
  isLongLeadTime: boolean;
  priceDiffFromLowestPct: number;
}

export interface MatrixRow {
  canonicalProductId: string;
  nazwaZnormalizowana: string;
  kodProducentaSku: string | null;
  jednostka: string;
  referenceQuantity: number;
  lowestPricePln: number | null;
  lowestOfferId: string | null;
  highestPricePln: number | null;
  averagePricePln: number | null;
  historicalAvgPricePln: number | null;
  historicalPriceDeltaPct: number | null; // > 0 oznacza podwyżkę względem historii SKU
  selectedOfferId: string | null;
  cells: Record<string, MatrixCell>; // klucz: offerId
}

export interface ComparisonMatrixPayload {
  project: {
    id: string;
    code: string;
    name: string;
    clientName: string | null;
    status: string;
    defaultMarginType: 'PERCENT' | 'FIXED_PLN';
    defaultMarginValue: number;
    estimatedSavingsPln: number;
    createdAt: string;
    updatedAt: string;
  };
  suppliers: MatrixSupplierColumn[];
  rows: MatrixRow[];
  summary: {
    optimalBasketNetPln: number;
    highestOfferTotalPln: number;
    averageOfferTotalPln: number;
    savingsVsHighestPln: number;
    savingsVsHighestPct: number;
    savingsVsAveragePln: number;
    savingsVsAveragePct: number;
    itemsNeedingReviewCount: number;
  };
}

/**
 * Buduje pełną Macierz Porównawczą dla projektu, oblicza "Optymalny Koszyk" (Split Order),
 * oszczędności względem najdroższej i średniej oferty oraz porównuje ceny z bazą historyczną SKU.
 */
export async function buildComparisonMatrix(projectId: string): Promise<ComparisonMatrixPayload> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      offers: {
        include: {
          supplier: true,
          items: {
            include: { canonicalProduct: true },
            orderBy: { lineNumber: 'asc' },
          },
        },
        orderBy: { createdAt: 'asc' },
      },
      selections: true,
    },
  });

  if (!project) {
    throw new Error(`Nie znaleziono projektu o ID: ${projectId}`);
  }

  // Zbierz wszystkie unikalne kanoniczne produkty w projekcie
  const productMap = new Map<
    string,
    {
      id: string;
      name: string;
      sku: string | null;
      unit: string;
      quantities: number[];
      items: Array<{ offerId: string; supplierId: string; item: (typeof project.offers)[number]['items'][number] }>;
    }
  >();

  for (const offer of project.offers) {
    for (const item of offer.items) {
      const cp = item.canonicalProduct;
      if (!productMap.has(cp.id)) {
        productMap.set(cp.id, {
          id: cp.id,
          name: cp.canonicalName,
          sku: cp.manufacturerSku ?? item.kodProducentaSku,
          unit: cp.baseUnit,
          quantities: [],
          items: [],
        });
      }
      const entry = productMap.get(cp.id)!;
      entry.quantities.push(Number(item.ilosc));
      entry.items.push({ offerId: offer.id, supplierId: offer.supplierId, item });
    }
  }

  // Pobierz historyczne ceny dla wykrywania podwyżek u dostawców
  const productIds = Array.from(productMap.keys());
  const historyRecords = productIds.length
    ? await prisma.priceHistory.findMany({
        where: {
          canonicalProductId: { in: productIds },
          sourceProjectCode: { not: project.code },
        },
        orderBy: { recordedAt: 'desc' },
      })
    : [];

  const historicalAvgByProduct = new Map<string, number>();
  for (const pid of productIds) {
    const records = historyRecords.filter((h) => h.canonicalProductId === pid);
    if (records.length > 0) {
      const avg = records.reduce((acc, r) => acc + Number(r.unitPriceNetPln), 0) / records.length;
      historicalAvgByProduct.set(pid, round2(avg));
    }
  }

  const selectionMap = new Map(project.selections.map((s) => [s.canonicalProductId, s]));

  // Zbuduj wiersze macierzy
  const rows: MatrixRow[] = [];
  let optimalBasketNetPln = 0;
  let highestBasketNetPln = 0;
  let averageBasketNetPln = 0;
  let itemsNeedingReviewCount = 0;

  for (const [, prod] of productMap) {
    // Referencyjna ilość (najczęstsza lub pierwsza)
    const referenceQuantity = prod.quantities[0] ?? 1;

    const validPrices = prod.items
      .map((x) => ({
        offerId: x.offerId,
        pricePln: Number(x.item.cenaNettoJednPln),
        available: x.item.dostepnosc !== 'OUT_OF_STOCK',
      }))
      .filter((x) => x.pricePln > 0);

    // Najniższa cena wśród dostępnych pozycji (jeśli wszystkie brak — bierzemy ogólnie najniższą)
    const availablePrices = validPrices.filter((x) => x.available);
    const pool = availablePrices.length > 0 ? availablePrices : validPrices;
    const sortedPool = [...pool].sort((a, b) => a.pricePln - b.pricePln);

    const lowestPricePln = sortedPool[0]?.pricePln ?? null;
    const lowestOfferId = sortedPool[0]?.offerId ?? null;
    const highestPricePln = validPrices.length ? Math.max(...validPrices.map((p) => p.pricePln)) : null;
    const averagePricePln = validPrices.length
      ? round2(validPrices.reduce((s, p) => s + p.pricePln, 0) / validPrices.length)
      : null;

    // Średni czas dostawy w wierszu (do oznaczania alertu dłuższego czasu dostawy)
    const leadTimes = prod.items
      .map((x) => x.item.czasDostawyDni)
      .filter((d): d is number => typeof d === 'number' && d > 0);
    const minLeadTime = leadTimes.length ? Math.min(...leadTimes) : null;

    const cells: Record<string, MatrixCell> = {};

    for (const { offerId, supplierId, item } of prod.items) {
      const unitPricePln = Number(item.cenaNettoJednPln);
      const qty = Number(item.ilosc);
      const isLowestPrice = lowestPricePln !== null && Math.abs(unitPricePln - lowestPricePln) < 0.005;
      const isLongLeadTime =
        minLeadTime !== null &&
        item.czasDostawyDni !== null &&
        item.czasDostawyDni >= Math.max(minLeadTime * 2, minLeadTime + 7);

      if (item.wymagaWeryfikacji) {
        itemsNeedingReviewCount++;
      }

      cells[offerId] = {
        offerItemId: item.id,
        offerId,
        supplierId,
        nazwaOryginalna: item.nazwaOryginalna,
        ilosc: qty,
        jednostka: item.jednostka,
        cenaNettoJedn: Number(item.cenaNettoJedn),
        cenaNettoJednPln: unitPricePln,
        wartoscNettoPln: round2(unitPricePln * referenceQuantity),
        stawkaVat: Number(item.stawkaVat),
        dostepnosc: item.dostepnosc,
        dostepnoscOpis: item.dostepnoscOpis,
        czasDostawyDni: item.czasDostawyDni,
        przeliczonoZJednostki: item.przeliczonoZJednostki,
        wspolczynnikPrzeliczenia: item.wspolczynnikPrzeliczenia
          ? Number(item.wspolczynnikPrzeliczenia)
          : null,
        pewnoscDopasowania: item.pewnoscDopasowania,
        wymagaWeryfikacji: item.wymagaWeryfikacji,
        uwagiParsowania: item.uwagiParsowania,
        reczniePoprawione: item.reczniePoprawione,
        isLowestPrice,
        isLongLeadTime,
        priceDiffFromLowestPct:
          lowestPricePln && lowestPricePln > 0
            ? round2(((unitPricePln - lowestPricePln) / lowestPricePln) * 100)
            : 0,
      };
    }

    if (lowestPricePln !== null) optimalBasketNetPln += lowestPricePln * referenceQuantity;
    if (highestPricePln !== null) highestBasketNetPln += highestPricePln * referenceQuantity;
    if (averagePricePln !== null) averageBasketNetPln += averagePricePln * referenceQuantity;

    const histAvg = historicalAvgByProduct.get(prod.id) ?? null;
    const histDeltaPct =
      histAvg && lowestPricePln ? round2(((lowestPricePln - histAvg) / histAvg) * 100) : null;

    const savedSelection = selectionMap.get(prod.id);
    const selectedOfferId = savedSelection
      ? prod.items.find((x) => x.item.id === savedSelection.selectedOfferItemId)?.offerId ?? lowestOfferId
      : lowestOfferId;

    rows.push({
      canonicalProductId: prod.id,
      nazwaZnormalizowana: prod.name,
      kodProducentaSku: prod.sku,
      jednostka: prod.unit,
      referenceQuantity,
      lowestPricePln,
      lowestOfferId,
      highestPricePln,
      averagePricePln,
      historicalAvgPricePln: histAvg,
      historicalPriceDeltaPct: histDeltaPct,
      selectedOfferId,
      cells,
    });
  }

  // Kolumny dostawców z sumami ofert
  const suppliers: MatrixSupplierColumn[] = project.offers.map((offer) => {
    const totalNetPln = round2(
      offer.items.reduce((sum, item) => sum + Number(item.wartoscNettoPln), 0)
    );
    return {
      offerId: offer.id,
      supplierId: offer.supplierId,
      supplierName: offer.supplier.name,
      offerNumber: offer.offerNumber,
      offerDate: offer.offerDate ? offer.offerDate.toISOString().slice(0, 10) : null,
      currency: offer.currency,
      exchangeRateToPln: Number(offer.exchangeRateToPln),
      deliveryTerms: offer.deliveryTerms,
      leadTimeDays: offer.leadTimeDays,
      paymentTerms: offer.paymentTerms,
      parseStatus: offer.parseStatus,
      parseError: offer.parseError,
      sourceType: offer.sourceType,
      originalFileName: offer.originalFileName,
      totalNetPln,
      coveredItemsCount: offer.items.length,
    };
  });

  optimalBasketNetPln = round2(optimalBasketNetPln);
  highestBasketNetPln = round2(highestBasketNetPln);
  averageBasketNetPln = round2(averageBasketNetPln);

  const savingsVsHighestPln = round2(Math.max(0, highestBasketNetPln - optimalBasketNetPln));
  const savingsVsAveragePln = round2(Math.max(0, averageBasketNetPln - optimalBasketNetPln));

  // Zaktualizuj wyliczone oszczędności na projekcie (do widoku Dashboardu)
  if (Math.abs(Number(project.estimatedSavingsPln) - savingsVsHighestPln) > 0.5) {
    await prisma.project
      .update({
        where: { id: project.id },
        data: { estimatedSavingsPln: savingsVsHighestPln },
      })
      .catch(() => undefined);
  }

  return {
    project: {
      id: project.id,
      code: project.code,
      name: project.name,
      clientName: project.clientName,
      status: project.status,
      defaultMarginType:
        project.defaultMarginType === 'FIXED_PLN' ? 'FIXED_PLN' : 'PERCENT',
      defaultMarginValue: Number(project.defaultMarginValue),
      estimatedSavingsPln: savingsVsHighestPln,
      createdAt: project.createdAt.toISOString(),
      updatedAt: project.updatedAt.toISOString(),
    },
    suppliers,
    rows,
    summary: {
      optimalBasketNetPln,
      highestOfferTotalPln: highestBasketNetPln,
      averageOfferTotalPln: averageBasketNetPln,
      savingsVsHighestPln,
      savingsVsHighestPct:
        highestBasketNetPln > 0 ? round2((savingsVsHighestPln / highestBasketNetPln) * 100) : 0,
      savingsVsAveragePln,
      savingsVsAveragePct:
        averageBasketNetPln > 0 ? round2((savingsVsAveragePln / averageBasketNetPln) * 100) : 0,
      itemsNeedingReviewCount,
    },
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
