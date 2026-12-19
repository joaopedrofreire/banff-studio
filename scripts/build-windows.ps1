$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

Write-Host "==> Verificando pré-requisitos (Windows)..."
foreach ($cmd in @("python", "npm", "cargo")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "ERRO: '$cmd' não encontrado no PATH."
    }
}

Write-Host "==> Criando/atualizando venv do sidecar..."
if (-not (Test-Path "sidecar\.venv")) {
    python -m venv sidecar\.venv
}
& "sidecar\.venv\Scripts\Activate.ps1"
python -m pip install --upgrade pip
pip install -r sidecar\requirements.txt

Write-Host "==> Gerando sidecar PyInstaller (--onedir)..."
python sidecar\build_sidecar.py

Write-Host "==> Instalando dependências do frontend..."
if (Test-Path "package-lock.json") {
    npm ci
} else {
    npm install
}

Write-Host "==> Gerando instalador Windows (.exe / .msi) com Tauri v2..."
npm run tauri build

Write-Host "==> Concluído! Artefatos em: $RootDir\src-tauri\target\release\bundle\"
