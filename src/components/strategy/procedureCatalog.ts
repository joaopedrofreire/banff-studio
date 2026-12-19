import type { EditRule, JobStep, ProcedureName } from "../../types";

export interface ProcedureMeta {
  process: ProcedureName;
  title: string;
  shortTitle: string;
  category: "diagnostic" | "imputation";
  accentBg: string;
  accentText: string;
  accentBorder: string;
  nodeBar: string;
  desc: string;
  needsEdits: boolean;
}

export const PROCEDURE_CATALOG: Record<ProcedureName, ProcedureMeta> = {
  verifyedits: {
    process: "verifyedits",
    title: "Verificação Lógica",
    shortTitle: "Verificar Regras",
    category: "diagnostic",
    accentBg: "bg-indigo-50",
    accentText: "text-indigo-700",
    accentBorder: "border-indigo-200",
    nodeBar: "bg-indigo-500",
    desc: "Checa consistência matemática, redundâncias e limites implícitos das regras.",
    needsEdits: true,
  },
  editstats: {
    process: "editstats",
    title: "Diagnóstico de Regras",
    shortTitle: "Diagnóstico",
    category: "diagnostic",
    accentBg: "bg-sky-50",
    accentText: "text-sky-700",
    accentBorder: "border-sky-200",
    nodeBar: "bg-sky-500",
    desc: "Contabiliza taxas de aprovação, falha e valores ausentes por regra sem alterar dados.",
    needsEdits: true,
  },
  outlier: {
    process: "outlier",
    title: "Detecção de Outliers",
    shortTitle: "Outliers (HB/SG)",
    category: "diagnostic",
    accentBg: "bg-amber-50",
    accentText: "text-amber-800",
    accentBorder: "border-amber-200",
    nodeBar: "bg-amber-500",
    desc: "Identifica valores extremos (Hidiroglou-Berthelot ou Sigma-Gap) para imputação ou exclusão.",
    needsEdits: false,
  },
  errorloc: {
    process: "errorloc",
    title: "Localização de Erros",
    shortTitle: "Localizar Erros",
    category: "diagnostic",
    accentBg: "bg-rose-50",
    accentText: "text-rose-700",
    accentBorder: "border-rose-200",
    nodeBar: "bg-rose-500",
    desc: "Encontra o menor conjunto de campos (status FTI) que precisa ser corrigido em cada linha.",
    needsEdits: true,
  },
  deterministic: {
    process: "deterministic",
    title: "Ajuste Determinístico",
    shortTitle: "Determinístico",
    category: "imputation",
    accentBg: "bg-teal-50",
    accentText: "text-teal-700",
    accentBorder: "border-teal-200",
    nodeBar: "bg-teal-500",
    desc: "Deduz o valor exato quando as regras permitem apenas uma única solução matemática.",
    needsEdits: true,
  },
  donorimputation: {
    process: "donorimputation",
    title: "Imputação por Doador",
    shortTitle: "Doador (KNN)",
    category: "imputation",
    accentBg: "bg-emerald-50",
    accentText: "text-emerald-700",
    accentBorder: "border-emerald-200",
    nodeBar: "bg-emerald-500",
    desc: "Substitui campos com erro copiando de um registro válido próximo (vizinho mais próximo).",
    needsEdits: true,
  },
  estimator: {
    process: "estimator",
    title: "Imputação por Estimador",
    shortTitle: "Estimador / Reg.",
    category: "imputation",
    accentBg: "bg-violet-50",
    accentText: "text-violet-700",
    accentBorder: "border-violet-200",
    nodeBar: "bg-violet-500",
    desc: "Estima valores faltantes por média do estrato, razão atual ou regressão linear.",
    needsEdits: false,
  },
  prorate: {
    process: "prorate",
    title: "Rateio Proporcional",
    shortTitle: "Rateio (Prorate)",
    category: "imputation",
    accentBg: "bg-cyan-50",
    accentText: "text-cyan-700",
    accentBorder: "border-cyan-200",
    nodeBar: "bg-cyan-500",
    desc: "Ajusta proporcionalmente parcelas para fechar exatamente com a soma total.",
    needsEdits: true,
  },
  massimputation: {
    process: "massimputation",
    title: "Imputação em Massa",
    shortTitle: "Massa (Bloco)",
    category: "imputation",
    accentBg: "bg-fuchsia-50",
    accentText: "text-fuchsia-700",
    accentBorder: "border-fuchsia-200",
    nodeBar: "bg-fuchsia-500",
    desc: "Preenche blocos inteiros de variáveis não coletadas para subamostras.",
    needsEdits: false,
  },
};

export const DIAGNOSTIC_PROCS: ProcedureName[] = ["verifyedits", "editstats", "outlier", "errorloc"];
export const IMPUTATION_PROCS: ProcedureName[] = [
  "deterministic",
  "donorimputation",
  "estimator",
  "prorate",
  "massimputation",
];

export function makeStepId(): string {
  return `node_${Math.random().toString(36).slice(2, 9)}`;
}

export function createDefaultStep(process: ProcedureName, seqno: number, defaultEditGroup = "DEFAULT"): JobStep {
  const meta = PROCEDURE_CATALOG[process];
  return {
    step_id: makeStepId(),
    seqno,
    process,
    label: meta.title,
    enabled: true,
    edit_group_id: meta.needsEdits ? defaultEditGroup : null,
    spec_id: null,
    control_id: null,
    accept_negative: false,
    by_vars: [],
    target_vars: [],
    min_donors: 3,
    percent_donors: 10,
    n_limit: 5,
    elig_don: "any",
    random_donor: false,
    must_match_vars: [],
    cardinality: null,
    time_per_obs: 20,
    outlier_method: "HB",
    mii: 4,
    mei: 2.5,
    min_obs: 5,
    prorate_method: "BASIC",
    prorate_decimal: 2,
    lower_bound: 0,
    upper_bound: 10,
    prorate_modifier: "always",
    estimator_algorithm: "CURMEAN",
    aux_vars: [],
    notes: "",
  };
}

export function resequenceSteps(steps: JobStep[]): JobStep[] {
  return steps.map((s, idx) => ({
    ...s,
    step_id: s.step_id || makeStepId(),
    seqno: idx + 1,
  }));
}

export function summarizeStepParams(step: JobStep): string[] {
  const chips: string[] = [];
  if (step.by_vars && step.by_vars.length > 0) {
    chips.push(`Estrato: ${step.by_vars.join(", ")}`);
  }
  switch (step.process) {
    case "donorimputation":
      chips.push(`mín. ${step.min_donors} doadores`);
      if (step.must_match_vars.length > 0) chips.push(`match: ${step.must_match_vars.length} col.`);
      break;
    case "errorloc":
      if (step.cardinality) chips.push(`máx. ${step.cardinality} campos`);
      chips.push(`${step.time_per_obs ?? 20}s/obs`);
      break;
    case "outlier":
      chips.push(`método ${step.outlier_method ?? "HB"}`);
      chips.push(`MII ${step.mii ?? 4} / MEI ${step.mei ?? 2.5}`);
      break;
    case "prorate":
      chips.push(`${step.prorate_method ?? "BASIC"} (${step.prorate_decimal ?? 2} dec.)`);
      break;
    case "estimator":
      chips.push(`alg: ${step.estimator_algorithm ?? "CURMEAN"}`);
      break;
    case "massimputation":
      chips.push(`mín. ${step.min_donors} doadores`);
      break;
  }
  return chips;
}

export interface PipelinePreset {
  id: string;
  name: string;
  subtitle: string;
  build: (numericCols: string[]) => { steps: JobStep[]; editsIfEmpty: EditRule[] };
}

export const PIPELINE_PRESETS: PipelinePreset[] = [
  {
    id: "standard_donor",
    name: "Padrão: Crítica + Doador",
    subtitle: "Diagnóstico → Localização de Erros → Imputação por Doador",
    build: (numCols) => {
      const v1 = numCols[0] || "RECEITA";
      const v2 = numCols[1];
      const edits: EditRule[] = [
        {
          edit_id: "REGRA_NAO_NEG",
          group_id: "DEFAULT",
          left_side: v1,
          operator: ">=",
          right_side: "0",
          modifier: "",
          description: `${v1} não pode ser negativo`,
        },
      ];
      if (v2) {
        edits.push({
          edit_id: "REGRA_CONSISTENCIA",
          group_id: "DEFAULT",
          left_side: `${v1} - ${v2}`,
          operator: ">=",
          right_side: "0",
          modifier: "",
          description: `${v1} deve cobrir ${v2}`,
        });
      }
      return {
        steps: resequenceSteps([
          createDefaultStep("editstats", 1),
          createDefaultStep("errorloc", 2),
          createDefaultStep("donorimputation", 3),
        ]),
        editsIfEmpty: edits,
      };
    },
  },
  {
    id: "full_enterprise",
    name: "Completo: Outliers + Determinístico + Doador + Auditoria",
    subtitle: "Verificação → Outliers → Localização → Determinístico → Doador → Diagnóstico Final",
    build: (numCols) => {
      const outlierStep = createDefaultStep("outlier", 2);
      outlierStep.target_vars = numCols.slice(0, 2);
      return {
        steps: resequenceSteps([
          createDefaultStep("verifyedits", 1),
          outlierStep,
          createDefaultStep("errorloc", 3),
          createDefaultStep("deterministic", 4),
          createDefaultStep("donorimputation", 5),
          { ...createDefaultStep("editstats", 6), label: "Auditoria Pós-Imputação" },
        ]),
        editsIfEmpty: [
          {
            edit_id: "REGRA_RECEITA_POS",
            group_id: "DEFAULT",
            left_side: numCols[0] || "RECEITA",
            operator: ">=",
            right_side: "0",
            modifier: "",
            description: "Valor não negativo",
          },
        ],
      };
    },
  },
  {
    id: "audit_only",
    name: "Somente Diagnóstico (Sem alterar dados)",
    subtitle: "Verificação Lógica → Diagnóstico de Regras → Detecção de Outliers",
    build: (numCols) => {
      const outlierStep = createDefaultStep("outlier", 3);
      outlierStep.target_vars = numCols.slice(0, 2);
      return {
        steps: resequenceSteps([
          createDefaultStep("verifyedits", 1),
          createDefaultStep("editstats", 2),
          outlierStep,
        ]),
        editsIfEmpty: [
          {
            edit_id: "REGRA_BASE",
            group_id: "DEFAULT",
            left_side: numCols[0] || "RECEITA",
            operator: ">=",
            right_side: "0",
            modifier: "",
            description: "Checagem básica de sinal",
          },
        ],
      };
    },
  },
];
