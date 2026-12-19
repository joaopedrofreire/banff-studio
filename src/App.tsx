import { useEffect, useState } from "react";
import { BarChart3, Database, FolderPlus, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { api } from "./api";
import { ErrorCard } from "./components/ErrorCard";
import { NewProjectWizard } from "./components/NewProjectWizard";
import { ReviewWorkbench } from "./components/ReviewWorkbench";
import { RunPanel } from "./components/RunPanel";
import { StrategyEditor } from "./components/StrategyEditor";
import type {
  DatasetInspectResult,
  FriendlyError,
  HealthInfo,
  RunManifest,
  RunStatusResponse,
  StrategyConfig,
} from "./types";

type Tab = "wizard" | "strategy" | "review";

const INITIAL_STRATEGY: StrategyConfig = {
  job_id: "job_principal",
  unit_id: "IDENT",
  seed: 42,
  process_output_type: "All",
  log_level: 2,
  edits: [],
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
      notes: "",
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
      notes: "",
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
      notes: "",
    },
  ],
  raw_xml_overrides: {},
};

export default function App() {
  const [tab, setTab] = useState<Tab>("wizard");
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [dataset, setDataset] = useState<DatasetInspectResult | null>(null);
  const [strategy, setStrategy] = useState<StrategyConfig>(INITIAL_STRATEGY);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [activeRun, setActiveRun] = useState<RunStatusResponse | null>(null);
  const [runsHistory, setRunsHistory] = useState<RunManifest[]>([]);

  const isRunning = activeRun?.manifest.status === "running";

  useEffect(() => {
    api
      .health()
      .then((h) => {
        setHealth(h);
        return api.listRuns();
      })
      .then((r) => setRunsHistory(r.runs))
      .catch((e) => {
        if (e && typeof e === "object" && "what_happened" in e) {
          setError(e as FriendlyError);
        }
      });
  }, []);

  useEffect(() => {
    if (!activeRun || activeRun.manifest.status !== "running") return;
    const runId = activeRun.manifest.run_id;
    const timer = setInterval(async () => {
      try {
        const st = await api.getRun(runId);
        setActiveRun(st);
        if (st.manifest.status === "failed" && st.manifest.error) {
          setError(st.manifest.error);
        }
        if (st.manifest.status !== "running") {
          const hist = await api.listRuns();
          setRunsHistory(hist.runs);
          if (st.manifest.status === "completed") {
            setTab("review");
          }
        }
      } catch {
        // ignora polling transitório
      }
    }, 900);
    return () => clearInterval(timer);
  }, [activeRun]);

  async function handleStartRun(isSandbox: boolean) {
    if (!dataset) return;
    setError(null);
    try {
      const manifest = await api.startRun(dataset.file_path, strategy, isSandbox, true);
      setActiveRun({
        manifest,
        progress: { percent: 5, stage: "Iniciando execução...", status: "running" },
        log: "",
        summary: null,
      });
    } catch (e) {
      setError(e as FriendlyError);
    }
  }

  async function handleCancelRun() {
    if (!activeRun) return;
    try {
      await api.cancelRun(activeRun.manifest.run_id);
    } catch (e) {
      setError(e as FriendlyError);
    }
  }

  async function handleSelectRun(runId: string) {
    try {
      const st = await api.getRun(runId);
      setActiveRun(st);
      setTab("review");
    } catch (e) {
      setError(e as FriendlyError);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">Banff Studio</h1>
              <p className="text-[11px] text-slate-500">Crítica e Imputação Local • StatCan Banff Processor</p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                ["wizard", "Novo Projeto", FolderPlus],
                ["strategy", "Estratégia", SlidersHorizontal],
                ["review", "Revisão", BarChart3],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                  tab === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${
                health
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-amber-50 text-amber-700 border border-amber-200"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {health ? (health.banff_available ? `Motor Banff ${health.banff_version}` : "100% Local (Simulação)") : "Conectando..."}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-6 py-6">
        {error && <ErrorCard error={error} onDismiss={() => setError(null)} />}

        {dataset && (
          <RunPanel
            canRun={Boolean(dataset && dataset.duplicate_id_count === 0)}
            running={Boolean(isRunning)}
            banffAvailable={Boolean(health?.banff_available)}
            activeRun={activeRun}
            onStart={handleStartRun}
            onCancel={handleCancelRun}
          />
        )}

        {tab === "wizard" && (
          <NewProjectWizard
            dataset={dataset}
            strategy={strategy}
            onDatasetLoaded={setDataset}
            onStrategyChange={setStrategy}
            onError={setError}
            onComplete={() => setTab("strategy")}
          />
        )}

        {tab === "strategy" && (
          <StrategyEditor
            dataset={dataset}
            strategy={strategy}
            onChange={setStrategy}
            onError={setError}
          />
        )}

        {tab === "review" && (
          <ReviewWorkbench
            activeRun={activeRun}
            runsHistory={runsHistory}
            onSelectRun={handleSelectRun}
            onError={setError}
          />
        )}
      </main>
    </div>
  );
}
