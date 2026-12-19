"""Serviço DuckDB/Arrow/Parquet para leitura local, validação, amostragem e diffs."""

from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd

SUPPORTED_EXTENSIONS = {".csv", ".parquet", ".parq", ".xlsx", ".xls"}

ID_CANDIDATE_TOKENS = ("ident", "id", "codigo", "cod", "chave", "cnpj", "cpf", "unidade", "key", "rec_id")


def _escape_sql_path(path: Path) -> str:
    # Suporta caminhos com espaços, acentos e barras invertidas no Windows.
    return str(path.resolve()).replace("\\", "/").replace("'", "''")


def _quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def compute_file_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def get_connection(memory_limit: str = "4GB") -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(database=":memory:")
    temp_dir = os.environ.get("BANFF_STUDIO_TEMP", "").strip()
    if not temp_dir:
        workspace = os.environ.get("BANFF_STUDIO_WORKSPACE", "").strip()
        if workspace:
            temp_path = Path(workspace) / ".duckdb_tmp"
            temp_path.mkdir(parents=True, exist_ok=True)
            temp_dir = str(temp_path)
    if temp_dir:
        safe_tmp = temp_dir.replace("\\", "/").replace("'", "''")
        con.execute(f"SET temp_directory = '{safe_tmp}';")
    con.execute(f"SET memory_limit = '{memory_limit}';")
    return con


def _register_source(con: duckdb.DuckDBPyConnection, file_path: Path, table_name: str = "src") -> str:
    ext = file_path.suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(f"Formato não suportado: '{ext}'. Use CSV, Parquet ou XLSX.")

    safe_path = _escape_sql_path(file_path)
    if ext in {".parquet", ".parq"}:
        con.execute(f"CREATE OR REPLACE TEMP VIEW {table_name} AS SELECT * FROM read_parquet('{safe_path}');")
    elif ext == ".csv":
        con.execute(
            f"CREATE OR REPLACE TEMP VIEW {table_name} AS "
            f"SELECT * FROM read_csv_auto('{safe_path}', sample_size=20000, ignore_errors=false);"
        )
    else:
        # XLSX/XLS: leitura via openpyxl/pandas apenas para ingestão local inicial.
        df = pd.read_excel(file_path)
        con.register(f"_{table_name}_df", df)
        con.execute(f"CREATE OR REPLACE TEMP TABLE {table_name} AS SELECT * FROM _{table_name}_df;")
    return table_name


def _looks_numeric_text(samples: list[Any]) -> bool:
    non_empty = [str(s).strip() for s in samples if s is not None and str(s).strip() != ""]
    if len(non_empty) < 3:
        return False
    pattern = re.compile(r"^-?\d+([.,]\d+)?$")
    matches = sum(1 for s in non_empty if pattern.match(s))
    return matches / len(non_empty) >= 0.8


def _is_numeric_duckdb_type(dtype: str) -> bool:
    upper = dtype.upper()
    return any(
        tok in upper
        for tok in ("INT", "BIGINT", "SMALLINT", "TINYINT", "DOUBLE", "FLOAT", "DECIMAL", "NUMERIC", "REAL", "HUGEINT")
    )


def inspect_dataset(file_path_str: str, unit_id: str | None = None, preview_rows: int = 10) -> dict[str, Any]:
    file_path = Path(file_path_str).expanduser().resolve()
    if not file_path.is_file():
        raise FileNotFoundError(f"Arquivo não encontrado: {file_path}")

    con = get_connection()
    try:
        _register_source(con, file_path, "src")
        total_rows = int(con.execute("SELECT COUNT(*) FROM src;").fetchone()[0])
        schema_rows = con.execute("DESCRIBE src;").fetchall()

        columns: list[dict[str, Any]] = []
        warnings: list[dict[str, str]] = []
        suggested_id: str | None = None
        best_id_score = -1

        for col_name, col_type, *_ in schema_rows:
            qcol = _quote_ident(col_name)
            null_count, distinct_count = con.execute(
                f"SELECT COUNT(*) FILTER (WHERE {qcol} IS NULL), COUNT(DISTINCT {qcol}) FROM src;"
            ).fetchone()
            sample_vals = [
                r[0]
                for r in con.execute(
                    f"SELECT {qcol} FROM src WHERE {qcol} IS NOT NULL LIMIT 30;"
                ).fetchall()
            ]
            is_numeric = _is_numeric_duckdb_type(col_type)
            numeric_as_text = (not is_numeric) and ("VARCHAR" in col_type.upper() or "TEXT" in col_type.upper()) and _looks_numeric_text(sample_vals)

            if len(col_name) > 64:
                warnings.append(
                    {
                        "severity": "error",
                        "column": col_name,
                        "message": f"Nome da coluna excede 64 caracteres ({len(col_name)}), limite do Banff Processor.",
                    }
                )
            if numeric_as_text:
                warnings.append(
                    {
                        "severity": "warning",
                        "column": col_name,
                        "message": f"Coluna '{col_name}' parece numérica, mas está armazenada como texto ({col_type}).",
                    }
                )

            uniqueness_ratio = (distinct_count / total_rows) if total_rows > 0 else 0.0
            token_match = any(tok in col_name.lower() for tok in ID_CANDIDATE_TOKENS)
            score = (10 if uniqueness_ratio == 1.0 and null_count == 0 else 0) + (5 if token_match else 0)
            if score > best_id_score and total_rows > 0:
                best_id_score = score
                suggested_id = col_name

            columns.append(
                {
                    "name": col_name,
                    "dtype": col_type,
                    "is_numeric": is_numeric,
                    "numeric_as_text": numeric_as_text,
                    "null_count": int(null_count),
                    "null_pct": round((null_count / total_rows) * 100, 2) if total_rows else 0.0,
                    "distinct_count": int(distinct_count),
                    "is_unique": bool(total_rows > 0 and distinct_count == total_rows and null_count == 0),
                    "sample_values": [str(v) if v is not None else None for v in sample_vals[:5]],
                }
            )

        active_id = unit_id or suggested_id
        duplicate_id_count = 0
        null_id_count = 0
        if active_id and any(c["name"] == active_id for c in columns):
            qid = _quote_ident(active_id)
            null_id_count = int(con.execute(f"SELECT COUNT(*) FROM src WHERE {qid} IS NULL;").fetchone()[0])
            duplicate_id_count = int(
                con.execute(
                    f"SELECT COALESCE(SUM(cnt - 1), 0) FROM (SELECT {qid}, COUNT(*) AS cnt FROM src WHERE {qid} IS NOT NULL GROUP BY {qid} HAVING COUNT(*) > 1);"
                ).fetchone()[0]
            )
            if duplicate_id_count > 0:
                warnings.append(
                    {
                        "severity": "error",
                        "column": active_id,
                        "message": f"Foram encontrados {duplicate_id_count} registro(s) com ID duplicado na coluna '{active_id}'.",
                    }
                )
            if null_id_count > 0:
                warnings.append(
                    {
                        "severity": "error",
                        "column": active_id,
                        "message": f"Foram encontrados {null_id_count} registro(s) com ID nulo na coluna '{active_id}'.",
                    }
                )

        preview_df = con.execute(f"SELECT * FROM src LIMIT {max(1, min(preview_rows, 100))};").fetchdf()
        preview_records = preview_df.where(pd.notna(preview_df), None).to_dict(orient="records")

        return {
            "file_path": str(file_path),
            "file_name": file_path.name,
            "file_size_bytes": file_path.stat().st_size,
            "total_rows": total_rows,
            "column_count": len(columns),
            "columns": columns,
            "suggested_id": suggested_id,
            "active_id": active_id,
            "duplicate_id_count": duplicate_id_count,
            "null_id_count": null_id_count,
            "warnings": warnings,
            "preview": preview_records,
        }
    finally:
        con.close()


def create_parquet_snapshot(
    source_path_str: str,
    dest_parquet_path: Path,
    sample_fraction: float | None = None,
    seed: int = 42,
) -> dict[str, Any]:
    """Converte a entrada (CSV/XLSX/Parquet) para Parquet local usando DuckDB.

    Se `sample_fraction` estiver em (0, 1), gera uma amostra reproduzível para o Modo Sandbox.
    """
    source_path = Path(source_path_str).expanduser().resolve()
    dest_parquet_path.parent.mkdir(parents=True, exist_ok=True)
    safe_dest = _escape_sql_path(dest_parquet_path)

    con = get_connection()
    try:
        _register_source(con, source_path, "src")
        total_rows = int(con.execute("SELECT COUNT(*) FROM src;").fetchone()[0])

        if sample_fraction is not None and 0.0 < sample_fraction < 1.0:
            pct = max(1, min(99, round(sample_fraction * 100)))
            con.execute(
                f"COPY (SELECT * FROM src USING SAMPLE {pct}% (bernoulli, {int(seed)})) "
                f"TO '{safe_dest}' (FORMAT PARQUET);"
            )
            # Garante ao menos 1 linha em bases muito pequenas
            sampled_rows = int(con.execute(f"SELECT COUNT(*) FROM read_parquet('{safe_dest}');").fetchone()[0])
            if sampled_rows == 0 and total_rows > 0:
                limit_n = max(1, int(round(total_rows * sample_fraction)))
                con.execute(f"COPY (SELECT * FROM src LIMIT {limit_n}) TO '{safe_dest}' (FORMAT PARQUET);")
                sampled_rows = int(con.execute(f"SELECT COUNT(*) FROM read_parquet('{safe_dest}');").fetchone()[0])
        else:
            con.execute(f"COPY (SELECT * FROM src) TO '{safe_dest}' (FORMAT PARQUET);")
            sampled_rows = total_rows

        return {"parquet_path": str(dest_parquet_path), "source_rows": total_rows, "output_rows": sampled_rows}
    finally:
        con.close()


def paginate_diff(
    input_parquet: Path,
    output_parquet: Path,
    status_parquet: Path | None,
    unit_id: str,
    page: int = 1,
    page_size: int = 50,
    filter_mode: str = "all",
    search: str = "",
) -> dict[str, Any]:
    """Pagina resultados 'Antes vs. Depois' via DuckDB sem carregar tudo em RAM.

    filter_mode: 'all' | 'changed' | 'imputed' | 'rejected'
    """
    con = get_connection()
    try:
        safe_in = _escape_sql_path(input_parquet)
        safe_out = _escape_sql_path(output_parquet)
        con.execute(f"CREATE TEMP VIEW v_in AS SELECT * FROM read_parquet('{safe_in}');")
        con.execute(f"CREATE TEMP VIEW v_out AS SELECT * FROM read_parquet('{safe_out}');")

        cols = [r[0] for r in con.execute("DESCRIBE v_in;").fetchall()]
        if unit_id not in cols:
            raise ValueError(f"Coluna de ID '{unit_id}' não encontrada no arquivo de entrada.")
        value_cols = [c for c in cols if c != unit_id]

        # Agrega status flags por ID quando o arquivo status existir
        if status_parquet and status_parquet.is_file():
            safe_st = _escape_sql_path(status_parquet)
            con.execute(
                f"""
                CREATE TEMP VIEW v_status_raw AS SELECT * FROM read_parquet('{safe_st}');
                """
            )
            st_cols = {r[0].upper(): r[0] for r in con.execute("DESCRIBE v_status_raw;").fetchall()}
            id_col_st = st_cols.get(unit_id.upper(), unit_id)
            flag_col = st_cols.get("STATUS", next((v for k, v in st_cols.items() if "STATUS" in k), None))
            field_col = st_cols.get("FIELDID", next((v for k, v in st_cols.items() if "FIELD" in k), None))
            reason_col = st_cols.get("REASON", next((v for k, v in st_cols.items() if "REASON" in k or "MSG" in k), None))
            if flag_col and field_col:
                reason_expr = f", string_agg(DISTINCT CAST({_quote_ident(reason_col)} AS VARCHAR), '; ') AS reasons" if reason_col else ", '' AS reasons"
                con.execute(
                    f"""
                    CREATE TEMP VIEW v_status AS
                    SELECT
                        CAST({_quote_ident(id_col_st)} AS VARCHAR) AS _st_id,
                        string_agg(DISTINCT CAST({_quote_ident(flag_col)} AS VARCHAR), ',') AS status_flags,
                        string_agg(DISTINCT CAST({_quote_ident(field_col)} AS VARCHAR), ',') AS affected_fields
                        {reason_expr}
                    FROM v_status_raw
                    GROUP BY 1;
                    """
                )
            else:
                con.execute("CREATE TEMP VIEW v_status AS SELECT NULL::VARCHAR AS _st_id, '' AS status_flags, '' AS affected_fields, '' AS reasons WHERE FALSE;")
        else:
            con.execute("CREATE TEMP VIEW v_status AS SELECT NULL::VARCHAR AS _st_id, '' AS status_flags, '' AS affected_fields, '' AS reasons WHERE FALSE;")

        qid = _quote_ident(unit_id)
        diff_checks = [
            f"(CAST(i.{_quote_ident(c)} AS VARCHAR) IS DISTINCT FROM CAST(o.{_quote_ident(c)} AS VARCHAR))"
            for c in value_cols
        ]
        changed_expr = " OR ".join(diff_checks) if diff_checks else "FALSE"

        select_parts = [f"CAST(i.{qid} AS VARCHAR) AS _unit_id"]
        for c in value_cols:
            qc = _quote_ident(c)
            select_parts.append(f"i.{qc} AS {_quote_ident(c + '__before')}")
            select_parts.append(f"o.{qc} AS {_quote_ident(c + '__after')}")
        select_parts.extend(
            [
                f"({changed_expr}) AS _changed",
                "COALESCE(s.status_flags, '') AS _status_flags",
                "COALESCE(s.affected_fields, '') AS _affected_fields",
                "COALESCE(s.reasons, '') AS _reasons",
            ]
        )

        con.execute(
            f"""
            CREATE TEMP VIEW v_joined AS
            SELECT {', '.join(select_parts)}
            FROM v_in i
            LEFT JOIN v_out o ON CAST(i.{qid} AS VARCHAR) = CAST(o.{qid} AS VARCHAR)
            LEFT JOIN v_status s ON CAST(i.{qid} AS VARCHAR) = s._st_id;
            """
        )

        where_clauses = []
        if filter_mode == "changed":
            where_clauses.append("_changed = TRUE")
        elif filter_mode == "imputed":
            where_clauses.append("(_changed = TRUE OR _status_flags LIKE '%I%' OR _status_flags LIKE '%IMP%' OR _status_flags LIKE '%D%' OR _status_flags LIKE '%DON%')")
        elif filter_mode == "rejected":
            where_clauses.append("(_status_flags LIKE '%F%' OR _status_flags LIKE '%REJ%' OR _status_flags LIKE '%FTI%' OR _status_flags LIKE '%ER%')")
        if search.strip():
            safe_search = search.strip().replace("'", "''")
            where_clauses.append(f"(LOWER(_unit_id) LIKE LOWER('%{safe_search}%') OR LOWER(_status_flags) LIKE LOWER('%{safe_search}%') OR LOWER(_reasons) LIKE LOWER('%{safe_search}%'))")

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        total_filtered = int(con.execute(f"SELECT COUNT(*) FROM v_joined {where_sql};").fetchone()[0])

        offset = max(0, (page - 1) * page_size)
        df = con.execute(
            f"SELECT * FROM v_joined {where_sql} ORDER BY _changed DESC, _unit_id ASC LIMIT {int(page_size)} OFFSET {int(offset)};"
        ).fetchdf()

        rows = []
        for rec in df.where(pd.notna(df), None).to_dict(orient="records"):
            changes = []
            before_map = {}
            after_map = {}
            for c in value_cols:
                bval = rec.get(f"{c}__before")
                aval = rec.get(f"{c}__after")
                before_map[c] = bval
                after_map[c] = aval
                if str(bval) != str(aval):
                    changes.append({"field": c, "before": bval, "after": aval})
            rows.append(
                {
                    "unit_id": rec["_unit_id"],
                    "changed": bool(rec["_changed"]),
                    "status_flags": [f for f in str(rec["_status_flags"]).split(",") if f],
                    "affected_fields": [f for f in str(rec["_affected_fields"]).split(",") if f],
                    "reasons": rec["_reasons"] or "",
                    "changes": changes,
                    "before": before_map,
                    "after": after_map,
                }
            )

        return {
            "unit_id": unit_id,
            "columns": value_cols,
            "page": page,
            "page_size": page_size,
            "total": total_filtered,
            "total_pages": max(1, (total_filtered + page_size - 1) // page_size),
            "rows": rows,
        }
    finally:
        con.close()


def export_clean_dataset(output_parquet: Path, dest_path: Path) -> Path:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    ext = dest_path.suffix.lower()
    con = get_connection()
    try:
        safe_src = _escape_sql_path(output_parquet)
        safe_dst = _escape_sql_path(dest_path)
        if ext in {".parquet", ".parq"}:
            con.execute(f"COPY (SELECT * FROM read_parquet('{safe_src}')) TO '{safe_dst}' (FORMAT PARQUET);")
        elif ext == ".csv":
            con.execute(f"COPY (SELECT * FROM read_parquet('{safe_src}')) TO '{safe_dst}' (HEADER, DELIMITER ',');")
        else:
            df = con.execute(f"SELECT * FROM read_parquet('{safe_src}');").fetchdf()
            df.to_excel(dest_path, index=False)
        return dest_path
    finally:
        con.close()
