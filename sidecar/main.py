"""Entrypoint do sidecar FastAPI do Banff Studio.

Modos de uso:
1. Servidor HTTP local:
    python main.py --port 0 --host 127.0.0.1 --workspace-dir ./workspace
2. Subprocesso isolado de execução (compatível com PyInstaller --onedir):
    python main.py --worker <run_dir> <real|simulate>
3. Auto-teste rápido para CI / diagnóstico:
    python main.py --self-test
"""

from __future__ import annotations

import argparse
import multiprocessing
import os
import socket
import sys
from pathlib import Path


def _find_free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def create_app():
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware

    from app.api.routes import router as api_router

    fastapi_app = FastAPI(
        title="Banff Studio Sidecar API",
        version="0.1.0",
        description="API local para crítica e imputação com DuckDB e StatCan Banff Processor.",
    )
    # API escuta apenas em 127.0.0.1 e não usa cookies; liberar origens evita
    # bloqueios de CORS entre WebView2 (http://tauri.localhost) e WKWebView (tauri://localhost).
    fastapi_app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    fastapi_app.include_router(api_router)
    return fastapi_app


def main() -> None:
    multiprocessing.freeze_support()

    # Modo worker isolado (funciona idêntico em Python puro e em PyInstaller frozen)
    if len(sys.argv) >= 4 and sys.argv[1] == "--worker":
        from app.worker.worker_entry import run_worker_process

        rc = run_worker_process(sys.argv[2], sys.argv[3])
        raise SystemExit(rc)

    if len(sys.argv) >= 2 and sys.argv[1] == "--self-test":
        import duckdb
        import pyarrow  # noqa: F401
        from app.worker.runner import detect_banff_versions

        con = duckdb.connect(":memory:")
        val = con.execute("SELECT 42").fetchone()[0]
        con.close()
        assert val == 42
        app_instance = create_app()
        assert app_instance is not None
        print("SELF_TEST_OK", detect_banff_versions(), flush=True)
        return

    parser = argparse.ArgumentParser(description="Banff Studio Python Sidecar")
    parser.add_argument("--host", default="127.0.0.1", help="Interface de bind (padrão: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=0, help="Porta TCP (0 = porta dinâmica livre)")
    parser.add_argument(
        "--workspace-dir",
        default=os.environ.get("BANFF_STUDIO_WORKSPACE", str(Path.cwd() / "workspace")),
        help="Diretório base para runs, snapshots e arquivos temporários do DuckDB",
    )
    parser.add_argument(
        "--temp-dir",
        default=os.environ.get("BANFF_STUDIO_TEMP", ""),
        help="Diretório temporário opcional para spill em disco do DuckDB",
    )
    args = parser.parse_args()

    workspace = Path(args.workspace_dir).expanduser().resolve()
    workspace.mkdir(parents=True, exist_ok=True)
    os.environ["BANFF_STUDIO_WORKSPACE"] = str(workspace)
    if args.temp_dir:
        temp_path = Path(args.temp_dir).expanduser().resolve()
        temp_path.mkdir(parents=True, exist_ok=True)
        os.environ["BANFF_STUDIO_TEMP"] = str(temp_path)

    import uvicorn

    port = args.port if args.port > 0 else _find_free_port(args.host)
    fastapi_app = create_app()

    # Sinal explícito lido pelo shell Rust/Tauri para descobrir a porta alocada.
    print(f"BANFF_STUDIO_PORT={port}", flush=True)
    print(f"BANFF_STUDIO_WORKSPACE={workspace}", flush=True)

    uvicorn.run(fastapi_app, host=args.host, port=port, log_level="info", access_log=False)


if __name__ == "__main__":
    main()
