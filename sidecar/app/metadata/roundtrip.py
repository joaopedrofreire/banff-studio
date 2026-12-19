"""Round-trip entre StrategyConfig (UI guiada), XMLs do banffprocessor e Excel (.xlsx)."""

from __future__ import annotations

import html
import re
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

import openpyxl

from app.metadata.models import (
    EditRule,
    JobStep,
    ProcessControl,
    StrategyConfig,
    StrategyValidationResult,
    ValidationIssue,
)

# Extrai identificadores plausíveis de variáveis de uma expressão de crítica.
_TOKEN_RE = re.compile(r"\b([A-Za-z_][A-Za-z0-9_]*)\b")
_RESERVED_WORDS = {
    "PASS",
    "FAIL",
    "AND",
    "OR",
    "NOT",
    "IF",
    "THEN",
    "ELSE",
    "ABS",
    "SUM",
    "MIN",
    "MAX",
    "NULL",
    "TRUE",
    "FALSE",
}


def validate_strategy(
    strategy: StrategyConfig,
    available_columns: list[str] | None = None,
    duplicate_id_count: int = 0,
) -> StrategyValidationResult:
    issues: list[ValidationIssue] = []

    if len(strategy.unit_id) > 64:
        issues.append(
            ValidationIssue(
                severity="error",
                field="unit_id",
                message=f"Nome da coluna de ID '{strategy.unit_id}' excede 64 caracteres.",
            )
        )
    if duplicate_id_count > 0:
        issues.append(
            ValidationIssue(
                severity="error",
                field="unit_id",
                message=f"A base possui {duplicate_id_count} registro(s) com ID duplicado em '{strategy.unit_id}'.",
            )
        )
    if available_columns:
        col_set = set(available_columns)
        if strategy.unit_id not in col_set:
            issues.append(
                ValidationIssue(
                    severity="error",
                    field="unit_id",
                    message=f"Coluna de ID '{strategy.unit_id}' não existe na base selecionada.",
                )
            )
        for col in available_columns:
            if len(col) > 64:
                issues.append(
                    ValidationIssue(
                        severity="warning",
                        field=col,
                        message=f"Coluna '{col}' excede 64 caracteres (limite do Banff Processor).",
                    )
                )

    enabled_steps = [s for s in strategy.steps if s.enabled]
    if not enabled_steps:
        issues.append(
            ValidationIssue(
                severity="error",
                field="steps",
                message="Ative ao menos uma etapa na estratégia antes de executar.",
            )
        )

    seqnos = [s.seqno for s in strategy.steps]
    if len(seqnos) != len(set(seqnos)):
        issues.append(
            ValidationIssue(
                severity="error",
                field="steps",
                message="Existem etapas com número de sequência (seqno) duplicado.",
            )
        )

    for rule in strategy.edits:
        if len(rule.edit_id) > 64:
            issues.append(
                ValidationIssue(
                    severity="error",
                    field=rule.edit_id,
                    message=f"ID da regra '{rule.edit_id}' excede 64 caracteres.",
                )
            )
        if available_columns:
            col_upper = {c.upper() for c in available_columns}
            for side in (rule.left_side, rule.right_side):
                for tok in _TOKEN_RE.findall(side):
                    if tok.upper() in _RESERVED_WORDS or tok.isdigit():
                        continue
                    if tok.upper() not in col_upper:
                        issues.append(
                            ValidationIssue(
                                severity="warning",
                                field=rule.edit_id,
                                message=f"Regra '{rule.edit_id}' referencia '{tok}', que não foi encontrada na base.",
                            )
                        )

    has_error = any(i.severity == "error" for i in issues)
    return StrategyValidationResult(valid=not has_error, issues=issues)


def _xml_header() -> str:
    return '<?xml version="1.0" encoding="UTF-8"?>\n<banffProcessor>\n'


def _xml_tag(tag: str, val: Any) -> str:
    return f"  <{tag}>{html.escape(str(val))}</{tag}>\n"


def generate_xml_bundle(strategy: StrategyConfig) -> dict[str, str]:
    """Gera o conjunto de arquivos XML compatíveis com o banffprocessor."""
    files: dict[str, str] = {}

    # jobs.xml
    lines = [_xml_header()]
    for step in sorted((s for s in strategy.steps if s.enabled), key=lambda x: x.seqno):
        lines.append("<jobs>\n")
        lines.append(_xml_tag("jobid", strategy.job_id))
        lines.append(_xml_tag("seqno", step.seqno))
        lines.append(_xml_tag("process", step.process))
        if step.edit_group_id and strategy.edits:
            lines.append(_xml_tag("editgroupid", step.edit_group_id))
        if step.spec_id:
            lines.append(_xml_tag("specid", step.spec_id))
        elif step.process == "donorimputation":
            lines.append(_xml_tag("specid", f"DON_{step.seqno}"))
        if step.control_id:
            lines.append(_xml_tag("controlid", step.control_id))
        lines.append("</jobs>\n")
    lines.append("</banffProcessor>\n")
    files["jobs.xml"] = "".join(lines)

    # edits.xml & editgroups.xml
    if strategy.edits:
        el = [_xml_header()]
        gl = [_xml_header()]
        for rule in strategy.edits:
            el.append("<edits>\n")
            el.append(_xml_tag("editid", rule.edit_id))
            el.append(_xml_tag("leftside", rule.left_side))
            el.append(_xml_tag("operator", rule.operator))
            el.append(_xml_tag("rightside", rule.right_side))
            if rule.modifier:
                el.append(_xml_tag("modifier", rule.modifier))
            el.append("</edits>\n")

            gl.append("<editgroups>\n")
            gl.append(_xml_tag("editgroupid", "DEFAULT"))
            gl.append(_xml_tag("editid", rule.edit_id))
            gl.append("</editgroups>\n")
        el.append("</banffProcessor>\n")
        gl.append("</banffProcessor>\n")
        files["edits.xml"] = "".join(el)
        files["editgroups.xml"] = "".join(gl)

    # donorspecs.xml
    donor_steps = [s for s in strategy.steps if s.enabled and s.process == "donorimputation"]
    if donor_steps:
        dl = [_xml_header()]
        for s in donor_steps:
            dl.append("<donorspecs>\n")
            dl.append(_xml_tag("specid", s.spec_id or f"DON_{s.seqno}"))
            dl.append(_xml_tag("mindonors", s.min_donors))
            dl.append(_xml_tag("pcentdonors", s.percent_donors))
            dl.append(_xml_tag("n", s.n_limit))
            if s.must_match_vars:
                dl.append(_xml_tag("mustmatchid", " ".join(s.must_match_vars)))
            dl.append("</donorspecs>\n")
        dl.append("</banffProcessor>\n")
        files["donorspecs.xml"] = "".join(dl)

    # processcontrols.xml
    if strategy.controls:
        cl = [_xml_header()]
        for ctrl in strategy.controls:
            cl.append("<processcontrols>\n")
            cl.append(_xml_tag("controlid", ctrl.control_id))
            cl.append(_xml_tag("targetfile", ctrl.target_file))
            cl.append(_xml_tag("parameter", ctrl.action))
            cl.append(_xml_tag("value", ctrl.condition))
            cl.append("</processcontrols>\n")
        cl.append("</banffProcessor>\n")
        files["processcontrols.xml"] = "".join(cl)

    # processoutputs.xml
    pl = [
        _xml_header(),
        "<processoutputs>\n",
        _xml_tag("output_name", "status"),
        _xml_tag("requested", "TRUE"),
        "</processoutputs>\n",
        "</banffProcessor>\n",
    ]
    files["processoutputs.xml"] = "".join(pl)

    # Aplica overrides manuais do Modo Avançado
    for fname, content in strategy.raw_xml_overrides.items():
        if fname.endswith(".xml") and content.strip():
            files[fname] = content

    return files


def write_xml_bundle(strategy: StrategyConfig, metadata_dir: Path) -> list[str]:
    metadata_dir.mkdir(parents=True, exist_ok=True)
    bundle = generate_xml_bundle(strategy)
    written = []
    for name, content in bundle.items():
        path = metadata_dir / name
        path.write_text(content, encoding="utf-8")
        written.append(str(path))
    return written


def export_strategy_to_excel(strategy: StrategyConfig, xlsx_path: Path) -> Path:
    """Exporta StrategyConfig para planilha .xlsx compatível com banffprocessor."""
    xlsx_path.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()

    ws_jobs = wb.active
    ws_jobs.title = "Jobs"
    ws_jobs.append(["jobid", "seqno", "process", "editgroupid", "specid", "controlid"])
    for s in sorted(strategy.steps, key=lambda x: x.seqno):
        ws_jobs.append(
            [
                strategy.job_id,
                s.seqno,
                s.process,
                s.edit_group_id or "",
                s.spec_id or (f"DON_{s.seqno}" if s.process == "donorimputation" else ""),
                s.control_id or "",
            ]
        )

    ws_edits = wb.create_sheet("Edits")
    ws_edits.append(["editid", "leftside", "operator", "rightside", "modifier"])
    for r in strategy.edits:
        ws_edits.append([r.edit_id, r.left_side, r.operator, r.right_side, r.modifier])

    ws_eg = wb.create_sheet("EditGroups")
    ws_eg.append(["editgroupid", "editid"])
    for r in strategy.edits:
        ws_eg.append(["DEFAULT", r.edit_id])

    ws_donor = wb.create_sheet("DonorSpecs")
    ws_donor.append(["specid", "mindonors", "pcentdonors", "n", "mustmatchid"])
    for s in strategy.steps:
        if s.process == "donorimputation":
            ws_donor.append(
                [
                    s.spec_id or f"DON_{s.seqno}",
                    s.min_donors,
                    s.percent_donors,
                    s.n_limit,
                    " ".join(s.must_match_vars),
                ]
            )

    ws_ctrl = wb.create_sheet("ProcessControls")
    ws_ctrl.append(["controlid", "targetfile", "parameter", "value"])
    for c in strategy.controls:
        ws_ctrl.append([c.control_id, c.target_file, c.action, c.condition])

    wb.save(xlsx_path)
    return xlsx_path


def import_strategy_from_excel(xlsx_path: Path, unit_id: str) -> StrategyConfig:
    """Importa uma planilha Excel no template do banffprocessor para StrategyConfig."""
    wb = openpyxl.load_workbook(xlsx_path, data_only=True)

    def _rows(sheet_name: str) -> list[dict[str, Any]]:
        matched = next((n for n in wb.sheetnames if n.casefold() == sheet_name.casefold()), None)
        if not matched:
            return []
        ws = wb[matched]
        raw = list(ws.iter_rows(values_only=True))
        if not raw:
            return []
        headers = [str(h).strip().lower() if h is not None else "" for h in raw[0]]
        out = []
        for r in raw[1:]:
            if all(v is None or str(v).strip() == "" for v in r):
                continue
            out.append({headers[i]: r[i] for i in range(min(len(headers), len(r))) if headers[i]})
        return out

    job_id = "job_importado"
    steps: list[JobStep] = []
    for idx, r in enumerate(_rows("Jobs"), start=1):
        if r.get("jobid"):
            job_id = str(r["jobid"])
        proc = str(r.get("process", "editstats")).strip().lower()
        steps.append(
            JobStep(
                seqno=int(r.get("seqno") or idx),
                process=proc,  # type: ignore[arg-type]
                label=proc,
                enabled=True,
                edit_group_id=str(r["editgroupid"]) if r.get("editgroupid") else "DEFAULT",
                spec_id=str(r["specid"]) if r.get("specid") else None,
                control_id=str(r["controlid"]) if r.get("controlid") else None,
            )
        )

    edits: list[EditRule] = []
    for r in _rows("Edits"):
        if not r.get("editid"):
            continue
        edits.append(
            EditRule(
                edit_id=str(r["editid"]),
                left_side=str(r.get("leftside", "")),
                operator=str(r.get("operator", ">=")),  # type: ignore[arg-type]
                right_side=str(r.get("rightside", "0")),
                modifier=str(r.get("modifier") or ""),  # type: ignore[arg-type]
            )
        )

    controls: list[ProcessControl] = []
    for r in _rows("ProcessControls"):
        if not r.get("controlid"):
            continue
        controls.append(
            ProcessControl(
                control_id=str(r["controlid"]),
                target_file=str(r.get("targetfile") or "indata"),
                action=str(r.get("parameter") or "exclude_where"),  # type: ignore[arg-type]
                condition=str(r.get("value") or ""),
            )
        )

    return StrategyConfig(job_id=job_id, unit_id=unit_id, edits=edits, controls=controls, steps=steps)


def parse_jobs_xml_to_strategy(xml_content: str, unit_id: str) -> StrategyConfig:
    """Importa um arquivo jobs.xml para StrategyConfig."""
    root = ET.fromstring(xml_content)
    steps: list[JobStep] = []
    job_id = "job_xml"
    for idx, node in enumerate(root.findall("jobs"), start=1):
        jid = node.findtext("jobid")
        if jid:
            job_id = jid.strip()
        proc = (node.findtext("process") or "editstats").strip().lower()
        seq = int((node.findtext("seqno") or str(idx)).strip())
        steps.append(
            JobStep(
                seqno=seq,
                process=proc,  # type: ignore[arg-type]
                label=proc,
                enabled=True,
                edit_group_id=(node.findtext("editgroupid") or "DEFAULT").strip(),
                spec_id=(node.findtext("specid") or "").strip() or None,
                control_id=(node.findtext("controlid") or "").strip() or None,
            )
        )
    return StrategyConfig(
        job_id=job_id,
        unit_id=unit_id,
        steps=steps,
        raw_xml_overrides={"jobs.xml": xml_content},
    )
