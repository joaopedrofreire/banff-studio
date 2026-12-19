"""Execução isolada (em subprocesso) de um job do Banff Studio.

Chamado via `main.py --worker <run_dir> <mode>` tanto em modo dev quanto
dentro do executável empacotado pelo PyInstaller (--onedir).
"""

from __future__ import annotations

import json
import random
import sys
import traceback
from pathlib import Path


def run_worker_process(run_dir_str: str, mode: str) -> int:
    run_dir = Path(run_dir_str).resolve()
    input_json = run_dir / "processor_input.json"
    log_file = run_dir / "processor.log"
    progress_file = run_dir / "progress.json"

    def log(msg: str) -> None:
        with log_file.open("a", encoding="utf-8") as f:
            f.write(msg + "\n")

    def set_progress(pct: int, stage: str, status: str = "running") -> None:
        progress_file.write_text(
            json.dumps({"percent": pct, "stage": stage, "status": status}, ensure_ascii=False),
            encoding="utf-8",
        )

    try:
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

            for cand in [
                run_dir / "out" / "imputed_data.parq",
                run_dir / "out_data.parq",
                run_dir / "imputed_file.parq",
                run_dir / "imputed_data.parq",
            ]:
                if cand.is_file() and cand != output_parq:
                    output_parq.write_bytes(cand.read_bytes())
                    break

            # Caso nenhuma etapa tenha gravado imputed_data.parq (ex.: apenas editstats), preserva input como base de comparação
            if not output_parq.is_file() and input_parq.is_file():
                output_parq.write_bytes(input_parq.read_bytes())

            for cand in [
                run_dir / "out" / "status.parq",
                run_dir / "status_file.parq",
                run_dir / "outstatus.parq",
                run_dir / "status.parq",
            ]:
                if cand.is_file() and cand != status_parq:
                    status_parq.write_bytes(cand.read_bytes())
                    break

            log("[INFO] Banff Processor finalizado com sucesso.")
        else:
            import duckdb
            import pandas as pd

            rng = random.Random(int(cfg.get("seed", 42)))
            con = duckdb.connect(":memory:")
            safe_in = str(input_parq).replace("\\", "/").replace("'", "''")
            df = con.execute(f"SELECT * FROM read_parquet('{safe_in}')").fetchdf()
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
                        status_rows.append(
                            {
                                "IDENT": str(df.at[idx, unit_id]),
                                "FIELDID": col,
                                "STATUS": "IMP",
                                "REASON": "Valor ausente imputado (simulação)",
                            }
                        )
                    elif isinstance(val, (int, float)) and val < 0:
                        df.at[idx, col] = abs(float(val))
                        status_rows.append(
                            {
                                "IDENT": str(df.at[idx, unit_id]),
                                "FIELDID": col,
                                "STATUS": "FTI",
                                "REASON": "Valor negativo rejeitado e ajustado (simulação)",
                            }
                        )

            set_progress(80, "[Simulação] Gravando base imputada e status flags...")
            df.to_parquet(output_parq, index=False)
            st_df = pd.DataFrame(status_rows, columns=["IDENT", "FIELDID", "STATUS", "REASON"])
            st_df.rename(columns={"IDENT": unit_id}, inplace=True)
            st_df.to_parquet(status_parq, index=False)
            log(f"[INFO] Simulação concluída: {len(status_rows)} alteração(ões) registrada(s).")

        set_progress(100, "Concluído", status="completed")
        return 0
    except Exception as exc:
        (run_dir / "worker_error.json").write_text(
            json.dumps(
                {
                    "type": type(exc).__name__,
                    "message": str(exc),
                    "traceback": traceback.format_exc(),
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        return 1
