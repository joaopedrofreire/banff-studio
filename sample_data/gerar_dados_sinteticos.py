"""Gerador de base sintética para testar o Banff Studio.

Gera:
- `sample_data/empresas_sinteticas.csv` (1.000 registros com erros propositais:
  valores ausentes, receitas negativas e incoerências contábeis)
- `sample_data/empresas_sinteticas.parquet` (se pyarrow/pandas estiverem instalados)
"""

from __future__ import annotations

import csv
import random
from pathlib import Path


def generate(rows: int = 1000, seed: int = 42) -> Path:
    rng = random.Random(seed)
    out_dir = Path(__file__).resolve().parent
    csv_path = out_dir / "empresas_sinteticas.csv"

    setores = ["IND", "COM", "SRV", "AGR"]
    ufs = ["SP", "RJ", "MG", "RS", "PR", "BA"]

    records = []
    for i in range(1, rows + 1):
        receita = round(rng.uniform(50_000, 2_500_000), 2)
        custo = round(receita * rng.uniform(0.35, 0.85), 2)
        despesa = round(receita * rng.uniform(0.05, 0.25), 2)
        lucro = round(receita - custo - despesa, 2)
        funcionarios = rng.randint(2, 250)

        # Injeta inconsistências para testar crítica e imputação
        r = rng.random()
        if r < 0.04:
            receita = None  # valor ausente
        elif r < 0.07:
            receita = round(-abs(receita), 2)  # receita negativa (rejeitada)
        elif r < 0.11:
            despesa = None  # valor ausente
        elif r < 0.14:
            custo = round(receita * 1.4, 2)  # custo > receita (quebra regra)

        records.append(
            {
                "IDENT": f"EMP_{i:05d}",
                "SETOR": rng.choice(setores),
                "UF": rng.choice(ufs),
                "RECEITA": "" if receita is None else receita,
                "CUSTO": custo,
                "DESPESA": "" if despesa is None else despesa,
                "LUCRO": lucro,
                "FUNCIONARIOS": funcionarios,
            }
        )

    with csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(records[0].keys()))
        writer.writeheader()
        writer.writerows(records)

    try:
        import pandas as pd

        df = pd.read_csv(csv_path)
        parq_path = out_dir / "empresas_sinteticas.parquet"
        df.to_parquet(parq_path, index=False)
        print(f"Gerado: {parq_path} ({len(df)} linhas)")
    except Exception:
        print("Aviso: pandas/pyarrow não instalado; apenas CSV foi gerado.")

    print(f"Gerado: {csv_path} ({len(records)} linhas)")
    return csv_path


if __name__ == "__main__":
    generate()
