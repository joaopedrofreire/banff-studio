"""Runner isolado para execuções do Banff Processor.

Cada execução ganha uma pasta própria `runs/<run_id>/` contendo:
- `input.parq` (snapshot completo ou amostra 5% via DuckDB)
- `metadata/*.xml`
- `processor_input.json`
- `processor.log`
- `progress.json`
- `manifest.json` (hash SHA-256 da entrada, versões, parâmetros, seed, data/hora, status)
- `summary.json` (métricas de resumo para o Workbench)
- `imputed_data.parq` e `status.parq`
"""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.core.duckdb_service import compute_file_sha256, create_parquet_snapshot, get_connection
from app.core.error_translator import translate_exception
from app.metadata.models import StrategyConfig
from app.metadata.roundtrip import write_xml_bundle

_ACTIVE_PROCS: dict[str, subprocess.Popen[str]] = {}
_CANCELLED_RUNS: set[str] = set()
_LOCK = threading.Lock()


def get_workspace_dir() -> Path:
    base = Path(os.environ.get("BANFF_STUDIO_WORKSPACE", str(Path.cwd() / "workspace"))).expanduser().resolve()
    (base / "runs").mkdir(parents=True, exist_ok=True)
    return base


def detect_banff_versions() -> dict[str, Any]:
    info: dict[str, Any] = {"banff_available": False, "banff_version": None, "banffprocessor_version": None}
    try:
        import importlib.metadata as meta

        if importlib.util.find_spec("banff") is not None:
            info["banff_available"] = True
            info["banff_version"] = meta.version("banff")
        if importlib.util.find_spec("banffprocessor") is not None:
            info["banffprocessor_version"] = meta.version("banffprocessor")
    except Exception:
        pass
    return info


def _write_json(path: Path, data: dict[str, Any]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _worker_entrypoint_script() -> str:
    """Script executado em subprocesso isolado para garantir cancelamento limpo e isolamento de memória."""
    return r'''
import json
import sys
import traceback
from pathlib import Path

def main():
    run_dir = Path(sys.argv[1]).resolve()
    mode = sys.argv[2]  # "real" ou "simulate"
    input_json = run_dir / "processor_input.json"
    log_file = run_dir / "processor.log"
    progress_file = run_dir / "progress.json"

    def log(msg: str):
        with log_file.open("a", encoding="utf-8") as f:
            f.write(msg + "\n")

    def set_progress(pct: int, stage: str, status: str = "running"):
        progress_file.write_text(
            json.dumps({"percent": pct, "stage": stage, "status": status}, ensure_ascii=False),
            encoding="utf-8",
        )

    cfg = json.loads(input_json.read_text(encoding="utf-8"))
    unit_id = cfg["unit_id"]
    input_parq = run_dir / "input.parq"
    output_parq = run_dir / "imputed_data.parq"
    status_parq = run_dir / "status.parq"

    set_progress(15, "Inicializando motor de execução...")
    log(f"[INFO] Iniciando execução mode={mode} job_id={cfg['job_id']} unit_id={unit_id}")

    if mode == "real":
        from banffprocessor.processor import Processor
        set_progress(35, "Executando etapas do Banff Processor...")
        bp = Processor.from_file(str(input_json))
        bp.execute()
        set_progress(80, "Salvando resultados e flags de auditoria...")
        bp.save_outputs()
        # Normaliza nomes de saída se o banffprocessor salvou com outro nome
        for cand in [run_dir / "out" / "imputed_data.parq", run_dir / "imputed_data.parq"]:
            if cand.is_file() and cand != output_parq:
                output_parq.write_bytes(cand.read_bytes())
        for cand in [run_dir / "out" / "status.parq", run_dir / "status.parq"]:
            if cand.is_file() and cand != status_parq:
                status_parq.write_bytes(cand.read_bytes())
        log("[INFO] Banff Processor finalizado com sucesso.")
    else:
        # Modo de simulação local para validação de UI/fluxo em ambientes sem wheel nativa do banff (ex.: macOS ARM64)
        import duckdb
        import pandas as pd
        import random

        rng = random.Random(int(cfg.get("seed", 42)))
        con = duckdb.connect(":memory:")
        df = con.execute(f"SELECT * FROM read_parquet('{str(input_parq).replace(chr(92), '/')}')").fetchdf()
        con.close()

        num_cols = [c for c in df.columns if c != unit_id and pd.api.types.is_numeric_dtype(df[c])]
        status_rows = []
        set_progress(45, "[Simulação] Aplicando regras de crítica e imputação por doador...")
        log("[WARN] Executando em MODO SIMULAÇÃO (pacote nativo `banff` indisponível neste ambiente).")

        for col in num_cols:
            non_null = df[col].dropna()
            if non_null.empty:
                continue
            median_val = float(non_null.median())
            for idx in df.index:
                val = df.at[idx, col]
                if pd.isna(val):
                    df.at[idx, col] = round(median_val * rng.uniform(0.92, 1.08), 2)
                    status_rows.append({"IDENT": str(df.at[idx, unit_id]), "FIELDID": col, "STATUS": "IMP", "REASON": "Valor ausente imputado (simulação)"})
                elif isinstance(val, (int, float)) and val < 0:
                    df.at[idx, col] = abs(float(val))
                    status_rows.append({"IDENT": str(df.at[idx, unit_id]), "FIELDID": col, "STATUS": "FTI", "REASON": "Valor negativo rejeitado e ajustado (simulação)"})

        set_progress(80, "[Simulação] Gravando base imputada e status flags...")
        df.to_parquet(output_parq, index=False)
        st_df = pd.DataFrame(status_rows, columns=["IDENT", "FIELDID", "STATUS", "REASON"])
        st_df.rename(columns={"IDENT": unit_id}, inplace=True)
        st_df.to_parquet(status_parq, index=False)
        log(f"[INFO] Simulação concluída: {len(status_rows)} alteração(ões) registrada(s).")

    set_progress(100, "Concluído", status="completed")

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        run_dir = Path(sys.argv[1]).resolve()
        (run_dir / "worker_error.json").write_text(
            json.dumps({"type": type(exc).__name__, "message": str(exc), "traceback": traceback.format_exc()}, ensure_ascii=False),
            encoding="utf-8",
        )
        sys.exit(1)
'''


def _compute_summary(run_dir: Path, unit_id: str) -> dict[str, Any]:
    in_parq = run_dir / "input.parq"
    out_parq = run_dir / "imputed_data.parq"
    st_parq = run_dir / "status.parq"

    summary: dict[str, Any] = {
        "total_rows": 0,
        "changed_rows": 0,
        "changed_pct": 0.0,
        "total_imputations": 0,
        "total_rejections": 0,
        "status_distribution": {},
        "top_fields": [],
    }
    if not in_parq.is_file() or not out_parq.is_file():
        return summary

    con = get_connection()
    try:
        s_in = str(in_parq).replace("\\", "/").replace("'", "''")
        s_out = str(out_parq).replace("\\", "/").replace("'", "''")
        con.execute(f"CREATE TEMP VIEW v_in AS SELECT * FROM read_parquet('{s_in}');")
        con.execute(f"CREATE TEMP VIEW v_out AS SELECT * FROM read_parquet('{s_out}');")
        total = int(con.execute("SELECT COUNT(*) FROM v_in;").fetchone()[0])
        summary["total_rows"] = total

        cols = [r[0] for r in con.execute("DESCRIBE v_in;").fetchall() if r[0] != unit_id]
        if cols and total > 0:
            qid = '"' + unit_id.replace('"', '""') + '"'
            diffs = [
                f"(CAST(i.\"{c.replace(chr(34), chr(34)*2)}\" AS VARCHAR) IS DISTINCT FROM CAST(o.\"{c.replace(chr(34), chr(34)*2)}\" AS VARCHAR))"
                for c in cols
            ]
            changed = int(
                con.execute(
                    f"SELECT COUNT(*) FROM v_in i LEFT JOIN v_out o ON CAST(i.{qid} AS VARCHAR) = CAST(o.{qid} AS VARCHAR) WHERE {' OR '.join(diffs)};"
                ).fetchone()[0]
            )
            summary["changed_rows"] = changed
            summary["changed_pct"] = round((changed / total) * 100, 2)

        if st_parq.is_file():
            s_st = str(st_parq).replace("\\", "/").replace("'", "''")
            con.execute(f"CREATE TEMP VIEW v_st AS SELECT * FROM read_parquet('{s_st}');")
            st_cols = {r[0].upper(): r[0] for r in con.execute("DESCRIBE v_st;").fetchall()}
            flag_col = st_cols.get("STATUS")
            field_col = st_cols.get("FIELDID")
            if flag_col:
                dist_rows = con.execute(
                    f'SELECT CAST("{flag_col}" AS VARCHAR) AS flag, COUNT(*) AS cnt FROM v_st GROUP BY 1 ORDER BY 2 DESC;'
                ).fetchall()
                dist = {str(k): int(v) for k, v in dist_rows}
                summary["status_distribution"] = dist
                summary["total_imputations"] = sum(v for k, v in dist.items() if k.upper() in {"IMP", "I", "DON", "D", "EST"})
                summary["total_rejections"] = sum(v for k, v in dist.items() if k.upper() in {"FTI", "F", "REJ", "ERR", "ER"})
            if field_col:
                tf = con.execute(
                    f'SELECT CAST("{field_col}" AS VARCHAR) AS field, COUNT(*) AS cnt FROM v_st GROUP BY 1 ORDER BY 2 DESC LIMIT 6;'
                ).fetchall()
                summary["top_fields"] = [{"field": str(k), "count": int(v)} for k, v in tf]
    finally:
        con.close()

    return summary


def start_run(
    source_path: str,
    strategy: StrategyConfig,
    is_sandbox: bool = False,
    allow_simulation: bool = False,
) -> dict[str, Any]:
    run_id = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    run_dir = get_workspace_dir() / "runs" / run_id
    run_dir.mkdir(parents=True, exist_ok=True)
    metadata_dir = run_dir / "metadata"

    versions = detect_banff_versions()
    mode = "real" if versions["banff_available"] and versions["banffprocessor_version"] else "simulate"
    if mode == "simulate" and not allow_simulation:
        raise RuntimeError(
            "No module named 'banff'. Motor nativo indisponível neste ambiente; "
            "ative o modo de simulação ou rode em container linux/amd64 / Windows."
        )

    input_path = Path(source_path).expanduser().resolve()
    sha256 = compute_file_sha256(input_path)
    sample_fraction = 0.05 if is_sandbox else None

    _write_json(run_dir / "progress.json", {"percent": 5, "stage": "Preparando snapshot Parquet via DuckDB...", "status": "running"})

    snap = create_parquet_snapshot(
        str(input_path),
        run_dir / "input.parq",
        sample_fraction=sample_fraction,
        seed=strategy.seed,
    )
    write_xml_bundle(strategy, metadata_dir)

    proc_input = {
        "job_id": strategy.job_id,
        "unit_id": strategy.unit_id,
        "indata_filename": str(run_dir / "input.parq"),
        "seed": strategy.seed,
        "process_output_type": strategy.process_output_type,
        "save_format": [".parq", ".csv"],
        "log_level": strategy.log_level,
        "metadata_folder": str(metadata_dir),
        "output_folder": str(run_dir),
    }
    _write_json(run_dir / "processor_input.json", proc_input)

    manifest = {
        "run_id": run_id,
        "status": "running",
        "mode": mode,
        "is_sandbox": is_sandbox,
        "sample_fraction": sample_fraction,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "finished_at": None,
        "source_file": str(input_path),
        "source_file_name": input_path.name,
        "source_sha256": sha256,
        "source_rows": snap["source_rows"],
        "run_rows": snap["output_rows"],
        "unit_id": strategy.unit_id,
        "job_id": strategy.job_id,
        "seed": strategy.seed,
        "banff_version": versions["banff_version"],
        "banffprocessor_version": versions["banffprocessor_version"],
        "error": None,
    }
    _write_json(run_dir / "manifest.json", manifest)

    if getattr(sys, "frozen", False):
        worker_cmd = [sys.executable, "--worker", str(run_dir), mode]
    else:
        main_script = Path(__file__).resolve().parents[2] / "main.py"
        worker_cmd = [sys.executable, str(main_script), "--worker", str(run_dir), mode]

    popen_kwargs: dict[str, Any] = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
        "cwd": str(run_dir),
    }
    if sys.platform == "win32":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)

    proc = subprocess.Popen(worker_cmd, **popen_kwargs)
    with _LOCK:
        _ACTIVE_PROCS[run_id] = proc

    def _wait_and_finalize() -> None:
        proc.wait()
        with _LOCK:
            _ACTIVE_PROCS.pop(run_id, None)
            cancelled = run_id in _CANCELLED_RUNS
            _CANCELLED_RUNS.discard(run_id)

        m = json.loads((run_dir / "manifest.json").read_text(encoding="utf-8"))
        m["finished_at"] = datetime.now(timezone.utc).isoformat()
        if cancelled:
            m["status"] = "cancelled"
            _write_json(run_dir / "progress.json", {"percent": 0, "stage": "Execução cancelada pelo usuário.", "status": "cancelled"})
        elif proc.returncode == 0:
            m["status"] = "completed"
            summary = _compute_summary(run_dir, strategy.unit_id)
            _write_json(run_dir / "summary.json", summary)
            _write_json(run_dir / "progress.json", {"percent": 100, "stage": "Execução concluída com sucesso.", "status": "completed"})
        else:
            m["status"] = "failed"
            err_file = run_dir / "worker_error.json"
            if err_file.is_file():
                raw = json.loads(err_file.read_text(encoding="utf-8"))
                m["error"] = translate_exception(RuntimeError(f"{raw.get('type')}: {raw.get('message')}"), context=raw.get("traceback", ""))
            else:
                stderr = proc.stderr.read() if proc.stderr else ""
                m["error"] = translate_exception(RuntimeError(stderr or f"Subprocesso saiu com código {proc.returncode}"))
            _write_json(run_dir / "progress.json", {"percent": 100, "stage": "Falha na execução.", "status": "failed"})
        _write_json(run_dir / "manifest.json", m)

    threading.Thread(target=_wait_and_finalize, daemon=True).start()
    return manifest


def cancel_run(run_id: str) -> dict[str, Any]:
    with _LOCK:
        proc = _ACTIVE_PROCS.get(run_id)
        if not proc:
            return {"run_id": run_id, "cancelled": False, "message": "Execução não está ativa."}
        _CANCELLED_RUNS.add(run_id)
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
    return {"run_id": run_id, "cancelled": True, "message": "Execução interrompida com segurança."}


def get_run_status(run_id: str) -> dict[str, Any]:
    run_dir = get_workspace_dir() / "runs" / run_id
    manifest_file = run_dir / "manifest.json"
    if not manifest_file.is_file():
        raise FileNotFoundError(f"Execução '{run_id}' não encontrada.")
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    progress = {"percent": 0, "stage": "Aguardando...", "status": manifest["status"]}
    if (run_dir / "progress.json").is_file():
        progress = json.loads((run_dir / "progress.json").read_text(encoding="utf-8"))
    log_tail = ""
    if (run_dir / "processor.log").is_file():
        lines = (run_dir / "processor.log").read_text(encoding="utf-8", errors="replace").splitlines()
        log_tail = "\n".join(lines[-80:])
    summary = None
    if (run_dir / "summary.json").is_file():
        summary = json.loads((run_dir / "summary.json").read_text(encoding="utf-8"))
    return {"manifest": manifest, "progress": progress, "log": log_tail, "summary": summary}


def list_runs() -> list[dict[str, Any]]:
    runs_root = get_workspace_dir() / "runs"
    if not runs_root.is_dir():
        return []
    out = []
    for child in sorted(runs_root.iterdir(), reverse=True):
        mf = child / "manifest.json"
        if mf.is_file():
            try:
                out.append(json.loads(mf.read_text(encoding="utf-8")))
            except Exception:
                continue
    return out


def generate_html_report(run_id: str, dest_html: Path) -> Path:
    data = get_run_status(run_id)
    m = data["manifest"]
    s = data["summary"] or {}
    dist_rows = "".join(
        f"<tr><td>{k}</td><td>{v}</td></tr>" for k, v in (s.get("status_distribution") or {}).items()
    ) or "<tr><td colspan='2'>Sem flags registradas</td></tr>"
    html_doc = f"""<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Relatório Banff Studio — {run_id}</title>
<style>
body{{font-family:system-ui,-apple-system,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#1e293b;}}
h1{{color:#0f172a;}} .grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:1rem;margin:1.5rem 0;}}
.card{{border:1px solid #cbd5e1;border-radius:10px;padding:1rem;background:#f8fafc;}}
.val{{font-size:1.6rem;font-weight:700;color:#0284c7;}} table{{border-collapse:collapse;width:100%;margin-top:1rem;}}
th,td{{border:1px solid #cbd5e1;padding:0.5rem;text-align:left;}} pre{{background:#0f172a;color:#e2e8f0;padding:1rem;border-radius:8px;overflow:auto;}}
</style></head>
<body>
<h1>Relatório de Auditoria — Banff Studio</h1>
<p><strong>Run ID:</strong> {run_id} | <strong>Arquivo:</strong> {m.get('source_file_name')} | <strong>Status:</strong> {m.get('status')} | <strong>Modo:</strong> {m.get('mode')}</p>
<p><strong>SHA-256 Entrada:</strong> <code>{m.get('source_sha256')}</code></p>
<div class="grid">
  <div class="card"><div>Registros processados</div><div class="val">{s.get('total_rows', 0)}</div></div>
  <div class="card"><div>% Alterados</div><div class="val">{s.get('changed_pct', 0)}%</div></div>
  <div class="card"><div>Imputações</div><div class="val">{s.get('total_imputations', 0)}</div></div>
  <div class="card"><div>Rejeições</div><div class="val">{s.get('total_rejections', 0)}</div></div>
</div>
<h2>Distribuição de Status Flags</h2>
<table><thead><tr><th>Flag</th><th>Quantidade</th></tr></thead><tbody>{dist_rows}</tbody></table>
<h2>Log de Execução</h2>
<pre>{data.get('log', '')}</pre>
</body></html>"""
    dest_html.parent.mkdir(parents=True, exist_ok=True)
    dest_html.write_text(html_doc, encoding="utf-8")
    return dest_html
