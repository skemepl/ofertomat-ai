import type {
  AvailabilityStatus,
  ComparisonMatrixPayload,
  DashboardPayload,
  MarginType,
} from '../types';
import { DEMO_DASHBOARD, DEMO_MATRIX, LIVE_MATRICES } from '../data/mockProject';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

async function fetchJson<T>(path: string, init?: RequestInit, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...init?.headers,
      },
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(errText || `HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  async getDashboard(): Promise<{ data: DashboardPayload; offlineDemo: boolean }> {
    try {
      const data = await fetchJson<DashboardPayload>('/projects', undefined, 1500);
      return { data, offlineDemo: false };
    } catch {
      return { data: DEMO_DASHBOARD, offlineDemo: true };
    }
  },

  async createProject(payload: { name: string; clientName?: string }): Promise<{ id: string; code: string }> {
    return fetchJson('/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getProjectMatrix(projectId: string): Promise<{ data: ComparisonMatrixPayload; offlineDemo: boolean }> {
    try {
      const data = await fetchJson<ComparisonMatrixPayload>(`/projects/${projectId}/matrix`, undefined, 1500);
      return { data, offlineDemo: false };
    } catch {
      return { data: LIVE_MATRICES[projectId] ?? DEMO_MATRIX, offlineDemo: true };
    }
  },

  async uploadOfferFiles(projectId: string, files: File[]) {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    return fetchJson<{
      projectId: string;
      processedCount: number;
      results: Array<{
        fileName: string;
        status: string;
        supplierName?: string;
        itemsCount?: number;
        error?: string;
      }>;
    }>(`/projects/${projectId}/offers/upload`, {
      method: 'POST',
      body: form,
    });
  },

  async submitEmailOffer(
    projectId: string,
    payload: { supplierHint?: string; emailSubject?: string; rawText: string }
  ) {
    return fetchJson(`/projects/${projectId}/offers/email`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async patchOfferItem(
    projectId: string,
    itemId: string,
    payload: {
      cenaNettoJednPln?: number;
      ilosc?: number;
      dostepnosc?: AvailabilityStatus;
      czasDostawyDni?: number | null;
    }
  ) {
    return fetchJson(`/projects/${projectId}/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async downloadPdfQuote(
    projectId: string,
    config: {
      marginType: MarginType;
      marginValue: number;
      selectedOverrides: Record<string, string>;
    }
  ): Promise<Blob> {
    const res = await fetch(`${API_BASE}/projects/${projectId}/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    if (!res.ok) throw new Error('Nie udało się wygenerować PDF z serwera.');
    return res.blob();
  },
};
