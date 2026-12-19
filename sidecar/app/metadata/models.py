"""Modelos Pydantic v2 para estratégia em fluxograma (DAG) e metadados do banffprocessor."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ProcedureName = Literal[
    "editstats",
    "verifyedits",
    "errorloc",
    "donorimputation",
    "estimator",
    "deterministic",
    "prorate",
    "outlier",
    "massimputation",
]


class EditRule(BaseModel):
    edit_id: str = Field(..., min_length=1, max_length=64)
    group_id: str = Field(default="DEFAULT", min_length=1, max_length=64)
    left_side: str = Field(..., min_length=1, description="Expressão do lado esquerdo (ex.: receita - despesa)")
    operator: Literal["=", "!=", "<", "<=", ">", ">="] = ">="
    right_side: str = Field(..., min_length=1, description="Expressão do lado direito (ex.: 0)")
    modifier: Literal["", "PASS", "FAIL"] = ""
    description: str = ""

    def to_banff_expression(self) -> str:
        prefix = f"{self.modifier} " if self.modifier else ""
        return f"{prefix}{self.left_side.strip()} {self.operator} {self.right_side.strip()};"


class ProcessControl(BaseModel):
    control_id: str = Field(..., min_length=1, max_length=64)
    target_file: str = "indata"
    action: Literal["exclude_where", "keep_where", "edit_group_filter"] = "exclude_where"
    condition: str = Field(..., min_length=1, description="Condição SQL/filtro (ex.: status = 'REJEITADO')")
    description: str = ""


class JobStep(BaseModel):
    step_id: str = ""
    seqno: int = Field(..., ge=1)
    process: ProcedureName
    label: str = ""
    enabled: bool = True
    edit_group_id: str | None = "DEFAULT"
    spec_id: str | None = None
    control_id: str | None = None
    exclude_where_indata: str | None = None
    accept_negative: bool = False
    by_vars: list[str] = Field(default_factory=list)
    target_vars: list[str] = Field(default_factory=list)

    # Parâmetros de donorimputation / massimputation
    min_donors: int = 3
    percent_donors: float = 10.0
    n_limit: int = 5
    elig_don: Literal["any", "original"] = "any"
    random_donor: bool = False
    must_match_vars: list[str] = Field(default_factory=list)

    # Parâmetros de errorloc
    cardinality: float | None = None
    time_per_obs: float = 20.0

    # Parâmetros de outlier (Hidiroglou-Berthelot / Sigma-Gap)
    outlier_method: Literal["HB", "SG"] = "HB"
    mii: float = 4.0
    mei: float = 2.5
    min_obs: int = 5

    # Parâmetros de prorate (Rateio proporcional)
    prorate_method: Literal["BASIC", "SCALING"] = "BASIC"
    prorate_decimal: int = 2
    lower_bound: float = 0.0
    upper_bound: float = 10.0
    prorate_modifier: Literal["always", "original", "imputed"] = "always"

    # Parâmetros de estimator
    estimator_algorithm: Literal["CURMEAN", "PREVV", "CURRATIO", "LR"] = "CURMEAN"
    aux_vars: list[str] = Field(default_factory=list)

    notes: str = ""


class StrategyConfig(BaseModel):
    job_id: str = Field(default="job_principal", min_length=1, max_length=64)
    unit_id: str = Field(..., min_length=1, max_length=64)
    seed: int = 42
    process_output_type: Literal["Minimal", "Custom", "All"] = "All"
    log_level: int = Field(default=2, ge=0, le=3)
    edits: list[EditRule] = Field(default_factory=list)
    controls: list[ProcessControl] = Field(default_factory=list)
    steps: list[JobStep] = Field(default_factory=list)
    raw_xml_overrides: dict[str, str] = Field(default_factory=dict)


class ValidationIssue(BaseModel):
    severity: Literal["error", "warning"]
    field: str
    message: str


class StrategyValidationResult(BaseModel):
    valid: bool
    issues: list[ValidationIssue] = Field(default_factory=list)
