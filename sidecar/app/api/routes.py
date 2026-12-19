"""Rotas FastAPI do sidecar Banff Studio."""

from __future__ import annotations

import json
import platform
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.duckdb_service import export_clean_dataset, inspect_dataset, paginate_diff
from app.core.error_translator import translate_exception
from app.metadata.models import StrategyConfig
from app.metadata.roundtrip import (
    export_strategy_to_excel,
    generate_xml_bundle,
    import_strategy_from_excel,
    parse_jobs_xml_to_strategy,
    validate_strategy,
)
from app.worker.runner import (
    cancel_run,
    detect_banff_versions,
    generate_html_report,
    get_run_status,
    get_workspace_dir,
    list_runs,
    start_run,
)

router = APIRouter()


class DatasetInspectRequest(BaseModel):
    file_path: str
    unit_id: str | None = None
    preview_rows: int = Field(default=10, ge=1, le=100)


class StrategyValidateRequest(BaseModel):
    strategy: StrategyConfig
    available_columns: list[str] = Field(default_factory=list)
    duplicate_id_count: int = 0


class StrategyExcelRequest(BaseModel):
    excel_path: str
    unit_id: str = "IDENT"
    strategy: StrategyConfig | None = None


class StrategyXmlImportRequest(BaseModel):
    xml_content: str
    unit_id: str = "IDENT"


class RunCreateRequest(BaseModel):
    source_path: str
    strategy: StrategyConfig
    is_sandbox: bool = False
    allow_simulation: bool = True


class ExportRequest(BaseModel):
    dest_path: str
    format: str = "parquet"  # parquet | csv | xlsx | html | log


@router.get("/health")
def health() -> dict[str, Any]:
    versions = detect_banff_versions()
    return {
        "status": "ok",
        "platform": platform.platform(),
        "machine": platform.machine(),
        "workspace_dir": str(get_workspace_dir()),
        **versions,
    }


@router.post("/dataset/inspect")
def api_inspect_dataset(req: DatasetInspectRequest) -> dict[str, Any]:
    try:
        return inspect_dataset(req.file_path, unit_id=req.unit_id, preview_rows=req.preview_rows)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=translate_exception(exc, context="dataset/inspect")) from exc


@router.post("/strategy/validate")
def api_validate_strategy(req: StrategyValidateRequest) -> dict[str, Any]:
    res = validate_strategy(
        req.strategy,
        available_columns=req.available_columns,
        duplicate_id_count=req.duplicate_id_count,
    )
    return res.model_dump()


@router.post("/strategy/to-xml")
def api_strategy_to_xml(strategy: StrategyConfig) -> dict[str, Any]:
    return {"files": generate_xml_bundle(strategy)}


@router.post("/strategy/import-xml")
def api_import_xml(req: StrategyXmlImportRequest) -> dict[str, Any]:
    try:
        cfg = parse_jobs_xml_to_strategy(req.xml_content, unit_id=req.unit_id)
        return cfg.model_dump()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=translate_exception(exc, context="strategy/import-xml")) from exc


@router.post("/strategy/import-excel")
def api_import_excel(req: StrategyExcelRequest) -> dict[str, Any]:
    try:
        cfg = import_strategy_from_excel(Path(req.excel_path), unit_id=req.unit_id)
        return cfg.model_dump()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=translate_exception(exc, context="strategy/import-excel")) from exc


@router.post("/strategy/export-excel")
def api_export_excel(req: StrategyExcelRequest) -> dict[str, Any]:
    if not req.strategy:
        raise HTTPException(status_code=400, detail=translate_exception(ValueError("Estratégia ausente para exportação.")))
    try:
        path = export_strategy_to_excel(req.strategy, Path(req.excel_path))
        return {"exported_path": str(path)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=translate_exception(exc, context="strategy/export-excel")) from exc


@router.get("/runs")
def api_list_runs() -> dict[str, Any]:
    return {"runs": list_runs()}


@router.post("/runs")
def api_start_run(req: RunCreateRequest) -> dict[str, Any]:
    try:
        manifest = start_run(
            source_path=req.source_path,
            strategy=req.strategy,
            is_sandbox=req.is_sandbox,
            allow_simulation=req.allow_simulation,
        )
        return manifest
    except Exception as exc:
        raise HTTPException(status_code=400, detail=translate_exception(exc, context="runs/start")) from exc


@router.get("/runs/{run_id}")
def api_get_run(run_id: str) -> dict[str, Any]:
    try:
        return get_run_status(run_id)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=translate_exception(exc, context=f"runs/{run_id}")) from exc


@router.post("/runs/{run_id}/cancel")
def api_cancel_run(run_id: str) -> dict[str, Any]:
    return cancel_run(run_id)


@router.get("/runs/{run_id}/results")
def api_get_results(
    run_id: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=5, le=200),
    filter_mode: str = Query(default="all"),
    search: str = Query(default=""),
) -> dict[str, Any]:
    try:
        run_dir = get_workspace_dir() / "runs" / run_id
        manifest = json.loads((run_dir / "manifest.json").read_text(encoding="utf-8"))
        in_parq = run_dir / "input.parq"
        out_parq = run_dir / "imputed_data.parq"
        st_parq = run_dir / "status.parq"
        if not out_parq.is_file():
            raise FileNotFoundError("Arquivo de saída ainda não está disponível para esta execução.")
        return paginate_diff(
            input_parquet=in_parq,
            output_parquet=out_parq,
            status_parquet=st_parq if st_parq.is_file() else None,
            unit_id=manifest["unit_id"],
            page=page,
            page_size=page_size,
            filter_mode=filter_mode,
            search=search,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=translate_exception(exc, context=f"runs/{run_id}/results")) from exc


@router.post("/runs/{run_id}/export")
def api_export_run(run_id: str, req: ExportRequest) -> dict[str, Any]:
    try:
        run_dir = get_workspace_dir() / "runs" / run_id
        dest = Path(req.dest_path).expanduser().resolve()
        if req.format == "html":
            path = generate_html_report(run_id, dest)
        elif req.format == "log":
            src_log = run_dir / "processor.log"
            if not src_log.is_file():
                raise FileNotFoundError("Arquivo processor.log não encontrado.")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(src_log.read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
            path = dest
        else:
            out_parq = run_dir / "imputed_data.parq"
            if not out_parq.is_file():
                raise FileNotFoundError("Base imputada não encontrada para exportação.")
            path = export_clean_dataset(out_parq, dest)
        return {"exported_path": str(path), "format": req.format}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=translate_exception(exc, context=f"runs/{run_id}/export")) from exc
