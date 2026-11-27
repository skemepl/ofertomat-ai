import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Mail,
  Send,
  UploadCloud,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { api } from '../lib/api';

interface MultiSourceDropzoneProps {
  projectId: string;
  onIngestComplete: () => Promise<void> | void;
}

const ACCEPTED_EXTENSIONS = ['.pdf', '.xlsx', '.xls', '.csv'];

export const MultiSourceDropzone: React.FC<MultiSourceDropzoneProps> = ({
  projectId,
  onIngestComplete,
}) => {
  const [activeTab, setActiveTab] = useState<'FILES' | 'EMAIL'>('FILES');
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Email paste state
  const [supplierHint, setSupplierHint] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [rawEmailText, setRawEmailText] = useState('');

  const [feedback, setFeedback] = useState<
    Array<{ name: string; ok: boolean; message: string }>
  >([]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const addFiles = (incoming: FileList | File[]) => {
    const valid: File[] = [];
    Array.from(incoming).forEach((file) => {
      const lower = file.name.toLowerCase();
      if (ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
        valid.push(file);
      }
    });
    setQueuedFiles((prev) => {
      const combined = [...prev, ...valid];
      return combined.slice(0, 10);
    });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const handleUploadFiles = async () => {
    if (queuedFiles.length === 0) return;
    setIsSubmitting(true);
    setFeedback([]);
    try {
      const res = await api.uploadOfferFiles(projectId, queuedFiles);
      setFeedback(
        res.results.map((r) => ({
          name: r.fileName,
          ok: r.status !== 'FAILED',
          message:
            r.status === 'FAILED'
              ? r.error || 'Błąd parsowania'
              : `Rozpoznano: ${r.supplierName} (${r.itemsCount ?? 0} poz.)`,
        }))
      );
      setQueuedFiles([]);
      await onIngestComplete();
    } catch (err) {
      setFeedback([
        {
          name: 'Upload',
          ok: false,
          message:
            err instanceof Error
              ? err.message
              : 'Brak połączenia z backendem API (uruchom serwer na porcie 4000).',
        },
      ]);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rawEmailText.trim().length < 10) return;
    setIsSubmitting(true);
    setFeedback([]);
    try {
      await api.submitEmailOffer(projectId, {
        supplierHint: supplierHint.trim() || undefined,
        emailSubject: emailSubject.trim() || undefined,
        rawText: rawEmailText,
      });
      setFeedback([
        {
          name: supplierHint || 'Oferta z e-maila',
          ok: true,
          message: 'Treść maila sparsowana i znormalizowana przez AI.',
        },
      ]);
      setSupplierHint('');
      setEmailSubject('');
      setRawEmailText('');
      await onIngestComplete();
    } catch (err) {
      setFeedback([
        {
          name: 'E-mail',
          ok: false,
          message:
            err instanceof Error
              ? err.message
              : 'Brak połączenia z backendem API.',
        },
      ]);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Strefa Importu Ofert (Multi-Source Dropzone)
          </h3>
          <p className="text-xs text-slate-500">
            Wrzuć do 10 plików PDF, XLSX, CSV od różnych hurtowni lub wklej surową treść e-maila.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('FILES')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
              activeTab === 'FILES'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <UploadCloud className="h-3.5 w-3.5" />
            Pliki PDF / XLSX / CSV
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('EMAIL')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
              activeTab === 'EMAIL'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Mail className="h-3.5 w-3.5" />
            Wklej treść e-maila
          </button>
        </div>
      </div>

      {activeTab === 'FILES' ? (
        <div className="mt-4 space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-7 text-center transition ${
              isDragging
                ? 'border-blue-500 bg-blue-50/70'
                : 'border-slate-300 bg-slate-50/60 hover:border-slate-400 hover:bg-slate-50'
            }`}
          >
            <UploadCloud className="h-8 w-8 text-blue-600" />
            <p className="mt-2 text-sm font-semibold text-slate-800">
              Przeciągnij i upuść oferty tutaj lub kliknij, aby wybrać
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              Obsługiwane formaty: PDF, XLSX, XLS, CSV • Maksymalnie 10 plików jednocześnie
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {queuedFiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {queuedFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                  >
                    {file.name.toLowerCase().endsWith('.pdf') ? (
                      <FileText className="h-3.5 w-3.5 text-rose-600" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                    )}
                    <span className="max-w-[200px] truncate">{file.name}</span>
                    <span className="text-slate-400">
                      ({(file.size / 1024).toFixed(0)} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleUploadFiles}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Parsowanie i normalizacja AI...
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-4 w-4" />
                    Prześlij i znormalizuj ({queuedFiles.length}{' '}
                    {queuedFiles.length === 1 ? 'plik' : 'pliki/ów'})
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmitEmail} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={supplierHint}
              onChange={(e) => setSupplierHint(e.target.value)}
              placeholder="Nazwa dostawcy (opcjonalnie — AI wykryje z podpisu)"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
            <input
              type="text"
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              placeholder="Temat wiadomości (opcjonalnie)"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <textarea
            rows={4}
            required
            value={rawEmailText}
            onChange={(e) => setRawEmailText(e.target.value)}
            placeholder={`Wklej surową treść oferty z e-maila, np.:\nDzień dobry, przesyłam wycenę:\n- Płyta PIR 100mm antracyt - 420 m2 x 122,00 zł netto (od ręki)\n- Wełna fasadowa 150mm - 360 m2 x 59,50 zł netto (2 dni)`}
            className="w-full rounded-lg border border-slate-200 p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Analizowanie treści e-maila...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Wyodrębnij pozycje przez AI
              </>
            )}
          </button>
        </form>
      )}

      {feedback.length > 0 && (
        <div className="mt-4 space-y-1.5">
          {feedback.map((item, i) => (
            <div
              key={i}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${
                item.ok
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {item.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              )}
              <strong>{item.name}:</strong>
              <span>{item.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
