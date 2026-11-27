import type { Currency } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export interface NbpRateResult {
  currency: Currency;
  rateToPln: number;
  effectiveDate: Date;
  tableNo: string | null;
  source: 'IDENTITY' | 'CACHE_DB' | 'NBP_API' | 'FALLBACK';
}

const FALLBACK_RATES: Record<Currency, number> = {
  PLN: 1.0,
  EUR: 4.32,
  USD: 4.02,
  GBP: 5.14,
};

interface NbpApiResponse {
  table: string;
  currency: string;
  code: string;
  rates: Array<{
    no: string;
    effectiveDate: string;
    mid: number;
  }>;
}

/**
 * Pobiera aktualny średni kurs waluty (Tabela A NBP) dla przeliczenia ofert EUR/USD/GBP na PLN.
 * Wyniki są cache'owane w bazie MariaDB, aby minimalizować opóźnienia i liczbę zapytań do API NBP.
 */
export async function getNbpExchangeRate(currency: Currency, targetDate?: Date): Promise<NbpRateResult> {
  if (currency === 'PLN') {
    return {
      currency: 'PLN',
      rateToPln: 1.0,
      effectiveDate: new Date(),
      tableNo: null,
      source: 'IDENTITY',
    };
  }

  const dateKey = new Date((targetDate ?? new Date()).toISOString().slice(0, 10));

  // 1. Sprawdź cache w bazie danych
  try {
    const cached = await prisma.exchangeRate.findUnique({
      where: {
        currency_rateDate: {
          currency,
          rateDate: dateKey,
        },
      },
    });

    if (cached) {
      return {
        currency,
        rateToPln: Number(cached.midRateToPln),
        effectiveDate: cached.rateDate,
        tableNo: cached.nbpTableNo,
        source: 'CACHE_DB',
      };
    }
  } catch {
    // Kontynuuj do API NBP jeśli DB jest niedostępne
  }

  // 2. Pobierz z publicznego API NBP (https://api.nbp.pl)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const url = `https://api.nbp.pl/api/exchangerates/rates/a/${currency.toLowerCase()}/?format=json`;
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeout);

    if (response.ok) {
      const data = (await response.json()) as NbpApiResponse;
      const latest = data.rates?.[0];
      if (latest && typeof latest.mid === 'number') {
        const effectiveDate = new Date(latest.effectiveDate);

        // Zapisz do cache w DB
        await prisma.exchangeRate
          .upsert({
            where: {
              currency_rateDate: {
                currency,
                rateDate: dateKey,
              },
            },
            update: {
              midRateToPln: latest.mid,
              nbpTableNo: latest.no,
            },
            create: {
              currency,
              rateDate: dateKey,
              midRateToPln: latest.mid,
              nbpTableNo: latest.no,
            },
          })
          .catch(() => undefined);

        return {
          currency,
          rateToPln: latest.mid,
          effectiveDate,
          tableNo: latest.no,
          source: 'NBP_API',
        };
      }
    }
  } catch {
    // Fallback jeśli brak dostępu do sieci lub awaria NBP
  }

  return {
    currency,
    rateToPln: FALLBACK_RATES[currency],
    effectiveDate: dateKey,
    tableNo: 'FALLBACK',
    source: 'FALLBACK',
  };
}
