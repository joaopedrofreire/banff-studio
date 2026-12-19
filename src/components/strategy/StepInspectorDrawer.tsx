import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Filter,
  Plus,
  ShieldCheck,
  Sliders,
  Trash2,
  X,
} from "lucide-react";
import type {
  ColumnInfo,
  EditRule,
  JobStep,
  ProcedureName,
  ProcessControl,
} from "../../types";
import { PROCEDURE_CATALOG } from "./procedureCatalog";

interface StepInspectorDrawerProps {
  step: JobStep;
  stepIndex: number;
  totalSteps: number;
  columns: ColumnInfo[];
  unitId: string;
  edits: EditRule[];
  controls: ProcessControl[];
  onUpdateStep: (patch: Partial<JobStep>) => void;
  onMove: (delta: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
  onQuickAddRule: (rule: EditRule) => void;
  onQuickAddControl: (ctrl: ProcessControl) => void;
  onOpenRulesStudio: () => void;
}

function ColumnMultiPicker({
  label,
  hint,
  options,
  selected,
  onChange,
}: {
  label: string;
  hint?: string;
  options: ColumnInfo[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  function toggle(name: string) {
    if (selected.includes(name)) {
      onChange(selected.filter((x) => x !== name));
    } else {
      onChange([...selected, name]);
    }
  }

  return (
    <div>
      <label className="block text-xs font-medium text-slate-700">{label}</label>
      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
      {options.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {options.map((col) => {
            const active = selected.includes(col.name);
            return (
              <button
                key={col.name}
                type="button"
                onClick={() => toggle(col.name)}
                className={`rounded-lg border px-2 py-1 font-mono text-[11px] transition ${
                  active
                    ? "border-sky-500 bg-sky-50 font-semibold text-sky-800"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                }`}
              >
                {col.name}
              </button>
            );
          })}
        </div>
      ) : (
        <input
          type="text"
          value={selected.join(", ")}
          onChange={(e) =>
            onChange(
              e.target.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
            )
          }
          placeholder="COLUNA_A, COLUNA_B"
          className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
        />
      )}
    </div>
  );
}

export function StepInspectorDrawer({
  step,
  stepIndex,
  totalSteps,
  columns,
  unitId,
  edits,
  controls,
  onUpdateStep,
  onMove,
  onDuplicate,
  onDelete,
  onClose,
  onQuickAddRule,
  onQuickAddControl,
  onOpenRulesStudio,
}: StepInspectorDrawerProps) {
  const [subTab, setSubTab] = useState<"params" | "rules" | "filter">("params");
  const [newRuleLeft, setNewRuleLeft] = useState("");
  const [newRuleOp, setNewRuleOp] = useState<EditRule["operator"]>(">=");
  const [newRuleRight, setNewRuleRight] = useState("0");
  const [newCtrlCond, setNewCtrlCond] = useState("");
  const [newCtrlAction, setNewCtrlAction] = useState<ProcessControl["action"]>("exclude_where");

  const meta = PROCEDURE_CATALOG[step.process];
  const nonIdCols = columns.filter((c) => c.name !== unitId);
  const numericCols = nonIdCols.filter((c) => c.is_numeric);

  const existingGroups = Array.from(
    new Set(["DEFAULT", ...edits.map((r) => r.group_id || "DEFAULT"), ...(step.edit_group_id ? [step.edit_group_id] : [])])
  );
  const activeGroup = step.edit_group_id || "DEFAULT";
  const groupRules = edits.filter((r) => (r.group_id || "DEFAULT") === activeGroup);

  function handleAddInlineRule() {
    const left = newRuleLeft.trim() || numericCols[0]?.name || "RECEITA";
    const ruleId = `REGRA_${edits.length + 1}`;
    onQuickAddRule({
      edit_id: ruleId,
      group_id: activeGroup,
      left_side: left,
      operator: newRuleOp,
      right_side: newRuleRight.trim() || "0",
      modifier: "",
      description: "",
    });
    if (!step.edit_group_id) {
      onUpdateStep({ edit_group_id: activeGroup });
    }
    setNewRuleLeft("");
  }

  function handleAddInlineControl() {
    if (!newCtrlCond.trim()) return;
    const ctrlId = `FILTRO_${controls.length + 1}`;
    onQuickAddControl({
      control_id: ctrlId,
      target_file: "indata",
      action: newCtrlAction,
      condition: newCtrlCond.trim(),
      description: `Criado na etapa #${step.seqno}`,
    });
    onUpdateStep({ control_id: ctrlId });
    setNewCtrlCond("");
  }

  return (
    <aside className="flex h-full flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Header do Inspetor */}
      <div className="border-b border-slate-200 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${meta.nodeBar}`} />
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-700">
              #{step.seqno}
            </span>
            <span className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium ${meta.accentBg} ${meta.accentText}`}>
              {step.process}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title="Fechar inspetor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <input
          type="text"
          value={step.label}
          onChange={(e) => onUpdateStep({ label: e.target.value })}
          placeholder={meta.title}
          className="mt-2.5 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-semibold text-slate-900 focus:border-sky-500 focus:outline-none"
        />
        <p className="mt-1 text-xs text-slate-500">{meta.desc}</p>

        {/* Barra de ações rápidas de ordem e ciclo de vida */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={stepIndex <= 0}
              onClick={() => onMove(-1)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              title="Mover para antes"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Antes
            </button>
            <button
              type="button"
              disabled={stepIndex >= totalSteps - 1}
              onClick={() => onMove(1)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              title="Mover para depois"
            >
              Depois
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <label className="mr-1 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={step.enabled}
                onChange={(e) => onUpdateStep({ enabled: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600"
              />
              Ativa
            </label>
            <button
              type="button"
              onClick={onDuplicate}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Duplicar etapa"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 hover:text-red-700"
              title="Remover etapa"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Sub-abas do Inspetor */}
      <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50/70 p-1 text-xs font-medium">
        <button
          type="button"
          onClick={() => setSubTab("params")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
            subTab === "params" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Sliders className="h-3.5 w-3.5" />
          Parâmetros
        </button>
        <button
          type="button"
          onClick={() => setSubTab("rules")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
            subTab === "rules" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          Regras ({meta.needsEdits ? groupRules.length : "—"})
        </button>
        <button
          type="button"
          onClick={() => setSubTab("filter")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
            subTab === "filter" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Filter className="h-3.5 w-3.5" />
          Filtro {step.control_id ? "• 1" : ""}
        </button>
      </div>

      {/* Corpo rolável */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {subTab === "params" && (
          <>
            <div>
              <label className="block text-xs font-medium text-slate-700">Tipo de tarefa (Procedimento)</label>
              <select
                value={step.process}
                onChange={(e) => {
                  const nextProc = e.target.value as ProcedureName;
                  const nextMeta = PROCEDURE_CATALOG[nextProc];
                  onUpdateStep({
                    process: nextProc,
                    label: nextMeta.title,
                    edit_group_id: nextMeta.needsEdits ? step.edit_group_id || "DEFAULT" : null,
                  });
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
              >
                {Object.values(PROCEDURE_CATALOG).map((p) => (
                  <option key={p.process} value={p.process}>
                    {p.title} ({p.process})
                  </option>
                ))}
              </select>
            </div>

            {/* Parâmetros específicos por procedimento */}
            {(step.process === "donorimputation" || step.process === "massimputation") && (
              <div className="space-y-3 rounded-xl border border-emerald-100 bg-emerald-50/40 p-3">
                <p className="font-semibold text-emerald-900">Configuração de Doadores (KNN)</p>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-slate-700">
                    Mín. doadores
                    <input
                      type="number"
                      min={1}
                      value={step.min_donors}
                      onChange={(e) => onUpdateStep({ min_donors: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                  <label className="text-slate-700">
                    % mín. pool
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={step.percent_donors}
                      onChange={(e) => onUpdateStep({ percent_donors: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                  <label className="text-slate-700">
                    Limite usos (n)
                    <input
                      type="number"
                      min={1}
                      value={step.n_limit}
                      onChange={(e) => onUpdateStep({ n_limit: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                </div>

                {step.process === "donorimputation" && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-slate-700">
                      Doadores elegíveis
                      <select
                        value={step.elig_don || "any"}
                        onChange={(e) => onUpdateStep({ elig_don: e.target.value as "any" | "original" })}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                      >
                        <option value="any">Qualquer válido (any)</option>
                        <option value="original">Apenas originais sem imputação</option>
                      </select>
                    </label>
                    <label className="mt-5 inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
                      <input
                        type="checkbox"
                        checked={Boolean(step.random_donor)}
                        onChange={(e) => onUpdateStep({ random_donor: e.target.checked })}
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      Sorteio aleatório
                    </label>
                  </div>
                )}

                {step.process === "massimputation" && (
                  <ColumnMultiPicker
                    label="Variáveis a imputar em bloco (must_impute)"
                    options={numericCols}
                    selected={step.target_vars || []}
                    onChange={(next) => onUpdateStep({ target_vars: next })}
                  />
                )}

                <ColumnMultiPicker
                  label="Variáveis de pareamento (must_match)"
                  hint="Colunas usadas para medir proximidade com o doador."
                  options={numericCols.length > 0 ? numericCols : nonIdCols}
                  selected={step.must_match_vars || []}
                  onChange={(next) => onUpdateStep({ must_match_vars: next })}
                />
              </div>
            )}

            {step.process === "errorloc" && (
              <div className="space-y-3 rounded-xl border border-rose-100 bg-rose-50/40 p-3">
                <p className="font-semibold text-rose-900">Localização de Erros (Fellegi-Holt)</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-slate-700">
                    Cardinalidade máx.
                    <input
                      type="number"
                      min={1}
                      placeholder="Auto"
                      value={step.cardinality ?? ""}
                      onChange={(e) =>
                        onUpdateStep({ cardinality: e.target.value ? Number(e.target.value) : null })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                  <label className="text-slate-700">
                    Tempo máx./linha (s)
                    <input
                      type="number"
                      min={0.1}
                      step={0.5}
                      value={step.time_per_obs ?? 20}
                      onChange={(e) => onUpdateStep({ time_per_obs: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                </div>
              </div>
            )}

            {step.process === "outlier" && (
              <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
                <p className="font-semibold text-amber-900">Detecção de Outliers</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-slate-700">
                    Método
                    <select
                      value={step.outlier_method ?? "HB"}
                      onChange={(e) => onUpdateStep({ outlier_method: e.target.value as "HB" | "SG" })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="HB">Hidiroglou-Berthelot (HB)</option>
                      <option value="SG">Sigma-Gap (SG)</option>
                    </select>
                  </label>
                  <label className="text-slate-700">
                    Mín. observações
                    <input
                      type="number"
                      min={3}
                      value={step.min_obs ?? 5}
                      onChange={(e) => onUpdateStep({ min_obs: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-slate-700">
                    Multiplicador Imputação (MII)
                    <input
                      type="number"
                      step={0.5}
                      value={step.mii ?? 4}
                      onChange={(e) => onUpdateStep({ mii: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                  <label className="text-slate-700">
                    Multiplicador Exclusão (MEI)
                    <input
                      type="number"
                      step={0.5}
                      value={step.mei ?? 2.5}
                      onChange={(e) => onUpdateStep({ mei: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                </div>
                <ColumnMultiPicker
                  label="Variáveis analisadas (varid)"
                  options={numericCols}
                  selected={step.target_vars || []}
                  onChange={(next) => onUpdateStep({ target_vars: next })}
                />
              </div>
            )}

            {step.process === "prorate" && (
              <div className="space-y-3 rounded-xl border border-cyan-200 bg-cyan-50/40 p-3">
                <p className="font-semibold text-cyan-900">Rateio Proporcional (Prorate)</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-slate-700">
                    Método
                    <select
                      value={step.prorate_method ?? "BASIC"}
                      onChange={(e) => onUpdateStep({ prorate_method: e.target.value as "BASIC" | "SCALING" })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="BASIC">BASIC</option>
                      <option value="SCALING">SCALING</option>
                    </select>
                  </label>
                  <label className="text-slate-700">
                    Casas decimais
                    <input
                      type="number"
                      min={0}
                      max={9}
                      value={step.prorate_decimal ?? 2}
                      onChange={(e) => onUpdateStep({ prorate_decimal: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-slate-700">
                    Limite inferior (fator)
                    <input
                      type="number"
                      step={0.1}
                      value={step.lower_bound ?? 0}
                      onChange={(e) => onUpdateStep({ lower_bound: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                  <label className="text-slate-700">
                    Limite superior (fator)
                    <input
                      type="number"
                      step={0.5}
                      value={step.upper_bound ?? 10}
                      onChange={(e) => onUpdateStep({ upper_bound: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                    />
                  </label>
                </div>
              </div>
            )}

            {step.process === "estimator" && (
              <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/40 p-3">
                <p className="font-semibold text-violet-900">Estimador / Modelo</p>
                <label className="block text-slate-700">
                  Algoritmo
                  <select
                    value={step.estimator_algorithm ?? "CURMEAN"}
                    onChange={(e) =>
                      onUpdateStep({
                        estimator_algorithm: e.target.value as "CURMEAN" | "PREVV" | "CURRATIO" | "LR",
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                  >
                    <option value="CURMEAN">CURMEAN — Média do estrato atual</option>
                    <option value="CURRATIO">CURRATIO — Razão com variável auxiliar</option>
                    <option value="LR">LR — Regressão linear</option>
                    <option value="PREVV">PREVV — Valor histórico anterior</option>
                  </select>
                </label>
                <ColumnMultiPicker
                  label="Variáveis a estimar (fieldid)"
                  options={numericCols}
                  selected={step.target_vars || []}
                  onChange={(next) => onUpdateStep({ target_vars: next })}
                />
                <ColumnMultiPicker
                  label="Variáveis auxiliares (preditoras)"
                  options={numericCols}
                  selected={step.aux_vars || []}
                  onChange={(next) => onUpdateStep({ aux_vars: next })}
                />
              </div>
            )}

            {/* Estratificação (BY) e valores negativos */}
            <ColumnMultiPicker
              label="Agrupar / Estratificar por (BY)"
              hint="Executa a etapa separadamente dentro de cada grupo (ex.: SETOR, UF)."
              options={nonIdCols}
              selected={step.by_vars || []}
              onChange={(next) => onUpdateStep({ by_vars: next })}
            />

            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(step.accept_negative)}
                onChange={(e) => onUpdateStep({ accept_negative: e.target.checked })}
                className="rounded border-slate-300 text-sky-600"
              />
              Permitir valores negativos naturalmente (`acceptnegative = y`)
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700">Notas da etapa</label>
              <textarea
                rows={2}
                value={step.notes}
                onChange={(e) => onUpdateStep({ notes: e.target.value })}
                placeholder="Documente o objetivo desta etapa no pipeline..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </>
        )}

        {subTab === "rules" && (
          <div className="space-y-3">
            {!meta.needsEdits ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-600">
                O procedimento <code>{step.process}</code> não utiliza grupos de regras de crítica (`editgroupid`).
              </div>
            ) : (
              <>
                <div>
                  <div className="flex items-center justify-between">
                    <label className="font-medium text-slate-700">Grupo de Regras vinculado</label>
                    <button
                      type="button"
                      onClick={onOpenRulesStudio}
                      className="text-[11px] font-semibold text-sky-600 hover:underline"
                    >
                      Abrir Estúdio de Regras →
                    </button>
                  </div>
                  <select
                    value={step.edit_group_id || "DEFAULT"}
                    onChange={(e) => onUpdateStep({ edit_group_id: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  >
                    {existingGroups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <p className="font-medium text-slate-700">
                    Regras no grupo <code className="text-sky-700">{activeGroup}</code> ({groupRules.length})
                  </p>
                  {groupRules.map((r) => (
                    <div
                      key={r.edit_id}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px]"
                    >
                      <span className="font-bold text-slate-700">{r.edit_id}:</span>{" "}
                      <span className="text-slate-900">
                        {r.modifier ? `${r.modifier} ` : ""}
                        {r.left_side} {r.operator} {r.right_side};
                      </span>
                    </div>
                  ))}
                  {groupRules.length === 0 && (
                    <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-slate-500">
                      Nenhuma regra neste grupo ainda.
                    </p>
                  )}
                </div>

                {/* Adição rápida inline */}
                <div className="space-y-2 rounded-xl border border-sky-100 bg-sky-50/50 p-3">
                  <p className="font-semibold text-sky-900">Adicionar regra rápida em {activeGroup}</p>
                  {numericCols.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {numericCols.map((c) => (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() =>
                            setNewRuleLeft((prev) => (prev ? `${prev} + ${c.name}` : c.name))
                          }
                          className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-sky-700 shadow-sm hover:bg-sky-100"
                        >
                          +{c.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-12 gap-1.5">
                    <input
                      type="text"
                      value={newRuleLeft}
                      onChange={(e) => setNewRuleLeft(e.target.value)}
                      placeholder={numericCols[0]?.name || "RECEITA"}
                      className="col-span-6 rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                    <select
                      value={newRuleOp}
                      onChange={(e) => setNewRuleOp(e.target.value as EditRule["operator"])}
                      className="col-span-3 rounded-lg border border-slate-300 bg-white px-1 py-1 font-mono"
                    >
                      {["=", "!=", "<", "<=", ">", ">="].map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newRuleRight}
                      onChange={(e) => setNewRuleRight(e.target.value)}
                      placeholder="0"
                      className="col-span-3 rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddInlineRule}
                    className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-sky-600 py-1.5 font-medium text-white hover:bg-sky-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Incluir regra neste grupo
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {subTab === "filter" && (
          <div className="space-y-3">
            <div>
              <label className="block font-medium text-slate-700">
                Filtro de Entrada da Etapa (`Process Control`)
              </label>
              <p className="text-[11px] text-slate-500">
                Permite excluir ou manter registros específicos apenas durante esta etapa (ex.: não usar certos setores como doadores).
              </p>
              <select
                value={step.control_id || ""}
                onChange={(e) => onUpdateStep({ control_id: e.target.value || null })}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              >
                <option value="">Sem filtro (processar toda a base)</option>
                {controls.map((c) => (
                  <option key={c.control_id} value={c.control_id}>
                    {c.control_id} — {c.action}: {c.condition}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="font-semibold text-slate-800">Criar novo filtro para esta etapa</p>
              <select
                value={newCtrlAction}
                onChange={(e) => setNewCtrlAction(e.target.value as ProcessControl["action"])}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
              >
                <option value="exclude_where">Excluir registros onde (exclude_where)</option>
                <option value="keep_where">Manter apenas onde (keep_where)</option>
              </select>
              <input
                type="text"
                value={newCtrlCond}
                onChange={(e) => setNewCtrlCond(e.target.value)}
                placeholder="Ex.: SETOR = 'AGR' OR RECEITA > 9000000"
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
              />
              <button
                type="button"
                disabled={!newCtrlCond.trim()}
                onClick={handleAddInlineControl}
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-slate-900 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Criar e vincular filtro
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
