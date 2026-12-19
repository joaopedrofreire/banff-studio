import { useState } from "react";
import { AlertCircle, CheckCircle2, FileSpreadsheet, FolderOpen, Sparkles, ArrowRight } from "lucide-react";
import { api, isTauriRuntime, pickLocalFile } from "../api";
import type { DatasetInspectResult, FriendlyError, StrategyConfig } from "../types";

interface NewProjectWizardProps {
  dataset: DatasetInspectResult | null;
  strategy: StrategyConfig;
  onDatasetLoaded: (ds: DatasetInspectResult) => void;
  onStrategyChange: (s: StrategyConfig) => void;
  onError: (err: FriendlyError) => void;
  onComplete: () => void;
}

export function NewProjectWizard({
  dataset,
  strategy,
  onDatasetLoaded,
  onStrategyChange,
  onError,
  onComplete,
}: NewProjectWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(dataset ? 2 : 1);
  const [manualPath, setManualPath] = useState(dataset?.file_path || "");
  const [loading, setLoading] = useState(false);

  async function inspect(path: string, unitId?: string | null) {
    if (!path.trim()) return;
    setLoading(true);
    try {
      const res = await api.inspectDataset(path.trim(), unitId);
      onDatasetLoaded(res);
      onStrategyChange({
        ...strategy,
        unit_id: res.active_id || res.suggested_id || strategy.unit_id,
      });
      setManualPath(res.file_path);
      setStep(2);
    } catch (e) {
      onError(e as FriendlyError);
    } finally {
      setLoading(false);
    }
  }

  async function handlePickDataFile() {
    const picked = await pickLocalFile(["csv", "parquet", "parq", "xlsx", "xls"], "Selecionar base de dados");
    if (picked) {
      await inspect(picked);
    }
  }

  async function handleImportStrategyExcel() {
    const picked = await pickLocalFile(["xlsx"], "Importar estratégia Excel do Banff Processor");
    if (!picked) return;
    setLoading(true);
    try {
      const imported = await api.importExcel(picked, strategy.unit_id);
      onStrategyChange(imported);
      onComplete();
    } catch (e) {
      onError(e as FriendlyError);
    } finally {
      setLoading(false);
    }
  }

  function loadDefaultGuided() {
    const numCols = (dataset?.columns || []).filter((c) => c.is_numeric).map((c) => c.name);
    const firstVar = numCols[0] || "RECEITA";
    onStrategyChange({
      ...strategy,
      job_id: "estrategia_padrao",
      unit_id: dataset?.active_id || dataset?.suggested_id || "IDENT",
      edits: [
        {
          edit_id: "REGRA_POS",
          left_side: firstVar,
          operator: ">=",
          right_side: "0",
          modifier: "",
          description: `${firstVar} não pode ser negativo`,
        },
      ],
      controls: [],
      steps: [
        {
          seqno: 1,
          process: "editstats",
          label: "Diagnóstico das regras",
          enabled: true,
          edit_group_id: "DEFAULT",
          min_donors: 3,
          percent_donors: 10,
          n_limit: 5,
          must_match_vars: [],
          notes: "Conta quantos registros aprovam ou reprovam cada regra.",
        },
        {
          seqno: 2,
          process: "errorloc",
          label: "Localização de erros",
          enabled: true,
          edit_group_id: "DEFAULT",
          min_donors: 3,
          percent_donors: 10,
          n_limit: 5,
          must_match_vars: [],
          notes: "Identifica o menor conjunto de campos que precisa ser ajustado.",
        },
        {
          seqno: 3,
          process: "donorimputation",
          label: "Imputação por doador",
          enabled: true,
          edit_group_id: "DEFAULT",
          spec_id: "DON_3",
          min_donors: 3,
          percent_donors: 10,
          n_limit: 5,
          must_match_vars: [],
          notes: "Preenche valores inválidos/ausentes usando registros semelhantes válidos.",
        },
      ],
    });
    onComplete();
  }

  return (
    <div className="space-y-6">
      {/* Indicador dos 3 passos */}
      <div className="flex items-center gap-3">
        {[
          { n: 1, title: "Selecionar base" },
          { n: 2, title: "Validar schema e ID" },
          { n: 3, title: "Escolher estratégia" },
        ].map((item, idx) => (
          <div key={item.n} className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => (item.n === 1 || dataset) && setStep(item.n as 1 | 2 | 3)}
              className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition ${
                step === item.n
                  ? "bg-sky-600 text-white shadow-sm"
                  : step > item.n
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-white text-slate-500 border border-slate-200"
              }`}
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/20 text-xs font-bold">
                {step > item.n ? "✓" : item.n}
              </span>
              {item.title}
            </button>
            {idx < 2 && <div className="h-px w-8 bg-slate-200" />}
          </div>
        ))}
      </div>

      {step === 1 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">1. Selecione sua base de dados local</h2>
          <p className="mt-1 text-sm text-slate-600">
            Os dados permanecem 100% no seu computador. Formatos aceitos: <strong>CSV</strong>, <strong>Parquet</strong> e <strong>XLSX</strong>.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {isTauriRuntime() && (
              <button
                type="button"
                onClick={handlePickDataFile}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
              >
                <FolderOpen className="h-4 w-4" />
                Procurar no computador...
              </button>
            )}
          </div>

          <div className="mt-4">
            <label className="block text-xs font-medium text-slate-600">
              Caminho completo do arquivo local
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                type="text"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                placeholder="/caminho/para/empresas_sinteticas.csv"
                className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
              />
              <button
                type="button"
                onClick={() => inspect(manualPath)}
                disabled={loading || !manualPath.trim()}
                className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {loading ? "Analisando..." : "Analisar arquivo"}
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 2 && dataset && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">2. Conferência de colunas e identificador único (ID)</h2>
              <p className="text-sm text-slate-600">
                <strong>{dataset.file_name}</strong> — {dataset.total_rows.toLocaleString("pt-BR")} linhas • {dataset.column_count} colunas
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-600">Coluna de ID:</label>
              <select
                value={dataset.active_id || ""}
                onChange={(e) => inspect(dataset.file_path, e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
              >
                {dataset.columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} {c.name === dataset.suggested_id ? "(sugerido)" : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {dataset.warnings.length > 0 ? (
            <div className="space-y-2">
              {dataset.warnings.map((w, i) => (
                <div
                  key={i}
                  className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm ${
                    w.severity === "error"
                      ? "border-red-200 bg-red-50 text-red-800"
                      : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              Nenhum problema de ID duplicado ou incompatibilidade de tipo detectado.
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Coluna</th>
                  <th className="px-3 py-2">Tipo</th>
                  <th className="px-3 py-2">Ausentes</th>
                  <th className="px-3 py-2">Distintos</th>
                  <th className="px-3 py-2">Amostra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dataset.columns.map((c) => (
                  <tr key={c.name} className={c.numeric_as_text ? "bg-amber-50/50" : ""}>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {c.name}
                      {c.name === dataset.active_id && (
                        <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">ID</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-600">{c.dtype}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {c.null_count} ({c.null_pct}%)
                    </td>
                    <td className="px-3 py-2 text-slate-600">{c.distinct_count}</td>
                    <td className="px-3 py-2 text-xs text-slate-500">{c.sample_values.filter(Boolean).slice(0, 3).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-sky-700"
            >
              Continuar para estratégia
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-4 md:grid-cols-2">
          <button
            type="button"
            onClick={loadDefaultGuided}
            className="flex flex-col items-start rounded-2xl border border-sky-200 bg-white p-6 text-left shadow-sm transition hover:border-sky-400 hover:shadow"
          >
            <div className="rounded-xl bg-sky-50 p-3 text-sky-600">
              <Sparkles className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">Iniciar estratégia guiada (Recomendado)</h3>
            <p className="mt-1 text-sm text-slate-600">
              Cria automaticamente um fluxo básico com diagnóstico de regras, localização de erros e imputação por doador.
            </p>
          </button>

          <button
            type="button"
            onClick={handleImportStrategyExcel}
            className="flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm transition hover:border-slate-400 hover:shadow"
          >
            <div className="rounded-xl bg-emerald-50 p-3 text-emerald-600">
              <FileSpreadsheet className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">Importar planilha Excel (.xlsx)</h3>
            <p className="mt-1 text-sm text-slate-600">
              Carregue um template compatível com o <code>banffprocessor</code> para editar e executar visualmente.
            </p>
          </button>
        </div>
      )}
    </div>
  );
}
