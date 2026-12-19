import type {
  DatasetInspectResult,
  DiffPageResponse,
  FriendlyError,
  HealthInfo,
  RunManifest,
  RunStatusResponse,
  StrategyConfig,
  ValidationIssue,
} from "./types";

let cachedBaseUrl: string | null = null;
let pendingResolve: Promise<string> | null = null;

interface SidecarStatusPayload {
  status: "starting" | "ready" | "error";
  port: number | null;
  error: string | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function resolveTauriBaseUrl(): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  const deadline = Date.now() + 25_000;

  while (Date.now() < deadline) {
    const st = await invoke<SidecarStatusPayload>("get_sidecar_status");
    if (st.status === "ready" && st.port) {
      const url = `http://127.0.0.1:${st.port}`;
      cachedBaseUrl = url;
      return url;
    }
    if (st.status === "error") {
      throw {
        code: "SIDECAR_STARTUP_ERROR",
        title: "Falha ao iniciar o motor local do Banff Studio",
        what_happened: "O processo Python interno (sidecar) não pôde ser iniciado pelo aplicativo.",
        what_to_do: [
          "No macOS, caso o Gatekeeper tenha bloqueado arquivos internos, execute: xattr -cr \"/Applications/Banff Studio.app\"",
          "No Windows, verifique se o antivírus/SmartScreen bloqueou banff-sidecar.exe.",
          "Expanda 'Ver detalhes técnicos' abaixo para ver a mensagem exata do sistema.",
        ],
        technical_details: st.error || "Erro desconhecido ao iniciar sidecar.",
      } satisfies FriendlyError;
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  throw {
    code: "SIDECAR_TIMEOUT",
    title: "Tempo esgotado aguardando o motor local",
    what_happened: "O serviço local demorou mais de 25 segundos para responder na inicialização.",
    what_to_do: [
      "Feche e abra o Banff Studio novamente.",
      "Na primeira abertura após instalar, o antivírus pode atrasar o carregamento das bibliotecas Python.",
    ],
    technical_details: "Timeout de 25s aguardando get_sidecar_status == ready.",
  } satisfies FriendlyError;
}

export async function getApiBaseUrl(): Promise<string> {
  if (cachedBaseUrl) return cachedBaseUrl;
  if (isTauriRuntime()) {
    if (!pendingResolve) {
      pendingResolve = resolveTauriBaseUrl().finally(() => {
        pendingResolve = null;
      });
    }
    return pendingResolve;
  }
  const fallback = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
  cachedBaseUrl = fallback;
  return fallback;
}

export async function pickLocalFile(extensions: string[], title = "Selecionar arquivo"): Promise<string | null> {
  if (isTauriRuntime()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      multiple: false,
      title,
      filters: [{ name: "Arquivos suportados", extensions }],
    });
    return typeof selected === "string" ? selected : null;
  }
  return null;
}

export async function pickSaveFile(defaultName: string, extensions: string[]): Promise<string | null> {
  if (isTauriRuntime()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    return await save({
      defaultPath: defaultName,
      filters: [{ name: "Exportação", extensions }],
    });
  }
  return null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = await getApiBaseUrl();
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    });
  } catch (err) {
    throw {
      code: "NETWORK_ERROR",
      title: "Sem conexão com o motor local",
      what_happened: `Não foi possível conectar em ${base}${path}.`,
      what_to_do: [
        "Verifique se o serviço local (sidecar) está em execução.",
        "Reinicie o aplicativo caso o problema persista.",
      ],
      technical_details: String(err),
    } satisfies FriendlyError;
  }

  if (!res.ok) {
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      // ignora
    }
    const detail = (payload as { detail?: FriendlyError | string })?.detail;
    if (detail && typeof detail === "object" && "what_happened" in detail) {
      throw detail;
    }
    throw {
      code: `HTTP_${res.status}`,
      title: "Falha na comunicação com o motor local",
      what_happened: typeof detail === "string" ? detail : `A API local respondeu com status ${res.status}.`,
      what_to_do: [
        "Verifique os parâmetros informados e tente novamente.",
        "Expanda os detalhes técnicos abaixo para diagnóstico.",
      ],
      technical_details: JSON.stringify(payload ?? res.statusText, null, 2),
    } satisfies FriendlyError;
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => request<HealthInfo>("/health"),
  inspectDataset: (file_path: string, unit_id?: string | null) =>
    request<DatasetInspectResult>("/dataset/inspect", {
      method: "POST",
      body: JSON.stringify({ file_path, unit_id, preview_rows: 10 }),
    }),
  validateStrategy: (strategy: StrategyConfig, available_columns: string[], duplicate_id_count: number) =>
    request<{ valid: boolean; issues: ValidationIssue[] }>("/strategy/validate", {
      method: "POST",
      body: JSON.stringify({ strategy, available_columns, duplicate_id_count }),
    }),
  strategyToXml: (strategy: StrategyConfig) =>
    request<{ files: Record<string, string> }>("/strategy/to-xml", {
      method: "POST",
      body: JSON.stringify(strategy),
    }),
  importExcel: (excel_path: string, unit_id: string) =>
    request<StrategyConfig>("/strategy/import-excel", {
      method: "POST",
      body: JSON.stringify({ excel_path, unit_id }),
    }),
  exportExcel: (excel_path: string, strategy: StrategyConfig) =>
    request<{ exported_path: string }>("/strategy/export-excel", {
      method: "POST",
      body: JSON.stringify({ excel_path, strategy }),
    }),
  importXml: (xml_content: string, unit_id: string) =>
    request<StrategyConfig>("/strategy/import-xml", {
      method: "POST",
      body: JSON.stringify({ xml_content, unit_id }),
    }),
  startRun: (source_path: string, strategy: StrategyConfig, is_sandbox: boolean, allow_simulation = true) =>
    request<RunManifest>("/runs", {
      method: "POST",
      body: JSON.stringify({ source_path, strategy, is_sandbox, allow_simulation }),
    }),
  getRun: (run_id: string) => request<RunStatusResponse>(`/runs/${encodeURIComponent(run_id)}`),
  listRuns: () => request<{ runs: RunManifest[] }>("/runs"),
  cancelRun: (run_id: string) =>
    request<{ run_id: string; cancelled: boolean; message: string }>(`/runs/${encodeURIComponent(run_id)}/cancel`, {
      method: "POST",
    }),
  getResults: (run_id: string, page: number, page_size: number, filter_mode: string, search: string) =>
    request<DiffPageResponse>(
      `/runs/${encodeURIComponent(run_id)}/results?page=${page}&page_size=${page_size}&filter_mode=${encodeURIComponent(filter_mode)}&search=${encodeURIComponent(search)}`
    ),
  exportRun: (run_id: string, dest_path: string, format: string) =>
    request<{ exported_path: string; format: string }>(`/runs/${encodeURIComponent(run_id)}/export`, {
      method: "POST",
      body: JSON.stringify({ dest_path, format }),
    }),
};
