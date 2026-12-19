import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, X } from "lucide-react";
import type { FriendlyError } from "../types";

interface ErrorCardProps {
  error: FriendlyError;
  onDismiss?: () => void;
}

export function ErrorCard({ error, onDismiss }: ErrorCardProps) {
  const [showTech, setShowTech] = useState(false);

  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-lg bg-red-100 p-2 text-red-700">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-red-900">{error.title}</h3>
            <p className="mt-1 text-sm text-red-800">
              <span className="font-medium">O que aconteceu:</span> {error.what_happened}
            </p>
            {error.what_to_do.length > 0 && (
              <div className="mt-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-red-800">O que fazer:</p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-red-900">
                  {error.what_to_do.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-md p-1 text-red-500 hover:bg-red-100 hover:text-red-800"
            aria-label="Fechar alerta"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {error.technical_details && (
        <div className="mt-3 border-t border-red-200 pt-2">
          <button
            type="button"
            onClick={() => setShowTech((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-900"
          >
            {showTech ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            Ver detalhes técnicos ({error.code})
          </button>
          {showTech && (
            <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
              {error.technical_details}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
