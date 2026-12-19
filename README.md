# Banff Studio

Aplicação desktop multiplataforma (**Windows e macOS**) construída com **Tauri v2**, **React + TypeScript + Tailwind CSS**, **FastAPI**, **DuckDB** e **`StatCan/gensol-banff-processor` (`banffprocessor`)**.

O **Banff Studio** permite configurar regras de crítica, testar em amostra (5%), executar imputação e revisar resultados ("Antes vs. Depois") de forma **100% local**, sem upload de microdados e sem exigir terminal do usuário final.

---

## Arquitetura

- **Shell Desktop (`src-tauri/`):** Tauri v2 (Rust) com diálogos nativos de abrir/salvar arquivo e gerenciamento automático do ciclo de vida do sidecar em `127.0.0.1:<porta_livre>`.
- **Sidecar Backend (`sidecar/`):** Python 3.11+ com FastAPI, Pydantic v2, DuckDB, Arrow/Parquet, `banff` e `banffprocessor`.
- **Frontend (`src/`):** React + Vite + TypeScript + Tailwind CSS (UI 100% em português).
- **Isolamento:** cada execução roda em subprocesso próprio em `runs/<run_id>/`, gravando `processor.log`, `progress.json`, `summary.json` e `manifest.json` (com SHA-256 da entrada, versões, parâmetros e seed).

---

## Pré-requisitos para desenvolvimento

- **Node.js 20+** e `npm`
- **Python 3.11 ou 3.12**
- **Rust / Cargo** (para rodar o shell desktop Tauri v2)

> **Nota sobre macOS Apple Silicon (ARM64):** O pacote nativo `banff` (Statistics Canada) atualmente publica wheels apenas para Windows e Linux `x86_64`. Em Macs ARM64:
> - Você pode desenvolver e testar toda a interface usando o **Modo Simulação** embutido no sidecar (identificado claramente por badge amarelo).
> - Para rodar o motor real do `banff` no Mac, utilize o container Docker `linux/amd64` configurado na pasta raiz do projeto.

---

## Como rodar em modo desenvolvimento

### 1. Gerar base sintética de exemplo
```bash
python3 sample_data/gerar_dados_sinteticos.py
```

### 2. Iniciar o sidecar Python (FastAPI)
```bash
cd sidecar
python3 -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python main.py --port 8000
```

### 3. Iniciar o frontend (React + Vite)
Em outro terminal na raiz `banff-studio/`:
```bash
npm install
npm run dev
```
Acesse `http://127.0.0.1:5173`.

### 4. Rodar como app desktop Tauri v2
Depois de gerar o sidecar com PyInstaller:
```bash
python sidecar/build_sidecar.py
npm run tauri dev
```

---

## Como gerar o executável / instalador

### Windows e macOS (local)
```bash
python sidecar/build_sidecar.py
npm run tauri build
```
Os instaladores (`.msi`/`.exe` no Windows e `.dmg`/`.app` no macOS) serão gerados em `src-tauri/target/release/bundle/`.

### CI/CD (GitHub Actions)
O workflow [`.github/workflows/build-desktop.yml`](.github/workflows/build-desktop.yml) compila automaticamente o sidecar e o app desktop na matriz `windows-latest` e `macos-latest`.

---

## Assinatura de Código e Notarização

### Windows (SmartScreen / Antivírus)
1. Adquira um certificado de assinatura de código EV ou padrão (ex.: DigiCert, Sectigo ou Azure Trusted Signing).
2. Configure no Tauri (`src-tauri/tauri.conf.json` em `bundle.windows.certificateThumbprint`) ou assine os binários com `signtool.exe sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256`.
3. O uso de PyInstaller `--onedir` já reduz drasticamente falsos positivos de antivírus comparado a `--onefile`.

### macOS (Gatekeeper / Notarização)
1. Use uma conta **Apple Developer Program** com certificado *Developer ID Application*.
2. Configure as variáveis de ambiente `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (app-specific password) e `APPLE_TEAM_ID`.
3. O `tauri build` assina automaticamente o `.app` e o binário sidecar (com `codesign --options runtime`) e envia para notarização via `notarytool` + `xcrun stapler staple`.
