"""Entrypoint do sidecar FastAPI do Banff Studio.

Uso:
    python main.py --port 0 --host 127.0.0.1 --data-dir ./workspace
Quando --port 0 é informado, o sistema operacional escolhe uma porta livre e o
sidecar imprime `BANFF_STUDIO_PORT=<porta>` no stdout para o Tauri capturar.
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router as api_router


def _find_free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def create_app() -> FastAPI:
    app = FastAPI(
        title="Banff Studio Sidecar API",
        version="0.1.0",
        description="API local para crítica e imputação com DuckDB e StatCan Banff Processor.",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "tauri://localhost",
            "https://tauri.localhost",
            "http://tauri.localhost",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(api_router)
    return app


app = create_app()


def main() -> None:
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

    port = args.port if args.port > 0 else _find_free_port(args.host)
    # Sinal explícito lido pelo shell Rust/Tauri para descobrir a porta alocada.
    print(f"BANFF_STUDIO_PORT={port}", flush=True)
    print(f"BANFF_STUDIO_WORKSPACE={workspace}", flush=True)

    uvicorn.run(app, host=args.host, port=port, log_level="info", access_log=False)


if __name__ == "__main__":
    main()
