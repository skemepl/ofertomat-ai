import React from 'react';
import { ArrowLeft, Cpu, Database, Layers } from 'lucide-react';

interface LayoutProps {
  children: React.ReactNode;
  offlineDemo: boolean;
  activeProjectTitle?: string;
  onBackToDashboard?: () => void;
}

export const Layout: React.FC<LayoutProps> = ({
  children,
  offlineDemo,
  activeProjectTitle,
  onBackToDashboard,
}) => {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="flex items-center gap-2.5 text-left"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
                <Layers className="h-5 w-5 text-emerald-400" />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-base font-extrabold tracking-tight text-slate-900">
                    OfertoMat <span className="text-blue-600">AI</span>
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-500">
                    MVP
                  </span>
                </div>
                <div className="text-[11px] font-medium text-slate-400">
                  by Hunchos Software
                </div>
              </div>
            </button>

            {activeProjectTitle && onBackToDashboard && (
              <>
                <span className="text-slate-300">/</span>
                <button
                  type="button"
                  onClick={onBackToDashboard}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Projekty
                </button>
                <span className="hidden text-sm font-bold text-slate-800 md:inline">
                  {activeProjectTitle}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-medium text-slate-600 sm:inline-flex">
              <Cpu className="h-3.5 w-3.5 text-blue-600" />
              Structured Outputs AI
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold ${
                offlineDemo
                  ? 'border border-amber-200 bg-amber-50 text-amber-800'
                  : 'border border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              {offlineDemo ? 'Tryb Podglądu Demo' : 'Połączono z API + MariaDB'}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
};
