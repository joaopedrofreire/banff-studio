import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  CheckCircle2,
  Code2,
  Database,
  FileCheck2,
  FileSpreadsheet,
  Filter,
  GitBranch,
  GripVertical,
  LayoutList,
  Minus,
  Plus,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { api, pickLocalFile, pickSaveFile } from "../api";
import type {
  DatasetInspectResult,
  FriendlyError,
  JobStep,
  ProcedureName,
  StrategyConfig,
  ValidationIssue,
} from "../types";
import {
  createDefaultStep,
  DIAGNOSTIC_PROCS,
  IMPUTATION_PROCS,
  makeStepId,
  PIPELINE_PRESETS,
  PROCEDURE_CATALOG,
  resequenceSteps,
  summarizeStepParams,
} from "./strategy/procedureCatalog";
import { RulesAndControlsStudio } from "./strategy/RulesAndControlsStudio";
import { StepInspectorDrawer } from "./strategy/StepInspectorDrawer";

interface StrategyEditorProps {
  dataset: DatasetInspectResult | null;
  strategy: StrategyConfig;
  onChange: (s: StrategyConfig) => void;
  onError: (err: FriendlyError) => void;
}

export function StrategyEditor({ dataset, strategy, onChange, onError }: StrategyEditorProps) {
  const [view, setView] = useState<"dag" | "rules" | "advanced">("dag");
  const [orientation, setOrientation] = useState<"horizontal" | "vertical">("horizontal");
  const [zoom, setZoom] = useState<number>(100);
  const [selectedSeqno, setSelectedSeqno] = useState<number | null>(strategy.steps[0]?.seqno ?? null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [insertMenuAfterIdx, setInsertMenuAfterIdx] = useState<number | null>(null);
  const [showIssuesPanel, setShowIssuesPanel] = useState(false);

  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [valid, setValid] = useState(true);
  const [xmlFiles, setXmlFiles] = useState<Record<string, string>>({});
  const [selectedXml, setSelectedXml] = useState<string>("jobs.xml");

  const columns = dataset?.columns || [];
  const numericCols = useMemo(
    () => columns.filter((c) => c.name !== strategy.unit_id && c.is_numeric).map((c) => c.name),
    [columns, strategy.unit_id]
  );

  // Mantém seleção sincronizada quando etapas mudam
  useEffect(() => {
    if (strategy.steps.length === 0) {
      setSelectedSeqno(null);
      return;
    }
    if (selectedSeqno === null || !strategy.steps.some((s) => s.seqno === selectedSeqno)) {
      setSelectedSeqno(strategy.steps[0].seqno);
    }
  }, [strategy.steps, selectedSeqno]);

  // Validação estática + linter do DAG
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const colNames = columns.map((c) => c.name);
        const res = await api.validateStrategy(strategy, colNames, dataset?.duplicate_id_count || 0);
        setIssues(res.issues);
        setValid(res.valid);
      } catch {
        // ignora offline
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [strategy, columns, dataset]);

  useEffect(() => {
    if (view === "advanced") {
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
  }, [view, strategy, selectedXml]);

  const sortedSteps = useMemo(
    () => [...strategy.steps].sort((a, b) => a.seqno - b.seqno),
    [strategy.steps]
  );

  const selectedIndex = sortedSteps.findIndex((s) => s.seqno === selectedSeqno);
  const selectedStep = selectedIndex >= 0 ? sortedSteps[selectedIndex] : null;

  function commitSteps(nextSteps: JobStep[], selectIdx?: number) {
    const reseq = resequenceSteps(nextSteps);
    onChange({ ...strategy, steps: reseq });
    if (selectIdx !== undefined && reseq[selectIdx]) {
      setSelectedSeqno(reseq[selectIdx].seqno);
    }
  }

  function insertStepAt(insertPos: number, proc: ProcedureName) {
    const defaultGroup = strategy.edits[0]?.group_id || "DEFAULT";
    const created = createDefaultStep(proc, insertPos + 1, defaultGroup);
    if ((proc === "outlier" || proc === "estimator" || proc === "massimputation") && numericCols.length > 0) {
      created.target_vars = numericCols.slice(0, 2);
    }
    const copy = [...sortedSteps];
    copy.splice(insertPos, 0, created);
    commitSteps(copy, insertPos);
    setInsertMenuAfterIdx(null);
  }

  function updateStepAt(index: number, patch: Partial<JobStep>) {
    const copy = sortedSteps.map((s, i) => (i === index ? { ...s, ...patch } : s));
    onChange({ ...strategy, steps: copy });
  }

  function moveStep(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= sortedSteps.length) return;
    const copy = [...sortedSteps];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    commitSteps(copy, target);
  }

  function reorderByDrag(fromIdx: number, toIdx: number) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    const copy = [...sortedSteps];
    const [item] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, item);
    commitSteps(copy, toIdx);
  }

  function duplicateStep(index: number) {
    const orig = sortedSteps[index];
    if (!orig) return;
    const cloned: JobStep = {
      ...orig,
      step_id: makeStepId(),
      spec_id: null,
      label: `${orig.label || orig.process} (cópia)`,
    };
    const copy = [...sortedSteps];
    copy.splice(index + 1, 0, cloned);
    commitSteps(copy, index + 1);
  }

  function deleteStep(index: number) {
    const copy = sortedSteps.filter((_, i) => i !== index);
    commitSteps(copy, Math.max(0, index - 1));
  }

  function applyPreset(presetId: string) {
    const preset = PIPELINE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const built = preset.build(numericCols);
    onChange({
      ...strategy,
      steps: built.steps,
      edits: strategy.edits.length > 0 ? strategy.edits : built.editsIfEmpty,
    });
    setSelectedSeqno(1);
    setView("dag");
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

  async function handleImportExcel() {
    const picked = await pickLocalFile(["xlsx"], "Importar template Excel do Banff Processor");
    if (!picked) return;
    try {
      const imported = await api.importExcel(picked, strategy.unit_id);
      onChange({ ...imported, steps: resequenceSteps(imported.steps) });
    } catch (e) {
      onError(e as FriendlyError);
    }
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.filter((i) => i.severity === "warning").length;

  return (
    <div className="space-y-4">
      {/* Top Toolbar estilo Databricks Workflows */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setView("dag")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === "dag" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5 text-sky-600" />
              Fluxograma (Pipeline)
            </button>
            <button
              type="button"
              onClick={() => setView("rules")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === "rules" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Regras & Filtros ({strategy.edits.length})
            </button>
            <button
              type="button"
              onClick={() => setView("advanced")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === "advanced" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Code2 className="h-3.5 w-3.5 text-violet-600" />
              XML / Parâmetros Globais
            </button>
          </div>

          {/* Seletor rápido de Templates de Pipeline */}
          <div className="relative">
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) applyPreset(e.target.value);
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300"
            >
              <option value="">✨ Carregar modelo de fluxo...</option>
              {PIPELINE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Controles do Canvas + Status + Excel */}
        <div className="flex flex-wrap items-center gap-2">
          {view === "dag" && (
            <>
              <button
                type="button"
                onClick={() =>
                  setOrientation((o) => (o === "horizontal" ? "vertical" : "horizontal"))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Alternar orientação do fluxograma"
              >
                <LayoutList className="h-3.5 w-3.5" />
                {orientation === "horizontal" ? "Horizontal →" : "Vertical ↓"}
              </button>

              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(75, z - 10))}
                  className="p-1.5 text-slate-600 hover:bg-slate-50"
                  title="Reduzir zoom"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  className="px-2 font-mono text-[11px] text-slate-700"
                  title="Resetar zoom"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(125, z + 10))}
                  className="p-1.5 text-slate-600 hover:bg-slate-50"
                  title="Aumentar zoom"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </>
          )}

          <button
            type="button"
            onClick={() => issues.length > 0 && setShowIssuesPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
              !valid
                ? "border-red-200 bg-red-50 text-red-700"
                : warnCount > 0
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {valid && warnCount === 0 ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5" />
            )}
            {!valid
              ? `${errorCount} erro(s)`
              : warnCount > 0
                ? `Válido (${warnCount} dica${warnCount > 1 ? "s" : ""})`
                : "Fluxo válido"}
          </button>

          <button
            type="button"
            onClick={handleImportExcel}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar .xlsx
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Exportar .xlsx
          </button>
        </div>
      </div>

      {/* Painel expansível de alertas/dicas do linter */}
      {(showIssuesPanel || !valid) && issues.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>Diagnóstico estático do pipeline</span>
            <button
              type="button"
              onClick={() => setShowIssuesPanel(false)}
              className="text-slate-400 hover:text-slate-700"
            >
              Ocultar
            </button>
          </div>
          {issues.map((iss, i) => (
            <div
              key={i}
              className={`rounded-lg border px-3 py-1.5 text-xs ${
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

      {/* VIEW 1: FLUXOGRAMA ESTILO DATABRICKS JOBS */}
      {view === "dag" && (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Paleta esquerda: Catálogo de Blocos */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Catálogo de Tarefas
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Clique para inserir após a etapa selecionada no fluxograma.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-sky-700">1. Diagnóstico & Crítica</p>
              {DIAGNOSTIC_PROCS.map((proc) => {
                const m = PROCEDURE_CATALOG[proc];
                return (
                  <button
                    key={proc}
                    type="button"
                    onClick={() =>
                      insertStepAt(
                        selectedIndex >= 0 ? selectedIndex + 1 : sortedSteps.length,
                        proc
                      )
                    }
                    className="group flex w-full items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-left transition hover:border-sky-300 hover:bg-sky-50/50"
                  >
                    <div className="flex items-start gap-2">
                      <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${m.nodeBar}`} />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{m.title}</div>
                        <div className="font-mono text-[10px] text-slate-500">{m.process}</div>
                      </div>
                    </div>
                    <Plus className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 group-hover:text-sky-600" />
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 pt-1">
              <p className="text-[11px] font-semibold text-emerald-700">2. Imputação & Ajuste</p>
              {IMPUTATION_PROCS.map((proc) => {
                const m = PROCEDURE_CATALOG[proc];
                return (
                  <button
                    key={proc}
                    type="button"
                    onClick={() =>
                      insertStepAt(
                        selectedIndex >= 0 ? selectedIndex + 1 : sortedSteps.length,
                        proc
                      )
                    }
                    className="group flex w-full items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-left transition hover:border-emerald-300 hover:bg-emerald-50/50"
                  >
                    <div className="flex items-start gap-2">
                      <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${m.nodeBar}`} />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{m.title}</div>
                        <div className="font-mono text-[10px] text-slate-500">{m.process}</div>
                      </div>
                    </div>
                    <Plus className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-600" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Centro: Canvas Interativo do Pipeline (DAG) */}
          <div
            className={`relative min-h-[540px] overflow-auto rounded-2xl border border-slate-200 bg-slate-100/80 p-6 shadow-inner ${
              selectedStep ? "lg:col-span-5" : "lg:col-span-9"
            }`}
            style={{
              backgroundImage: "radial-gradient(#cbd5e1 1px, transparent 1px)",
              backgroundSize: "18px 18px",
            }}
          >
            <div
              style={{ transform: `scale(${zoom / 100})`, transformOrigin: "top left" }}
              className={`flex ${
                orientation === "horizontal"
                  ? "flex-row items-center gap-2 pb-6 pr-8"
                  : "mx-auto max-w-md flex-col items-center gap-2 pb-8"
              }`}
            >
              {/* Nó Inicial: Fonte de Dados */}
              <div className="w-56 shrink-0 rounded-2xl border-2 border-slate-300 bg-white/95 p-3.5 shadow-sm">
                <div className="flex items-center gap-2">
                  <div className="rounded-lg bg-slate-900 p-1.5 text-white">
                    <Database className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Entrada (Source)
                    </div>
                    <div className="truncate text-xs font-bold text-slate-900">
                      {dataset ? dataset.file_name : "Base não selecionada"}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1 text-[10px]">
                  <span className="rounded bg-sky-50 px-1.5 py-0.5 font-mono font-semibold text-sky-700">
                    ID: {strategy.unit_id}
                  </span>
                  {dataset && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                      {dataset.total_rows.toLocaleString("pt-BR")} linhas
                    </span>
                  )}
                </div>
              </div>

              {/* Conector + Botão '+' antes da primeira etapa */}
              <ConnectorWithInsert
                orientation={orientation}
                isOpen={insertMenuAfterIdx === -1}
                onToggle={() => setInsertMenuAfterIdx(insertMenuAfterIdx === -1 ? null : -1)}
                onSelectProc={(proc) => insertStepAt(0, proc)}
              />

              {/* Nós de Tarefas do Pipeline */}
              {sortedSteps.map((step, idx) => {
                const meta = PROCEDURE_CATALOG[step.process];
                const isSelected = step.seqno === selectedSeqno;
                const paramChips = summarizeStepParams(step);
                const groupRuleCount = step.edit_group_id
                  ? strategy.edits.filter((r) => (r.group_id || "DEFAULT") === step.edit_group_id).length
                  : 0;

                return (
                  <div
                    key={step.step_id || step.seqno}
                    className={`flex ${
                      orientation === "horizontal" ? "flex-row items-center gap-2" : "flex-col items-center gap-2"
                    }`}
                  >
                    <div
                      draggable
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIndex !== null) reorderByDrag(dragIndex, idx);
                        setDragIndex(null);
                      }}
                      onClick={() => setSelectedSeqno(step.seqno)}
                      className={`group relative w-64 shrink-0 cursor-pointer overflow-hidden rounded-2xl border-2 bg-white transition-all ${
                        isSelected
                          ? "border-sky-500 shadow-lg ring-4 ring-sky-500/15"
                          : "border-slate-200/90 shadow-sm hover:border-slate-300 hover:shadow-md"
                      } ${!step.enabled ? "opacity-55 grayscale" : ""}`}
                    >
                      {/* Barra superior colorida estilo Databricks Task Node */}
                      <div className={`h-1.5 w-full ${meta.nodeBar}`} />

                      <div className="p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <GripVertical className="h-3.5 w-3.5 cursor-grab text-slate-300 group-hover:text-slate-500" />
                            <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                              #{step.seqno}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${meta.accentBg} ${meta.accentText}`}
                            >
                              {step.process}
                            </span>
                          </div>
                          {!step.enabled && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-600">
                              Inativa
                            </span>
                          )}
                        </div>

                        <h4 className="mt-2 truncate text-sm font-bold text-slate-900">
                          {step.label || meta.title}
                        </h4>
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                          {step.notes || meta.desc}
                        </p>

                        {/* Badges de Regras, Filtros e Parâmetros */}
                        <div className="mt-3 flex flex-wrap gap-1 border-t border-slate-100 pt-2.5">
                          {meta.needsEdits && step.edit_group_id && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                groupRuleCount > 0
                                  ? "bg-sky-50 text-sky-700"
                                  : "bg-amber-50 text-amber-800"
                              }`}
                            >
                              <ShieldCheck className="h-2.5 w-2.5" />
                              {step.edit_group_id} ({groupRuleCount})
                            </span>
                          )}
                          {step.control_id && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800">
                              <Filter className="h-2.5 w-2.5" />
                              {step.control_id}
                            </span>
                          )}
                          {paramChips.slice(0, 3).map((chip, ci) => (
                            <span
                              key={ci}
                              className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600"
                            >
                              {chip}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Conector + Botão '+' entre nós */}
                    <ConnectorWithInsert
                      orientation={orientation}
                      isOpen={insertMenuAfterIdx === idx}
                      onToggle={() =>
                        setInsertMenuAfterIdx(insertMenuAfterIdx === idx ? null : idx)
                      }
                      onSelectProc={(proc) => insertStepAt(idx + 1, proc)}
                    />
                  </div>
                );
              })}

              {/* Nó Final: Saída e Auditoria */}
              <div className="w-56 shrink-0 rounded-2xl border-2 border-emerald-300 bg-emerald-50/70 p-3.5 shadow-sm">
                <div className="flex items-center gap-2">
                  <div className="rounded-lg bg-emerald-600 p-1.5 text-white">
                    <FileCheck2 className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      Saída & Auditoria
                    </div>
                    <div className="text-xs font-bold text-slate-900">Base Limpa + Flags</div>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1 font-mono text-[10px] text-emerald-800">
                  <span className="rounded bg-white/90 px-1.5 py-0.5">imputed_data.parq</span>
                  <span className="rounded bg-white/90 px-1.5 py-0.5">seed={strategy.seed}</span>
                </div>
              </div>
            </div>

            {sortedSteps.length === 0 && (
              <div className="mt-6 flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/80 p-8 text-center">
                <Sparkles className="h-7 w-7 text-sky-500" />
                <p className="mt-2 text-sm font-semibold text-slate-800">
                  Seu fluxograma está vazio
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Clique em um bloco no catálogo à esquerda ou carregue o fluxo padrão.
                </p>
                <button
                  type="button"
                  onClick={() => applyPreset("standard_donor")}
                  className="mt-3 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                >
                  Carregar Fluxo Padrão (Crítica + Doador)
                </button>
              </div>
            )}
          </div>

          {/* Direita: Inspetor da Etapa Selecionada */}
          {selectedStep && selectedIndex >= 0 && (
            <div className="lg:col-span-4">
              <StepInspectorDrawer
                step={selectedStep}
                stepIndex={selectedIndex}
                totalSteps={sortedSteps.length}
                columns={columns}
                unitId={strategy.unit_id}
                edits={strategy.edits}
                controls={strategy.controls}
                onUpdateStep={(patch) => updateStepAt(selectedIndex, patch)}
                onMove={(delta) => moveStep(selectedIndex, delta)}
                onDuplicate={() => duplicateStep(selectedIndex)}
                onDelete={() => deleteStep(selectedIndex)}
                onClose={() => setSelectedSeqno(null)}
                onQuickAddRule={(rule) =>
                  onChange({ ...strategy, edits: [...strategy.edits, rule] })
                }
                onQuickAddControl={(ctrl) =>
                  onChange({ ...strategy, controls: [...strategy.controls, ctrl] })
                }
                onOpenRulesStudio={() => setView("rules")}
              />
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: ESTÚDIO DE REGRAS & FILTROS */}
      {view === "rules" && (
        <RulesAndControlsStudio
          columns={columns}
          unitId={strategy.unit_id}
          strategy={strategy}
          onChange={onChange}
        />
      )}

      {/* VIEW 3: AVANÇADO (XML & PARÂMETROS GLOBAIS) */}
      {view === "advanced" && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="grid gap-3 md:grid-cols-4">
            <label className="text-xs font-medium text-slate-600">
              Job ID
              <input
                type="text"
                value={strategy.job_id}
                onChange={(e) => onChange({ ...strategy, job_id: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-sm"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Semente (`seed` reproduzível)
              <input
                type="number"
                value={strategy.seed}
                onChange={(e) => onChange({ ...strategy, seed: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-sm"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Saídas de diagnóstico
              <select
                value={strategy.process_output_type}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    process_output_type: e.target.value as StrategyConfig["process_output_type"],
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              >
                <option value="All">All — Todas as tabelas</option>
                <option value="Minimal">Minimal — Apenas principais</option>
                <option value="Custom">Custom — Personalizado</option>
              </select>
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

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {Object.keys(xmlFiles).map((fname) => (
                <button
                  key={fname}
                  type="button"
                  onClick={() => setSelectedXml(fname)}
                  className={`rounded-lg px-3 py-1 font-mono text-xs font-medium ${
                    selectedXml === fname
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {fname}
                  {strategy.raw_xml_overrides[fname] ? " *" : ""}
                </button>
              ))}
            </div>
            {strategy.raw_xml_overrides[selectedXml] && (
              <button
                type="button"
                onClick={() => {
                  const nextOverrides = { ...strategy.raw_xml_overrides };
                  delete nextOverrides[selectedXml];
                  onChange({ ...strategy, raw_xml_overrides: nextOverrides });
                }}
                className="text-xs font-medium text-amber-700 hover:underline"
              >
                Restaurar XML gerado pelo fluxograma
              </button>
            )}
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
            rows={15}
            className="w-full rounded-xl border border-slate-300 bg-slate-950 p-4 font-mono text-xs text-emerald-300 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>
      )}
    </div>
  );
}

function ConnectorWithInsert({
  orientation,
  isOpen,
  onToggle,
  onSelectProc,
}: {
  orientation: "horizontal" | "vertical";
  isOpen: boolean;
  onToggle: () => void;
  onSelectProc: (proc: ProcedureName) => void;
}) {
  return (
    <div
      className={`relative flex shrink-0 items-center justify-center ${
        orientation === "horizontal" ? "flex-row px-1" : "flex-col py-1"
      }`}
    >
      <div
        className={`bg-slate-300 ${
          orientation === "horizontal" ? "h-0.5 w-4" : "h-4 w-0.5"
        }`}
      />
      <button
        type="button"
        onClick={onToggle}
        title="Inserir etapa aqui"
        className={`flex h-6 w-6 items-center justify-center rounded-full border text-xs transition ${
          isOpen
            ? "border-sky-600 bg-sky-600 text-white shadow"
            : "border-slate-300 bg-white text-slate-500 hover:border-sky-500 hover:text-sky-600"
        }`}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <div
        className={`flex items-center text-slate-400 ${
          orientation === "horizontal" ? "flex-row" : "flex-col"
        }`}
      >
        <div
          className={`bg-slate-300 ${
            orientation === "horizontal" ? "h-0.5 w-3" : "h-3 w-0.5"
          }`}
        />
        {orientation === "horizontal" ? (
          <ArrowRight className="-ml-1 h-3.5 w-3.5" />
        ) : (
          <ArrowDown className="-mt-1 h-3.5 w-3.5" />
        )}
      </div>

      {isOpen && (
        <div className="absolute left-1/2 top-8 z-20 w-56 -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
          <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Inserir etapa aqui
          </p>
          <div className="max-h-60 space-y-0.5 overflow-y-auto">
            {Object.values(PROCEDURE_CATALOG).map((m) => (
              <button
                key={m.process}
                type="button"
                onClick={() => onSelectProc(m.process)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-100"
              >
                <span className={`h-2 w-2 rounded-full ${m.nodeBar}`} />
                <span className="font-medium text-slate-800">{m.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
