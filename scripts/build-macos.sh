#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> Verificando pré-requisitos (macOS)..."
command -v python3 >/dev/null || { echo "ERRO: python3 não encontrado."; exit 1; }
command -v npm >/dev/null || { echo "ERRO: npm não encontrado."; exit 1; }
command -v cargo >/dev/null || { echo "ERRO: Rust/Cargo não encontrado. Instale com: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"; exit 1; }

echo "==> Criando/atualizando venv do sidecar..."
if [ ! -d "sidecar/.venv" ]; then
  python3 -m venv sidecar/.venv
fi
source sidecar/.venv/bin/activate
pip install --upgrade pip
pip install -r sidecar/requirements.txt || {
  echo "AVISO: Falha ao instalar todas as dependências (provável ausência de wheel nativa do 'banff' em macOS ARM64)."
  echo "Instalando dependências do sidecar sem 'banff' para build em Modo Simulação..."
  grep -vE '^(banff|banffprocessor)' sidecar/requirements.txt | pip install -r /dev/stdin
}

echo "==> Gerando sidecar PyInstaller (--onedir)..."
python sidecar/build_sidecar.py

echo "==> Instalando dependências do frontend..."
npm ci || npm install

echo "==> Gerando instalador macOS (.dmg / .app) com Tauri v2..."
npm run tauri build

echo "==> Concluído! Artefatos em: $ROOT_DIR/src-tauri/target/release/bundle/"
