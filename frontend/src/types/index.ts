export type MarginType = 'PERCENT' | 'FIXED_PLN';

export type AvailabilityStatus =
  | 'IN_STOCK'
  | 'LOW_STOCK'
  | 'ON_ORDER'
  | 'OUT_OF_STOCK'
  | 'UNKNOWN';

export interface ProjectListItem {
  id: string;
  code: string;
  name: string;
  clientName: string | null;
  status: string;
  offersCount: number;
  suppliers: string[];
  estimatedSavingsPln: number;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardPayload {
  kpis: {
    totalProjects: number;
    totalOffersProcessed: number;
    totalSavedPln: number;
  };
  projects: ProjectListItem[];
}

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
  dostepnosc: AvailabilityStatus;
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
  historicalPriceDeltaPct: number | null;
  selectedOfferId: string | null;
  cells: Record<string, MatrixCell>;
}

export interface ComparisonMatrixPayload {
  project: {
    id: string;
    code: string;
    name: string;
    clientName: string | null;
    status: string;
    defaultMarginType: MarginType;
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
