import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Code2, FileSpreadsheet, Info, Plus, Sliders, Trash2 } from "lucide-react";
import { api, pickSaveFile } from "../api";
import type { DatasetInspectResult, EditRule, FriendlyError, ProcedureName, StrategyConfig, ValidationIssue } from "../types";

const PROC_LABELS: Record<ProcedureName, { title: string; tech: string; desc: string }> = {
  editstats: { title: "Diagnóstico de regras", tech: "editstats", desc: "Analisa aprovação/rejeição das regras antes da correção." },
  verifyedits: { title: "Verificação lógica", tech: "verifyedits", desc: "Checa contradições e redundâncias entre regras." },
  errorloc: { title: "Localização de erros", tech: "errorloc", desc: "Aponta o menor conjunto de campos com problema (status FTI)." },
  donorimputation: { title: "Imputação por doador", tech: "donorimputation", desc: "Substitui valores inválidos copiando de um registro válido próximo." },
  estimator: { title: "Imputação por estimador", tech: "estimator", desc: "Aplica modelos lineares/razão/média histórica." },
  deterministic: { title: "Ajuste determinístico", tech: "deterministic", desc: "Corrige valores quando só há uma solução matemática possível." },
  prorate: { title: "Rateio proporcional", tech: "prorate", desc: "Ajusta parcelas para bater com o total informado." },
  outlier: { title: "Detecção de outliers", tech: "outlier", desc: "Marca valores extremos fora da distribuição esperada." },
  massimputation: { title: "Imputação em massa", tech: "massimputation", desc: "Preenche variáveis inteiramente ausentes em subamostras." },
};

interface StrategyEditorProps {
  dataset: DatasetInspectResult | null;
  strategy: StrategyConfig;
  onChange: (s: StrategyConfig) => void;
  onError: (err: FriendlyError) => void;
}

export function StrategyEditor({ dataset, strategy, onChange, onError }: StrategyEditorProps) {
  const [tab, setTab] = useState<"guided" | "advanced">("guided");
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [valid, setValid] = useState(true);
  const [xmlFiles, setXmlFiles] = useState<Record<string, string>>({});
  const [selectedXml, setSelectedXml] = useState<string>("jobs.xml");

  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const cols = dataset?.columns.map((c) => c.name) || [];
        const res = await api.validateStrategy(strategy, cols, dataset?.duplicate_id_count || 0);
        setIssues(res.issues);
        setValid(res.valid);
      } catch {
        // ignora durante digitação offline
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [strategy, dataset]);

  useEffect(() => {
    if (tab === "advanced") {
      api
        .strategyToXml(strategy)
        .then((res) => {
          setXmlFiles(res.files);
          if (!res.files[selectedXml]) {
            const first = Object.keys(res.files)[0];
            if (first) setSelectedXml(first);
          }
        })
        .catch(() => {});
    }
  }, [tab, strategy]);

  function addEdit() {
    const col = dataset?.columns.find((c) => c.is_numeric)?.name || "RECEITA";
    const next: EditRule = {
      edit_id: `REGRA_${strategy.edits.length + 1}`,
      left_side: col,
      operator: ">=",
      right_side: "0",
      modifier: "",
      description: "",
    };
    onChange({ ...strategy, edits: [...strategy.edits, next] });
  }

  function updateEdit(idx: number, patch: Partial<EditRule>) {
    const edits = strategy.edits.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    onChange({ ...strategy, edits });
  }

  function removeEdit(idx: number) {
    onChange({ ...strategy, edits: strategy.edits.filter((_, i) => i !== idx) });
  }

  async function handleExportExcel() {
    const dest = (await pickSaveFile(`${strategy.job_id}.xlsx`, ["xlsx"])) || `./${strategy.job_id}.xlsx`;
    try {
      const res = await api.exportExcel(dest, strategy);
      alert(`Planilha exportada com sucesso em:\n${res.exported_path}`);
    } catch (e) {
      onError(e as FriendlyError);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setTab("guided")}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium ${
              tab === "guided" ? "bg-sky-600 text-white" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Sliders className="h-4 w-4" />
            Modo Guiado
          </button>
          <button
            type="button"
            onClick={() => setTab("advanced")}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium ${
              tab === "advanced" ? "bg-sky-600 text-white" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Code2 className="h-4 w-4" />
            Avançado (XML / Excel)
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              valid ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
            }`}
          >
            {valid ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
            {valid ? "Pronto para executar" : `${issues.filter((i) => i.severity === "error").length} erro(s) de validação`}
          </span>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Exportar .xlsx
          </button>
        </div>
      </div>

      {issues.length > 0 && (
        <div className="space-y-1.5">
          {issues.map((iss, i) => (
            <div
              key={i}
              className={`rounded-lg border px-3 py-2 text-xs ${
                iss.severity === "error"
                  ? "border-red-200 bg-red-50 text-red-800"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              <strong>{iss.field}:</strong> {iss.message}
            </div>
          ))}
        </div>
      )}

      {tab === "guided" ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Etapas da Estratégia */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">Etapas do Processamento</h3>
            <p className="mt-0.5 text-xs text-slate-500">Ative ou ajuste a ordem dos procedimentos estatísticos.</p>
            <div className="mt-4 space-y-3">
              {strategy.steps.map((step, idx) => {
                const meta = PROC_LABELS[step.process];
                return (
                  <div key={step.seqno} className="rounded-xl border border-slate-200 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={step.enabled}
                          onChange={(e) => {
                            const steps = strategy.steps.map((s, i) => (i === idx ? { ...s, enabled: e.target.checked } : s));
                            onChange({ ...strategy, steps });
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-sky-600"
                        />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-slate-900">
                              {step.seqno}. {meta.title}
                            </span>
                            <span
                              title={`Procedimento técnico: ${meta.tech}`}
                              className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                            >
                              <Info className="h-2.5 w-2.5" />
                              {meta.tech}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">{meta.desc}</p>
                        </div>
                      </label>
                    </div>
                    {step.process === "donorimputation" && step.enabled && (
                      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">
                        <label className="text-[11px] text-slate-600">
                          Mín. doadores
                          <input
                            type="number"
                            min={1}
                            value={step.min_donors}
                            onChange={(e) => {
                              const steps = strategy.steps.map((s, i) => (i === idx ? { ...s, min_donors: Number(e.target.value) } : s));
                              onChange({ ...strategy, steps });
                            }}
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          />
                        </label>
                        <label className="text-[11px] text-slate-600">
                          % doadores
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={step.percent_donors}
                            onChange={(e) => {
                              const steps = strategy.steps.map((s, i) => (i === idx ? { ...s, percent_donors: Number(e.target.value) } : s));
                              onChange({ ...strategy, steps });
                            }}
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          />
                        </label>
                        <label className="text-[11px] text-slate-600">
                          Limite (n)
                          <input
                            type="number"
                            min={1}
                            value={step.n_limit}
                            onChange={(e) => {
                              const steps = strategy.steps.map((s, i) => (i === idx ? { ...s, n_limit: Number(e.target.value) } : s));
                              onChange({ ...strategy, steps });
                            }}
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Regras de Crítica (Edits) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Regras de Crítica</h3>
                <p className="text-xs text-slate-500">Defina as condições que todo registro válido deve obedecer.</p>
              </div>
              <button
                type="button"
                onClick={addEdit}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova regra
              </button>
            </div>
            <div className="mt-4 space-y-3">
              {strategy.edits.map((rule, idx) => (
                <div key={idx} className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={rule.edit_id}
                      onChange={(e) => updateEdit(idx, { edit_id: e.target.value })}
                      className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-mono font-medium"
                      placeholder="ID_DA_REGRA"
                    />
                    <button
                      type="button"
                      onClick={() => removeEdit(idx)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={rule.left_side}
                      onChange={(e) => updateEdit(idx, { left_side: e.target.value })}
                      className="col-span-5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                      placeholder="RECEITA - CUSTO"
                    />
                    <select
                      value={rule.operator}
                      onChange={(e) => updateEdit(idx, { operator: e.target.value as EditRule["operator"] })}
                      className="col-span-2 rounded-lg border border-slate-300 px-1.5 py-1.5 text-xs font-mono"
                    >
                      {["=", "!=", "<", "<=", ">", ">="].map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={rule.right_side}
                      onChange={(e) => updateEdit(idx, { right_side: e.target.value })}
                      className="col-span-5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                      placeholder="0"
                    />
                  </div>
                </div>
              ))}
              {strategy.edits.length === 0 && (
                <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  Nenhuma regra cadastrada. Clique em "Nova regra" para começar.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-xs font-medium text-slate-600">
              Job ID
              <input
                type="text"
                value={strategy.job_id}
                onChange={(e) => onChange({ ...strategy, job_id: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Semente (seed reproduzível)
              <input
                type="number"
                value={strategy.seed}
                onChange={(e) => onChange({ ...strategy, seed: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Nível de Log
              <select
                value={strategy.log_level}
                onChange={(e) => onChange({ ...strategy, log_level: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              >
                <option value={0}>0 — Mínimo</option>
                <option value={1}>1 — Básico</option>
                <option value={2}>2 — Padrão</option>
                <option value={3}>3 — Detalhado</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            {Object.keys(xmlFiles).map((fname) => (
              <button
                key={fname}
                type="button"
                onClick={() => setSelectedXml(fname)}
                className={`rounded-lg px-3 py-1 text-xs font-mono font-medium ${
                  selectedXml === fname ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {fname}
              </button>
            ))}
          </div>

          <textarea
            value={strategy.raw_xml_overrides[selectedXml] ?? xmlFiles[selectedXml] ?? ""}
            onChange={(e) =>
              onChange({
                ...strategy,
                raw_xml_overrides: {
                  ...strategy.raw_xml_overrides,
                  [selectedXml]: e.target.value,
                },
              })
            }
            rows={14}
            className="w-full rounded-xl border border-slate-300 bg-slate-950 p-4 font-mono text-xs text-emerald-300 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>
      )}
    </div>
  );
}
