import { useState } from "react";
import { Filter, FolderPlus, Plus, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import type { ColumnInfo, EditRule, ProcessControl, StrategyConfig } from "../../types";

interface RulesAndControlsStudioProps {
  columns: ColumnInfo[];
  unitId: string;
  strategy: StrategyConfig;
  onChange: (next: StrategyConfig) => void;
}

export function RulesAndControlsStudio({
  columns,
  unitId,
  strategy,
  onChange,
}: RulesAndControlsStudioProps) {
  const [selectedGroup, setSelectedGroup] = useState<string>("ALL");
  const [newGroupName, setNewGroupName] = useState("");
  const [customGroups, setCustomGroups] = useState<string[]>([]);

  const numericCols = columns.filter((c) => c.name !== unitId && c.is_numeric);
  const allCols = columns.filter((c) => c.name !== unitId);

  const groups = Array.from(
    new Set([
      "DEFAULT",
      ...customGroups,
      ...strategy.edits.map((e) => e.group_id || "DEFAULT"),
    ])
  );

  function addGroup() {
    const clean = newGroupName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
    if (!clean) return;
    if (!groups.includes(clean)) {
      setCustomGroups((prev) => [...prev, clean]);
    }
    setSelectedGroup(clean);
    setNewGroupName("");
  }

  function addRuleTemplate(kind: "non_neg" | "diff" | "sum") {
    const targetGroup = selectedGroup === "ALL" ? "DEFAULT" : selectedGroup;
    const c1 = numericCols[0]?.name || "RECEITA";
    const c2 = numericCols[1]?.name || "CUSTO";
    const c3 = numericCols[2]?.name || "DESPESA";

    let left = c1;
    let op: EditRule["operator"] = ">=";
    let right = "0";
    let desc = `${c1} não pode ser negativo`;

    if (kind === "diff") {
      left = `${c1} - ${c2}`;
      op = ">=";
      right = "0";
      desc = `${c1} maior ou igual a ${c2}`;
    } else if (kind === "sum") {
      left = `${c2} + ${c3}`;
      op = "<=";
      right = c1;
      desc = `Soma das partes compatível com ${c1}`;
    }

    const next: EditRule = {
      edit_id: `REGRA_${strategy.edits.length + 1}`,
      group_id: targetGroup,
      left_side: left,
      operator: op,
      right_side: right,
      modifier: "",
      description: desc,
    };
    onChange({ ...strategy, edits: [...strategy.edits, next] });
  }

  function updateRule(idx: number, patch: Partial<EditRule>) {
    const edits = strategy.edits.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    onChange({ ...strategy, edits });
  }

  function removeRule(idx: number) {
    onChange({ ...strategy, edits: strategy.edits.filter((_, i) => i !== idx) });
  }

  function addControl() {
    const col = allCols[0]?.name || "SETOR";
    const next: ProcessControl = {
      control_id: `FILTRO_${strategy.controls.length + 1}`,
      target_file: "indata",
      action: "exclude_where",
      condition: `${col} IS NULL`,
      description: "",
    };
    onChange({ ...strategy, controls: [...strategy.controls, next] });
  }

  function updateControl(idx: number, patch: Partial<ProcessControl>) {
    const controls = strategy.controls.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    onChange({ ...strategy, controls });
  }

  function removeControl(idx: number) {
    const removedId = strategy.controls[idx]?.control_id;
    const controls = strategy.controls.filter((_, i) => i !== idx);
    const steps = strategy.steps.map((s) => (s.control_id === removedId ? { ...s, control_id: null } : s));
    onChange({ ...strategy, controls, steps });
  }

  const visibleEdits = strategy.edits
    .map((rule, idx) => ({ rule, idx }))
    .filter(({ rule }) => selectedGroup === "ALL" || (rule.group_id || "DEFAULT") === selectedGroup);

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Coluna principal: Grupos e Regras de Crítica */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="rounded-lg bg-sky-50 p-2 text-sky-600">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Grupos de Regras de Crítica (`Edits`)</h3>
              <p className="text-xs text-slate-500">
                Organize regras em grupos (ex.: <code>DEFAULT</code>, <code>BALANCO</code>) e vincule cada grupo às etapas do fluxograma.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="NOVO_GRUPO"
              className="w-32 rounded-lg border border-slate-300 px-2.5 py-1 font-mono text-xs uppercase"
            />
            <button
              type="button"
              onClick={addGroup}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Criar grupo
            </button>
          </div>
        </div>

        {/* Filtro por Grupo + Templates rápidos */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedGroup("ALL")}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                selectedGroup === "ALL" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              Todos ({strategy.edits.length})
            </button>
            {groups.map((g) => {
              const cnt = strategy.edits.filter((r) => (r.group_id || "DEFAULT") === g).length;
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSelectedGroup(g)}
                  className={`rounded-full px-3 py-1 font-mono text-xs font-medium ${
                    selectedGroup === g ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {g} ({cnt})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
              <Sparkles className="h-3 w-3 text-amber-500" />
              Modelos:
            </span>
            <button
              type="button"
              onClick={() => addRuleTemplate("non_neg")}
              className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
            >
              + Não-negativo
            </button>
            <button
              type="button"
              onClick={() => addRuleTemplate("diff")}
              className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
            >
              + Receita ≥ Custo
            </button>
            <button
              type="button"
              onClick={() => addRuleTemplate("sum")}
              className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
            >
              + Soma das partes
            </button>
          </div>
        </div>

        {/* Lista de Regras */}
        <div className="space-y-3">
          {visibleEdits.map(({ rule, idx }) => (
            <div key={idx} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/40 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={rule.edit_id}
                    onChange={(e) => updateRule(idx, { edit_id: e.target.value })}
                    className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs font-bold"
                    placeholder="ID_REGRA"
                  />
                  <select
                    value={rule.group_id || "DEFAULT"}
                    onChange={(e) => updateRule(idx, { group_id: e.target.value })}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-sky-700"
                    title="Grupo da regra"
                  >
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        Grupo: {g}
                      </option>
                    ))}
                  </select>
                  <select
                    value={rule.modifier}
                    onChange={(e) => updateRule(idx, { modifier: e.target.value as EditRule["modifier"] })}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value="">Padrão (PASS)</option>
                    <option value="PASS">PASS (Condição válida)</option>
                    <option value="FAIL">FAIL (Condição de erro)</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => removeRule(idx)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  value={rule.left_side}
                  onChange={(e) => updateRule(idx, { left_side: e.target.value })}
                  className="col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  placeholder="RECEITA - CUSTO"
                />
                <select
                  value={rule.operator}
                  onChange={(e) => updateRule(idx, { operator: e.target.value as EditRule["operator"] })}
                  className="col-span-2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-center font-mono text-xs font-bold"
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
                  onChange={(e) => updateRule(idx, { right_side: e.target.value })}
                  className="col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  placeholder="0"
                />
              </div>

              {numericCols.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-400">Inserir coluna:</span>
                  {numericCols.map((col) => (
                    <button
                      key={col.name}
                      type="button"
                      onClick={() =>
                        updateRule(idx, {
                          left_side: rule.left_side ? `${rule.left_side} + ${col.name}` : col.name,
                        })
                      }
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600 hover:border-sky-300 hover:text-sky-700"
                    >
                      +{col.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <input
                  type="text"
                  value={rule.description}
                  onChange={(e) => updateRule(idx, { description: e.target.value })}
                  placeholder="Descrição opcional em linguagem de negócio..."
                  className="flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-slate-600 hover:border-slate-200 focus:border-slate-300 focus:bg-white focus:outline-none"
                />
                <code className="rounded bg-slate-900 px-2 py-0.5 text-[10px] text-emerald-300">
                  {rule.modifier ? `${rule.modifier} ` : ""}
                  {rule.left_side} {rule.operator} {rule.right_side};
                </code>
              </div>
            </div>
          ))}

          {visibleEdits.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
              Nenhuma regra cadastrada neste grupo. Use um dos botões de modelo acima para começar.
            </div>
          )}
        </div>
      </div>

      {/* Coluna lateral: Process Controls (Filtros de Etapa) */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="rounded-lg bg-amber-50 p-2 text-amber-600">
              <Filter className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Filtros (`Process Controls`)</h3>
              <p className="text-xs text-slate-500">Filtros reutilizáveis entre nós do fluxograma.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={addControl}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo filtro
          </button>
        </div>

        <div className="space-y-3">
          {strategy.controls.map((ctrl, idx) => {
            const usedBy = strategy.steps.filter((s) => s.control_id === ctrl.control_id);
            return (
              <div key={idx} className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={ctrl.control_id}
                    onChange={(e) => updateControl(idx, { control_id: e.target.value })}
                    className="flex-1 rounded-lg border border-slate-300 px-2 py-1 font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => removeControl(idx)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <select
                  value={ctrl.action}
                  onChange={(e) =>
                    updateControl(idx, { action: e.target.value as ProcessControl["action"] })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1"
                >
                  <option value="exclude_where">exclude_where (Excluir onde)</option>
                  <option value="keep_where">keep_where (Manter apenas onde)</option>
                </select>

                <input
                  type="text"
                  value={ctrl.condition}
                  onChange={(e) => updateControl(idx, { condition: e.target.value })}
                  placeholder="SETOR = 'AGR'"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
                />

                <p className="text-[11px] text-slate-500">
                  {usedBy.length > 0
                    ? `Usado em: ${usedBy.map((s) => `#${s.seqno}`).join(", ")}`
                    : "Ainda não vinculado a nenhuma etapa"}
                </p>
              </div>
            );
          })}

          {strategy.controls.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
              Nenhum filtro criado. Você também pode criar filtros clicando diretamente em qualquer bloco do fluxograma.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
