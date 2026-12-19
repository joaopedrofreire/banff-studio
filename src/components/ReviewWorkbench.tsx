import { useEffect, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Download, History, Search } from "lucide-react";
import { api, pickSaveFile } from "../api";
import type { DiffPageResponse, FriendlyError, RunManifest, RunStatusResponse } from "../types";

interface ReviewWorkbenchProps {
  activeRun: RunStatusResponse | null;
  runsHistory: RunManifest[];
  onSelectRun: (runId: string) => void;
  onError: (err: FriendlyError) => void;
}

export function ReviewWorkbench({ activeRun, runsHistory, onSelectRun, onError }: ReviewWorkbenchProps) {
  const [filterMode, setFilterMode] = useState<"all" | "changed" | "imputed" | "rejected">("changed");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [diff, setDiff] = useState<DiffPageResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const runId = activeRun?.manifest.run_id;
  const completed = activeRun?.manifest.status === "completed";

  useEffect(() => {
    if (!runId || !completed) {
      setDiff(null);
      return;
    }
    setLoading(true);
    api
      .getResults(runId, page, 20, filterMode, search)
      .then(setDiff)
      .catch((e) => onError(e as FriendlyError))
      .finally(() => setLoading(false));
  }, [runId, completed, page, filterMode, search]);

  async function handleExport(format: "parquet" | "csv" | "html" | "log") {
    if (!runId) return;
    const ext = format === "parquet" ? "parquet" : format === "csv" ? "csv" : format === "html" ? "html" : "log";
    const defaultName = `banff_resultado_${runId}.${ext}`;
    const dest = (await pickSaveFile(defaultName, [ext])) || `./${defaultName}`;
    try {
      const res = await api.exportRun(runId, dest, format);
      alert(`Exportado com sucesso em:\n${res.exported_path}`);
    } catch (e) {
      onError(e as FriendlyError);
    }
  }

  const summary = activeRun?.summary;

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Registros alterados</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{summary.changed_pct}%</p>
            <p className="text-xs text-slate-500">
              {summary.changed_rows} de {summary.total_rows} linhas
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Imputações</p>
            <p className="mt-1 text-2xl font-bold text-sky-600">{summary.total_imputations}</p>
            <p className="text-xs text-slate-500">Campos preenchidos/ajustados</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Rejeições (FTI/REJ)</p>
            <p className="mt-1 text-2xl font-bold text-amber-600">{summary.total_rejections}</p>
            <p className="text-xs text-slate-500">Falhas sinalizadas nas regras</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Status Flags</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {Object.entries(summary.status_distribution).map(([flag, count]) => (
                <span key={flag} className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                  {flag}: <strong>{count}</strong>
                </span>
              ))}
              {Object.keys(summary.status_distribution).length === 0 && (
                <span className="text-xs text-slate-400">Nenhuma flag</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Barra de filtros e exportação */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["changed", "Alterados"],
              ["imputed", "Imputados"],
              ["rejected", "Rejeitados"],
              ["all", "Todos"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setFilterMode(mode);
                setPage(1);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                filterMode === mode ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {label}
            </button>
          ))}

          <div className="relative ml-2">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar ID ou flag..."
              className="rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!completed}
            onClick={() => handleExport("parquet")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Parquet
          </button>
          <button
            type="button"
            disabled={!completed}
            onClick={() => handleExport("csv")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
          <button
            type="button"
            disabled={!completed}
            onClick={() => handleExport("html")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Resumo HTML
          </button>
        </div>
      </div>

      {/* Tabela Antes vs Depois */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">ID</th>
                <th className="px-4 py-2.5">Flags</th>
                <th className="px-4 py-2.5">Alterações (Antes → Depois)</th>
                <th className="px-4 py-2.5">Motivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">
                    Carregando página via DuckDB...
                  </td>
                </tr>
              )}
              {!loading && diff && diff.rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">
                    Nenhum registro encontrado para o filtro selecionado.
                  </td>
                </tr>
              )}
              {!loading &&
                diff?.rows.map((row) => (
                  <tr key={row.unit_id} className={row.changed ? "bg-sky-50/30" : ""}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">{row.unit_id}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {row.status_flags.map((f) => (
                          <span
                            key={f}
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              f.includes("F") || f.includes("REJ")
                                ? "bg-amber-100 text-amber-800"
                                : "bg-sky-100 text-sky-800"
                            }`}
                          >
                            {f}
                          </span>
                        ))}
                        {row.status_flags.length === 0 && <span className="text-xs text-slate-400">OK</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {row.changes.length > 0 ? (
                        <div className="space-y-1">
                          {row.changes.map((ch) => (
                            <div key={ch.field} className="inline-flex items-center gap-1.5 mr-3 text-xs">
                              <span className="font-semibold text-slate-700">{ch.field}:</span>
                              <span className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-red-700 line-through">
                                {ch.before === null ? "∅" : String(ch.before)}
                              </span>
                              <ArrowRight className="h-3 w-3 text-slate-400" />
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono font-semibold text-emerald-700">
                                {ch.after === null ? "∅" : String(ch.after)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Sem alterações</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{row.reasons || "—"}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {diff && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
            <span>
              Mostrando página <strong>{diff.page}</strong> de <strong>{diff.total_pages}</strong> ({diff.total} registros)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-slate-300 bg-white p-1 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={page >= diff.total_pages}
                onClick={() => setPage((p) => Math.min(diff.total_pages, p + 1))}
                className="rounded-lg border border-slate-300 bg-white p-1 disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Histórico de Snapshots */}
      {runsHistory.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <History className="h-4 w-4" />
            Histórico de Execuções (Snapshots)
          </div>
          <div className="flex flex-wrap gap-2">
            {runsHistory.slice(0, 8).map((r) => (
              <button
                key={r.run_id}
                type="button"
                onClick={() => onSelectRun(r.run_id)}
                className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                  r.run_id === runId
                    ? "border-sky-400 bg-sky-50 text-sky-900"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <div className="font-mono font-semibold">{r.run_id}</div>
                <div className="text-[11px] text-slate-500">
                  {r.is_sandbox ? "Sandbox 5%" : "Completa"} • {r.status} • {r.run_rows} linhas
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
