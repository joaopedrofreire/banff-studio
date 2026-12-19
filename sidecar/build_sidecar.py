"""Script de build do sidecar Python com PyInstaller (--onedir) + target triple Tauri.

Por que `--onedir`?
Preserva bibliotecas nativas/extensões do `banff`, `duckdb` e `pyarrow` sem overhead
de descompactação em tempo de execução e com menor risco de falsos positivos em antivírus.

Uso:
    python sidecar/build_sidecar.py
"""

from __future__ import annotations

import importlib.util
import platform
import shutil
import subprocess
import sys
from pathlib import Path


def detect_target_triple() -> str:
    sys_name = platform.system().lower()
    machine = platform.machine().lower()

    if sys_name == "windows":
        return "aarch64-pc-windows-msvc" if machine in {"arm64", "aarch64"} else "x86_64-pc-windows-msvc"
    if sys_name == "darwin":
        return "aarch64-apple-darwin" if machine in {"arm64", "aarch64"} else "x86_64-apple-darwin"
    if sys_name == "linux":
        return "aarch64-unknown-linux-gnu" if machine in {"arm64", "aarch64"} else "x86_64-unknown-linux-gnu"
    raise RuntimeError(f"Plataforma não suportada: {sys_name} / {machine}")


def build() -> None:
    sidecar_dir = Path(__file__).resolve().parent
    repo_root = sidecar_dir.parent
    dist_dir = sidecar_dir / "dist"
    build_dir = sidecar_dir / "build"
    tauri_bin_dir = repo_root / "src-tauri" / "binaries"
    tauri_bin_dir.mkdir(parents=True, exist_ok=True)

    triple = detect_target_triple()
    ext = ".exe" if triple.endswith("windows-msvc") else ""
    base_name = "banff-sidecar"

    print(f"[build_sidecar] Target triple detectado: {triple}")

    collect_args: list[str] = []
    for pkg in ("duckdb", "pyarrow", "banffprocessor", "banff"):
        if importlib.util.find_spec(pkg) is not None:
            collect_args.extend(["--collect-all", pkg])
        else:
            print(f"[build_sidecar] Aviso: pacote '{pkg}' não instalado; ignorando --collect-all.")

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--name",
        base_name,
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(build_dir),
        "--specpath",
        str(sidecar_dir),
        *collect_args,
        "--hidden-import",
        "uvicorn.logging",
        "--hidden-import",
        "uvicorn.loops.auto",
        "--hidden-import",
        "uvicorn.protocols.http.auto",
        "--hidden-import",
        "uvicorn.lifespan.on",
        str(sidecar_dir / "main.py"),
    ]
    print("[build_sidecar] Executando:", " ".join(cmd))
    subprocess.run(cmd, check=True, cwd=str(sidecar_dir))

    # Copia o conteúdo do bundle --onedir para src-tauri/binaries/sidecar_bundle
    # (incluído em bundle.resources) e o executável nomeado com target triple exigido pelo Tauri
    src_bundle_dir = dist_dir / base_name
    dst_bundle_dir = tauri_bin_dir / "sidecar_bundle"
    if dst_bundle_dir.exists():
        shutil.rmtree(dst_bundle_dir)
    shutil.copytree(src_bundle_dir, dst_bundle_dir)

    src_exe = src_bundle_dir / f"{base_name}{ext}"
    dst_exe = tauri_bin_dir / f"{base_name}-{triple}{ext}"
    if dst_exe.exists():
        dst_exe.unlink()
    shutil.copy2(src_exe, dst_exe)

    print(f"[build_sidecar] OK -> {dst_exe}")
    print(f"[build_sidecar] Bundle --onedir -> {dst_bundle_dir}")


if __name__ == "__main__":
    build()
