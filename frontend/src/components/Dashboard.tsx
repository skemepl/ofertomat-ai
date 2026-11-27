import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  FileStack,
  FolderKanban,
  Plus,
  TrendingDown,
  X,
} from 'lucide-react';
import type { DashboardPayload } from '../types';
import { formatPln } from '../lib/formatters';

interface DashboardProps {
  dashboard: DashboardPayload;
  onOpenProject: (projectId: string) => void;
  onCreateProject: (name: string, clientName?: string) => Promise<void> | void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  dashboard,
  onOpenProject,
  onCreateProject,
}) => {
  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newClient, setNewClient] = useState('');
  const [creating, setCreating] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      await onCreateProject(newName.trim(), newClient.trim() || undefined);
      setShowNewModal(false);
      setNewName('');
      setNewClient('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero bar: Natychmiastowe CTA "+ Nowe porównanie ofert" */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Centrum Porównywania Ofert B2B
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Wrzuć oferty PDF, XLSX, CSV lub maile od hurtowni — OfertoMat AI ujednolici pozycje,
            przeliczy waluty NBP i wyliczy Optymalny Koszyk.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700"
        >
          <Plus className="h-5 w-5" />
          Nowe porównanie ofert
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-emerald-700">
            <span className="text-xs font-bold uppercase tracking-wide">
              Łączne oszczędności (Split Order)
            </span>
            <TrendingDown className="h-5 w-5" />
          </div>
          <div className="mt-2 text-3xl font-extrabold text-emerald-800">
            {formatPln(dashboard.kpis.totalSavedPln)}
          </div>
          <p className="mt-1 text-xs text-emerald-700/80">
            Wykryte oszczędności względem najdroższych ofert dostawców
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wide">
              Aktywne zapytania / projekty
            </span>
            <FolderKanban className="h-5 w-5 text-blue-600" />
          </div>
          <div className="mt-2 text-3xl font-extrabold text-slate-900">
            {dashboard.kpis.totalProjects}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Pełna historia cen SKU zapisywana automatycznie
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wide">
              Przetworzone oferty dostawców
            </span>
            <FileStack className="h-5 w-5 text-indigo-600" />
          </div>
          <div className="mt-2 text-3xl font-extrabold text-slate-900">
            {dashboard.kpis.totalOffersProcessed}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            PDF, arkusze XLSX/CSV oraz wiadomości e-mail
          </p>
        </div>
      </div>

      {/* Lista ostatnich zapytań z kwotą zaoszczędzonych pieniędzy */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-bold text-slate-900">Ostatnie zapytania ofertowe</h2>
          <span className="text-xs font-medium text-slate-500">
            Kliknij projekt, aby otworzyć Macierz Porównawczą
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {dashboard.projects.map((proj) => (
            <div
              key={proj.id}
              onClick={() => onOpenProject(proj.id)}
              className="flex cursor-pointer flex-col gap-3 px-6 py-4 transition hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-600">
                    {proj.code}
                  </span>
                  <span className="text-base font-bold text-slate-900">{proj.name}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  {proj.clientName && (
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5" />
                      {proj.clientName}
                    </span>
                  )}
                  <span>• {proj.offersCount} ofert(y)</span>
                  <span className="truncate max-w-md text-slate-400">
                    {proj.suppliers.join(', ')}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Zaoszczędzono
                  </div>
                  <div className="text-lg font-extrabold text-emerald-700">
                    {formatPln(proj.estimatedSavingsPln)}
                  </div>
                </div>
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600">
                  <ArrowRight className="h-4 w-4" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Modal tworzenia nowego porównania */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Nowe porównanie ofert</h3>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Nazwa projektu / zapytania *
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="np. Hala Logistyczna Łódź — Płyty PIR i Wełna"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Klient końcowy (do wyceny PDF)
                </label>
                <input
                  type="text"
                  value={newClient}
                  onChange={(e) => setNewClient(e.target.value)}
                  placeholder="np. Budimex / Inwestor Sp. z o.o."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {creating ? 'Tworzenie...' : 'Utwórz i wgraj oferty'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
