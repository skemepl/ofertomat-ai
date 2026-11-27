import type { AvailabilityStatus } from '../types';

export function formatPln(amount: number): string {
  return new Intl.NumberFormat('pl-PL', {
    style: 'currency',
    currency: 'PLN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatCurrency(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('pl-PL', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatUnit(unit: string): string {
  const map: Record<string, string> = {
    SZT: 'szt.',
    M2: 'm²',
    MB: 'mb',
    KG: 'kg',
    KPL: 'kpl.',
    L: 'l',
    OPAK: 'opak.',
  };
  return map[unit.toUpperCase()] ?? unit;
}

export function getAvailabilityMeta(status: AvailabilityStatus): {
  label: string;
  tone: 'emerald' | 'amber' | 'red' | 'slate';
} {
  switch (status) {
    case 'IN_STOCK':
      return { label: 'Od ręki', tone: 'emerald' };
    case 'LOW_STOCK':
      return { label: 'Mała ilość', tone: 'amber' };
    case 'ON_ORDER':
      return { label: 'Na zamówienie', tone: 'amber' };
    case 'OUT_OF_STOCK':
      return { label: 'Brak magazynowy', tone: 'red' };
    default:
      return { label: 'Do potwierdzenia', tone: 'slate' };
  }
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
