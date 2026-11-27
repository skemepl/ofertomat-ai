import React, { useCallback, useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { Dashboard } from './components/Dashboard';
import { ComparisonMatrix } from './components/ComparisonMatrix';
import { MultiSourceDropzone } from './components/MultiSourceDropzone';
import { api } from './lib/api';
import type {
  AvailabilityStatus,
  ComparisonMatrixPayload,
  DashboardPayload,
  MarginType,
} from './types';
import { round2 } from './lib/formatters';

export const App: React.FC = () => {
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [activeMatrix, setActiveMatrix] = useState<ComparisonMatrixPayload | null>(null);
  const [offlineDemo, setOfflineDemo] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    const { data, offlineDemo: isDemo } = await api.getDashboard();
    setDashboard(data);
    setOfflineDemo(isDemo);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const openProject = useCallback(async (projectId: string) => {
    setLoading(true);
    const { data, offlineDemo: isDemo } = await api.getProjectMatrix(projectId);
    setActiveMatrix(data);
    setOfflineDemo(isDemo);
    setLoading(false);
  }, []);

  const handleCreateProject = async (name: string, clientName?: string) => {
    if (offlineDemo) {
      // W trybie demo otwórz projekt wzorcowy z nową nazwą
      const { data } = await api.getProjectMatrix('demo-proj-1');
      setActiveMatrix({
        ...data,
        project: {
          ...data.project,
          name,
          clientName: clientName ?? null,
          code: `ZAP/2026/${Math.floor(1000 + Math.random() * 9000)}`,
        },
      });
      return;
    }
    const created = await api.createProject({ name, clientName });
    await openProject(created.id);
  };

  // Inline edit z natychmiastowym przeliczeniem najniższych cen i zapisem do API
  const handleCellUpdate = async (
    canonicalProductId: string,
    offerId: string,
    itemId: string,
    patch: {
      cenaNettoJednPln: number;
      dostepnosc: AvailabilityStatus;
      czasDostawyDni: number | null;
    }
  ) => {
    if (!activeMatrix) return;

    if (!offlineDemo) {
      await api.patchOfferItem(activeMatrix.project.id, itemId, patch);
      await openProject(activeMatrix.project.id);
      return;
    }

    // Natychmiastowa aktualizacja lokalna w trybie podglądu demo
    setActiveMatrix((prev) => {
      if (!prev) return prev;
      const updatedRows = prev.rows.map((row) => {
        if (row.canonicalProductId !== canonicalProductId) return row;
        const target = row.cells[offerId];
        if (!target) return row;

        const nextCells = {
          ...row.cells,
          [offerId]: {
            ...target,
            cenaNettoJednPln: patch.cenaNettoJednPln,
            wartoscNettoPln: round2(patch.cenaNettoJednPln * row.referenceQuantity),
            dostepnosc: patch.dostepnosc,
            czasDostawyDni: patch.czasDostawyDni,
            wymagaWeryfikacji: false,
            reczniePoprawione: true,
          },
        };

        const valid = Object.values(nextCells).filter((c) => c.cenaNettoJednPln > 0);
        const avail = valid.filter((c) => c.dostepnosc !== 'OUT_OF_STOCK');
        const pool = avail.length ? avail : valid;
        const lowest = [...pool].sort((a, b) => a.cenaNettoJednPln - b.cenaNettoJednPln)[0];

        for (const key of Object.keys(nextCells)) {
          const c = nextCells[key];
          const isLowest = lowest ? Math.abs(c.cenaNettoJednPln - lowest.cenaNettoJednPln) < 0.005 : false;
          nextCells[key] = {
            ...c,
            isLowestPrice: isLowest,
            priceDiffFromLowestPct:
              lowest && lowest.cenaNettoJednPln > 0
                ? round2(((c.cenaNettoJednPln - lowest.cenaNettoJednPln) / lowest.cenaNettoJednPln) * 100)
                : 0,
          };
        }

        return {
          ...row,
          lowestPricePln: lowest?.cenaNettoJednPln ?? null,
          lowestOfferId: lowest?.offerId ?? null,
          cells: nextCells,
        };
      });

      return { ...prev, rows: updatedRows };
    });
  };

  const handleExportPdf = async (config: {
    marginType: MarginType;
    marginValue: number;
    selectedOverrides: Record<string, string>;
  }) => {
    if (!activeMatrix) return;
    if (offlineDemo) {
      window.print();
      return;
    }
    const blob = await api.downloadPdfQuote(activeMatrix.project.id, config);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Oferta_Klient_${activeMatrix.project.code.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Layout
      offlineDemo={offlineDemo}
      activeProjectTitle={
        activeMatrix ? `${activeMatrix.project.code} — ${activeMatrix.project.name}` : undefined
      }
      onBackToDashboard={() => {
        setActiveMatrix(null);
        void loadDashboard();
      }}
    >
      {loading && !dashboard && !activeMatrix ? (
        <div className="flex h-64 items-center justify-center text-sm font-medium text-slate-500">
          Ładowanie OfertoMat AI...
        </div>
      ) : activeMatrix ? (
        <div className="space-y-6">
          <MultiSourceDropzone
            projectId={activeMatrix.project.id}
            onIngestComplete={() => openProject(activeMatrix.project.id)}
          />
          <ComparisonMatrix
            matrix={activeMatrix}
            onCellUpdate={handleCellUpdate}
            onExportPdf={handleExportPdf}
          />
        </div>
      ) : dashboard ? (
        <Dashboard
          dashboard={dashboard}
          onOpenProject={openProject}
          onCreateProject={handleCreateProject}
        />
      ) : null}
    </Layout>
  );
};

export default App;
