import { FlaskConical, Play, Square, Terminal } from "lucide-react";
import { useState } from "react";
import type { RunStatusResponse } from "../types";

interface RunPanelProps {
  canRun: boolean;
  running: boolean;
  banffAvailable: boolean;
  activeRun: RunStatusResponse | null;
  onStart: (isSandbox: boolean) => void;
  onCancel: () => void;
}

export function RunPanel({ canRun, running, banffAvailable, activeRun, onStart, onCancel }: RunPanelProps) {
  const [showLog, setShowLog] = useState(false);

  const pct = activeRun?.progress.percent ?? 0;
  const stage = activeRun?.progress.stage ?? "Pronto para iniciar";
  const status = activeRun?.manifest.status;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Execução da Estratégia</h3>
          <p className="text-xs text-slate-500">
            Cada execução roda isolada em <code>runs/&lt;run_id&gt;/</code> com manifesto SHA-256.
            {!banffAvailable && (
              <span className="ml-1 font-medium text-amber-700">
                (Modo Simulação ativo: pacote nativo banff ausente neste SO.)
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canRun || running}
            onClick={() => onStart(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50"
          >
            <FlaskConical className="h-4 w-4" />
            Testar em amostra (5%)
          </button>

          <button
            type="button"
            disabled={!canRun || running}
            onClick={() => onStart(false)}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            Executar base completa
          </button>

          {running && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
            >
              <Square className="h-4 w-4" />
              Cancelar
            </button>
          )}
        </div>
      </div>

      {activeRun && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">
              {stage}
              {activeRun.manifest.is_sandbox && (
                <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                  SANDBOX 5%
                </span>
              )}
              {activeRun.manifest.mode === "simulate" && (
                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                  SIMULAÇÃO
                </span>
              )}
            </span>
            <span className="font-mono text-slate-500">{pct}%</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full transition-all duration-300 ${
                status === "failed"
                  ? "bg-red-500"
                  : status === "cancelled"
                    ? "bg-amber-500"
                    : status === "completed"
                      ? "bg-emerald-500"
                      : "bg-sky-500"
              }`}
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowLog((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              <Terminal className="h-3.5 w-3.5" />
              {showLog ? "Ocultar log" : "Ver log da execução"}
            </button>
          </div>
          {showLog && (
            <pre className="max-h-48 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-xs text-slate-200">
              {activeRun.log || "Sem linhas de log registradas ainda."}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
