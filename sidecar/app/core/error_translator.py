"""Tradutor de erros técnicos (Python, DuckDB, banff, banffprocessor) para PT-BR.

Retorna um dicionário padronizado para o cartão de erro acionável na UI:
- code: identificador interno
- title: título curto em linguagem de negócio
- what_happened: explicação clara do problema
- what_to_do: lista de ações práticas
- technical_details: traceback/mensagem bruta recolhível
"""

from __future__ import annotations

import traceback
from dataclasses import asdict, dataclass


@dataclass
class FriendlyError:
    code: str
    title: str
    what_happened: str
    what_to_do: list[str]
    technical_details: str

    def to_dict(self) -> dict:
        return asdict(self)


def translate_exception(exc: BaseException, context: str = "") -> dict:
    tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    raw_msg = f"{type(exc).__name__}: {exc}"
    haystack = f"{raw_msg}\n{tb}".lower()

    if isinstance(exc, PermissionError) or "permission denied" in haystack or "used by another process" in haystack or "errno 13" in haystack:
        return FriendlyError(
            code="FILE_LOCKED",
            title="Arquivo bloqueado ou sem permissão de acesso",
            what_happened="O sistema não conseguiu ler ou gravar o arquivo. No Windows, isso costuma acontecer quando a planilha (.xlsx) ou o arquivo de saída está aberto no Excel ou em outro programa.",
            what_to_do=[
                "Feche o arquivo no Excel ou em qualquer outro aplicativo e tente novamente.",
                "Verifique se a pasta de destino não está protegida contra gravação (ex.: pasta do OneDrive sincronizando ou diretório de sistema).",
                "Se o arquivo estiver em rede, copie-o para uma pasta local.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    if isinstance(exc, FileNotFoundError) or "no such file or directory" in haystack:
        return FriendlyError(
            code="FILE_NOT_FOUND",
            title="Arquivo ou pasta não encontrado",
            what_happened="Um arquivo informado no projeto ou na estratégia não existe mais no caminho salvo.",
            what_to_do=[
                "Verifique se o arquivo foi movido, renomeado ou excluído.",
                "Selecione o arquivo novamente no assistente 'Novo Projeto'.",
                "Evite desconectar unidades externas (pen drive/rede) durante a execução.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    if isinstance(exc, MemoryError) or "out of memory" in haystack or "could not allocate" in haystack or "duckdb.outofmemoryexception" in haystack:
        return FriendlyError(
            code="OUT_OF_MEMORY",
            title="Memória RAM insuficiente para processar a base",
            what_happened="O volume de dados ou a operação de crítica/imputação excedeu a memória disponível no computador.",
            what_to_do=[
                "Use o botão 'Testar em amostra (5%)' para validar suas regras com menos memória.",
                "Configure uma pasta temporária de spill em disco com bastante espaço livre nas configurações.",
                "Feche outros aplicativos pesados e prefira arquivos no formato Parquet em vez de XLSX/CSV.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    if "binder exception" in haystack or "referenced column" in haystack or "column" in haystack and "not found" in haystack:
        return FriendlyError(
            code="MISSING_COLUMN",
            title="Coluna ausente na base de dados",
            what_happened="Uma regra ou etapa da estratégia faz referência a uma coluna que não existe na base selecionada (ou está com maiúsculas/minúsculas ou espaços diferentes).",
            what_to_do=[
                "Revise os nomes das variáveis nas regras de crítica e no identificador único (ID).",
                "Confirme se o arquivo selecionado corresponde à estratégia carregada.",
                "Lembre-se de que o Banff Processor limita nomes de variáveis a 64 caracteres.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    if "metadataconstrainterror" in haystack or "xmlschema" in haystack or "syntax" in haystack or "edit" in haystack and "parse" in haystack:
        return FriendlyError(
            code="RULE_SYNTAX",
            title="Erro de sintaxe em regra ou metadados XML",
            what_happened="Uma expressão de crítica (edit) ou arquivo XML de metadados não está no formato esperado pelo Banff Processor.",
            what_to_do=[
                "Abra a aba 'Estratégia' e confira se todas as regras terminam corretamente e usam operadores válidos (ex.: receita >= 0;).",
                "Se importou um XML ou Excel externo, verifique se todos os campos obrigatórios estão preenchidos.",
                "Use a validação pré-execução para localizar rapidamente qual regra precisa de ajuste.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    if "no module named 'banff'" in haystack or "no module named 'banffprocessor'" in haystack:
        return FriendlyError(
            code="BANFF_MISSING",
            title="Motor estatístico Banff não instalado neste ambiente",
            what_happened="O pacote nativo `banff` ou `banffprocessor` não foi encontrado neste Python. Em Macs Apple Silicon (ARM64), o `banff` não possui wheel nativa no PyPI — use o build `linux/amd64` (Docker) ou o instalador empacotado.",
            what_to_do=[
                "Ative o 'Modo Simulação (Sandbox de UI)' se quiser testar o fluxo visual localmente no Mac ARM64.",
                "Para executar o motor real do Banff, rode o sidecar no container Docker linux/amd64, em Linux x86_64 ou no Windows.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    if "procedurereturncodeerror" in haystack or "return code" in haystack:
        return FriendlyError(
            code="BANFF_PROC_ERROR",
            title="Uma etapa do Banff Processor falhou",
            what_happened="O motor estatístico retornou um código de erro ao executar uma das etapas da estratégia (por exemplo: falta de doadores válidos ou inconsistência nos parâmetros).",
            what_to_do=[
                "Verifique o log da execução para identificar qual etapa (ex.: donorimputation, errorloc) parou.",
                "Confirme se há registros válidos suficientes para atuar como doadores na base ou amostra.",
                "Teste reduzir temporariamente a rigidez dos Process Controls.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    if "conversion exception" in haystack or "could not convert string" in haystack:
        return FriendlyError(
            code="TYPE_MISMATCH",
            title="Tipo de dado incompatível em uma coluna",
            what_happened="O DuckDB encontrou texto em uma coluna que precisa ser numérica (ex.: '1.234,56', 'N/A' ou espaço em branco).",
            what_to_do=[
                "Verifique os alertas de tipo exibidos no passo 2 do assistente 'Novo Projeto'.",
                "Padronize o separador decimal (ponto) ou converta a coluna para numérico antes da imputação.",
            ],
            technical_details=f"{context}\n{tb}".strip(),
        ).to_dict()

    return FriendlyError(
        code="UNEXPECTED_ERROR",
        title="Ocorreu um erro inesperado",
        what_happened=str(exc) or "Não foi possível concluir a operação solicitada.",
        what_to_do=[
            "Tente repetir a operação com uma amostra de 5% para isolar o problema.",
            "Expanda 'Ver detalhes técnicos' abaixo para consultar o registro completo.",
        ],
        technical_details=f"{context}\n{tb}".strip(),
    ).to_dict()
