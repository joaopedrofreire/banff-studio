export interface FriendlyError {
  code: string;
  title: string;
  what_happened: string;
  what_to_do: string[];
  technical_details: string;
}

export interface HealthInfo {
  status: string;
  platform: string;
  machine: string;
  workspace_dir: string;
  banff_available: boolean;
  banff_version: string | null;
  banffprocessor_version: string | null;
}

export interface ColumnInfo {
  name: string;
  dtype: string;
  is_numeric: boolean;
  numeric_as_text: boolean;
  null_count: number;
  null_pct: number;
  distinct_count: number;
  is_unique: boolean;
  sample_values: (string | null)[];
}

export interface DatasetWarning {
  severity: "error" | "warning";
  column: string;
  message: string;
}

export interface DatasetInspectResult {
  file_path: string;
  file_name: string;
  file_size_bytes: number;
  total_rows: number;
  column_count: number;
  columns: ColumnInfo[];
  suggested_id: string | null;
  active_id: string | null;
  duplicate_id_count: number;
  null_id_count: number;
  warnings: DatasetWarning[];
  preview: Record<string, unknown>[];
}

export type ProcedureName =
  | "editstats"
  | "verifyedits"
  | "errorloc"
  | "donorimputation"
  | "estimator"
  | "deterministic"
  | "prorate"
  | "outlier"
  | "massimputation";

export interface EditRule {
  edit_id: string;
  group_id?: string;
  left_side: string;
  operator: "=" | "!=" | "<" | "<=" | ">" | ">=";
  right_side: string;
  modifier: "" | "PASS" | "FAIL";
  description: string;
}

export interface ProcessControl {
  control_id: string;
  target_file: string;
  action: "exclude_where" | "keep_where" | "edit_group_filter";
  condition: string;
  description: string;
}

export interface JobStep {
  step_id?: string;
  seqno: number;
  process: ProcedureName;
  label: string;
  enabled: boolean;
  edit_group_id?: string | null;
  spec_id?: string | null;
  control_id?: string | null;
  accept_negative?: boolean;
  by_vars?: string[];
  target_vars?: string[];

  // Donor / Mass Imputation
  min_donors: number;
  percent_donors: number;
  n_limit: number;
  elig_don?: "any" | "original";
  random_donor?: boolean;
  must_match_vars: string[];

  // Errorloc
  cardinality?: number | null;
  time_per_obs?: number;

  // Outlier
  outlier_method?: "HB" | "SG";
  mii?: number;
  mei?: number;
  min_obs?: number;

  // Prorate
  prorate_method?: "BASIC" | "SCALING";
  prorate_decimal?: number;
  lower_bound?: number;
  upper_bound?: number;
  prorate_modifier?: "always" | "original" | "imputed";

  // Estimator
  estimator_algorithm?: "CURMEAN" | "PREVV" | "CURRATIO" | "LR";
  aux_vars?: string[];

  notes: string;
}

export interface StrategyConfig {
  job_id: string;
  unit_id: string;
  seed: number;
  process_output_type: "Minimal" | "Custom" | "All";
  log_level: number;
  edits: EditRule[];
  controls: ProcessControl[];
  steps: JobStep[];
  raw_xml_overrides: Record<string, string>;
}

export interface ValidationIssue {
  severity: "error" | "warning";
  field: string;
  message: string;
}

export interface RunManifest {
  run_id: string;
  status: "running" | "completed" | "failed" | "cancelled";
  mode: "real" | "simulate";
  is_sandbox: boolean;
  sample_fraction: number | null;
  created_at: string;
  finished_at: string | null;
  source_file: string;
  source_file_name: string;
  source_sha256: string;
  source_rows: number;
  run_rows: number;
  unit_id: string;
  job_id: string;
  seed: number;
  banff_version: string | null;
  banffprocessor_version: string | null;
  error: FriendlyError | null;
}

export interface RunSummary {
  total_rows: number;
  changed_rows: number;
  changed_pct: number;
  total_imputations: number;
  total_rejections: number;
  status_distribution: Record<string, number>;
  top_fields: { field: string; count: number }[];
}

export interface RunStatusResponse {
  manifest: RunManifest;
  progress: { percent: number; stage: string; status: string };
  log: string;
  summary: RunSummary | null;
}

export interface DiffRow {
  unit_id: string;
  changed: boolean;
  status_flags: string[];
  affected_fields: string[];
  reasons: string;
  changes: { field: string; before: unknown; after: unknown }[];
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface DiffPageResponse {
  unit_id: string;
  columns: string[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  rows: DiffRow[];
}
