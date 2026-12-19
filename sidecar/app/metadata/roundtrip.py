"""Round-trip entre StrategyConfig (fluxograma UI), XMLs do banffprocessor e Excel (.xlsx)."""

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

NEEDS_EDITS_PROCS = {"editstats", "verifyedits", "errorloc", "donorimputation", "deterministic", "prorate"}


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

    enabled_steps = sorted([s for s in strategy.steps if s.enabled], key=lambda x: x.seqno)
    if not enabled_steps:
        issues.append(
            ValidationIssue(
                severity="error",
                field="steps",
                message="Ative ao menos uma etapa no fluxograma antes de executar.",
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

    edit_groups = {r.group_id for r in strategy.edits}
    control_ids = {c.control_id for c in strategy.controls}

    # Alertas inteligentes de ordem do pipeline (estilo Databricks DAG linter)
    seen_errorloc_or_outlier = False
    for step in enabled_steps:
        step_ref = f"Etapa #{step.seqno} ({step.label or step.process})"
        if step.process in {"errorloc", "outlier"}:
            seen_errorloc_or_outlier = True
        if step.process == "donorimputation" and not seen_errorloc_or_outlier:
            issues.append(
                ValidationIssue(
                    severity="warning",
                    field=step_ref,
                    message="Imputação por doador normalmente vem após 'Localização de erros (errorloc)' ou 'Detecção de outliers' para saber quais campos imputar (FTI).",
                )
            )
        if step.process in NEEDS_EDITS_PROCS:
            if not step.edit_group_id:
                issues.append(
                    ValidationIssue(
                        severity="warning",
                        field=step_ref,
                        message=f"Procedimento '{step.process}' requer um grupo de regras (edit_group_id).",
                    )
                )
            elif strategy.edits and step.edit_group_id not in edit_groups:
                issues.append(
                    ValidationIssue(
                        severity="warning",
                        field=step_ref,
                        message=f"Grupo de regras '{step.edit_group_id}' selecionado na etapa não possui regras cadastradas.",
                    )
                )
            elif not strategy.edits:
                issues.append(
                    ValidationIssue(
                        severity="warning",
                        field=step_ref,
                        message=f"Cadastre ao menos uma regra de crítica para alimentar '{step.process}'.",
                    )
                )
        if step.control_id and step.control_id not in control_ids:
            issues.append(
                ValidationIssue(
                    severity="error",
                    field=step_ref,
                    message=f"Filtro Process Control '{step.control_id}' associado não existe.",
                )
            )
        if step.process == "outlier" and step.mii <= step.mei:
            issues.append(
                ValidationIssue(
                    severity="warning",
                    field=step_ref,
                    message="Em Detecção de Outliers (HB), o multiplicador de imputação (MII) deve ser maior que o de exclusão (MEI).",
                )
            )

    seen_edit_ids: set[str] = set()
    for rule in strategy.edits:
        if rule.edit_id in seen_edit_ids:
            issues.append(
                ValidationIssue(
                    severity="error",
                    field=rule.edit_id,
                    message=f"ID de regra duplicado: '{rule.edit_id}'.",
                )
            )
        seen_edit_ids.add(rule.edit_id)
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


def _default_spec_id(step: JobStep) -> str | None:
    if step.spec_id:
        return step.spec_id
    prefixes = {
        "donorimputation": "DON",
        "errorloc": "ERRLOC",
        "outlier": "OUTLIER",
        "prorate": "PRORATE",
        "massimputation": "MASS",
        "estimator": "EST",
    }
    pref = prefixes.get(step.process)
    return f"{pref}_{step.seqno}" if pref else None


def generate_xml_bundle(strategy: StrategyConfig) -> dict[str, str]:
    """Gera o conjunto completo de arquivos XML compatíveis com o banffprocessor."""
    files: dict[str, str] = {}
    varlists: list[tuple[str, list[str]]] = []

    def register_varlist(vl_id: str, cols: list[str]) -> str | None:
        cleaned = [c.strip() for c in cols if c and c.strip()]
        if not cleaned:
            return None
        varlists.append((vl_id, cleaned))
        return vl_id

    enabled_steps = sorted((s for s in strategy.steps if s.enabled), key=lambda x: x.seqno)

    # jobs.xml
    lines = [_xml_header()]
    for step in enabled_steps:
        lines.append("<jobs>\n")
        lines.append(_xml_tag("jobid", strategy.job_id))
        lines.append(_xml_tag("seqno", step.seqno))
        lines.append(_xml_tag("process", step.process))
        if step.edit_group_id and strategy.edits and step.process in NEEDS_EDITS_PROCS:
            lines.append(_xml_tag("editgroupid", step.edit_group_id))
        spec_id = _default_spec_id(step)
        if spec_id:
            lines.append(_xml_tag("specid", spec_id))
        if step.control_id:
            lines.append(_xml_tag("controlid", step.control_id))
        by_id = register_varlist(f"BY_{step.seqno}", step.by_vars)
        if by_id:
            lines.append(_xml_tag("byid", by_id))
        lines.append(_xml_tag("acceptnegative", "y" if step.accept_negative else "n"))
        lines.append("</jobs>\n")
    lines.append("</banffProcessor>\n")
    files["jobs.xml"] = "".join(lines)

    # edits.xml & editgroups.xml (suporta múltiplos grupos)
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
            gl.append(_xml_tag("editgroupid", rule.group_id or "DEFAULT"))
            gl.append(_xml_tag("editid", rule.edit_id))
            gl.append("</editgroups>\n")
        el.append("</banffProcessor>\n")
        gl.append("</banffProcessor>\n")
        files["edits.xml"] = "".join(el)
        files["editgroups.xml"] = "".join(gl)

    # donorspecs.xml
    donor_steps = [s for s in enabled_steps if s.process == "donorimputation"]
    if donor_steps:
        dl = [_xml_header()]
        for s in donor_steps:
            dl.append("<donorspecs>\n")
            dl.append(_xml_tag("specid", _default_spec_id(s)))
            dl.append(_xml_tag("mindonors", s.min_donors))
            dl.append(_xml_tag("pcentdonors", s.percent_donors))
            dl.append(_xml_tag("n", s.n_limit))
            dl.append(_xml_tag("eligdon", s.elig_don))
            if s.random_donor:
                dl.append(_xml_tag("random", "y"))
            mm_id = register_varlist(f"MM_{s.seqno}", s.must_match_vars)
            if mm_id:
                dl.append(_xml_tag("mustmatchid", mm_id))
            dl.append("</donorspecs>\n")
        dl.append("</banffProcessor>\n")
        files["donorspecs.xml"] = "".join(dl)

    # errorlocspecs.xml
    errloc_steps = [s for s in enabled_steps if s.process == "errorloc"]
    if errloc_steps:
        erl = [_xml_header()]
        for s in errloc_steps:
            erl.append("<errorlocspecs>\n")
            erl.append(_xml_tag("specid", _default_spec_id(s)))
            if s.cardinality is not None and s.cardinality > 0:
                erl.append(_xml_tag("cardinality", s.cardinality))
            erl.append(_xml_tag("timeperobs", s.time_per_obs))
            erl.append("</errorlocspecs>\n")
        erl.append("</banffProcessor>\n")
        files["errorlocspecs.xml"] = "".join(erl)

    # outlierspecs.xml
    outlier_steps = [s for s in enabled_steps if s.process == "outlier"]
    if outlier_steps:
        ol = [_xml_header()]
        for s in outlier_steps:
            ol.append("<outlierspecs>\n")
            ol.append(_xml_tag("specid", _default_spec_id(s)))
            ol.append(_xml_tag("method", s.outlier_method))
            ol.append(_xml_tag("mii", s.mii))
            ol.append(_xml_tag("mei", s.mei))
            ol.append(_xml_tag("minobs", s.min_obs))
            v_id = register_varlist(f"OUTVAR_{s.seqno}", s.target_vars)
            if v_id:
                ol.append(_xml_tag("varid", v_id))
            ol.append("</outlierspecs>\n")
        ol.append("</banffProcessor>\n")
        files["outlierspecs.xml"] = "".join(ol)

    # proratespecs.xml
    prorate_steps = [s for s in enabled_steps if s.process == "prorate"]
    if prorate_steps:
        prl = [_xml_header()]
        for s in prorate_steps:
            prl.append("<proratespecs>\n")
            prl.append(_xml_tag("specid", _default_spec_id(s)))
            prl.append(_xml_tag("decimal", s.prorate_decimal))
            prl.append(_xml_tag("lowerbound", s.lower_bound))
            prl.append(_xml_tag("upperbound", s.upper_bound))
            prl.append(_xml_tag("modifier", s.prorate_modifier))
            prl.append(_xml_tag("method", s.prorate_method))
            prl.append("</proratespecs>\n")
        prl.append("</banffProcessor>\n")
        files["proratespecs.xml"] = "".join(prl)

    # massimputationspecs.xml
    mass_steps = [s for s in enabled_steps if s.process == "massimputation"]
    if mass_steps:
        ml = [_xml_header()]
        for s in mass_steps:
            ml.append("<massimputationspecs>\n")
            ml.append(_xml_tag("specid", _default_spec_id(s)))
            ml.append(_xml_tag("mindonors", s.min_donors))
            ml.append(_xml_tag("pcentdonors", s.percent_donors))
            mm_id = register_varlist(f"MASSMM_{s.seqno}", s.must_match_vars)
            if mm_id:
                ml.append(_xml_tag("mustmatchid", mm_id))
            must_imp = register_varlist(f"MASSIMP_{s.seqno}", s.target_vars)
            if must_imp:
                ml.append(_xml_tag("mustimputeid", must_imp))
            ml.append("</massimputationspecs>\n")
        ml.append("</banffProcessor>\n")
        files["massimputationspecs.xml"] = "".join(ml)

    # estimatorspecs.xml & estimators.xml
    est_steps = [s for s in enabled_steps if s.process == "estimator"]
    if est_steps:
        esl = [_xml_header()]
        est_items = [_xml_header()]
        has_items = False
        for s in est_steps:
            est_id = f"ESTLIST_{s.seqno}"
            esl.append("<estimatorspecs>\n")
            esl.append(_xml_tag("specid", _default_spec_id(s)))
            esl.append(_xml_tag("estimatorid", est_id))
            esl.append("</estimatorspecs>\n")
            for idx, tvar in enumerate(s.target_vars, start=1):
                has_items = True
                est_items.append("<estimators>\n")
                est_items.append(_xml_tag("estimatorid", est_id))
                est_items.append(_xml_tag("seqno", idx))
                est_items.append(_xml_tag("fieldid", tvar))
                est_items.append(_xml_tag("algorithmname", s.estimator_algorithm))
                if s.aux_vars:
                    est_items.append(_xml_tag("auxvariables", ",".join(s.aux_vars)))
                est_items.append("</estimators>\n")
        esl.append("</banffProcessor>\n")
        est_items.append("</banffProcessor>\n")
        files["estimatorspecs.xml"] = "".join(esl)
        if has_items:
            files["estimators.xml"] = "".join(est_items)

    # varlists.xml
    if varlists:
        vl = [_xml_header()]
        for vl_id, cols in varlists:
            for idx, col in enumerate(cols, start=1):
                vl.append("<varlists>\n")
                vl.append(_xml_tag("varlistid", vl_id))
                vl.append(_xml_tag("seqno", idx))
                vl.append(_xml_tag("fieldid", col))
                vl.append("</varlists>\n")
        vl.append("</banffProcessor>\n")
        files["varlists.xml"] = "".join(vl)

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

    # Overrides manuais do Modo Avançado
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
    ws_jobs.append(["jobid", "seqno", "process", "editgroupid", "specid", "controlid", "acceptnegative"])
    for s in sorted(strategy.steps, key=lambda x: x.seqno):
        ws_jobs.append(
            [
                strategy.job_id,
                s.seqno,
                s.process,
                s.edit_group_id or "",
                _default_spec_id(s) or "",
                s.control_id or "",
                "y" if s.accept_negative else "n",
            ]
        )

    ws_edits = wb.create_sheet("Edits")
    ws_edits.append(["editid", "leftside", "operator", "rightside", "modifier"])
    for r in strategy.edits:
        ws_edits.append([r.edit_id, r.left_side, r.operator, r.right_side, r.modifier])

    ws_eg = wb.create_sheet("EditGroups")
    ws_eg.append(["editgroupid", "editid"])
    for r in strategy.edits:
        ws_eg.append([r.group_id or "DEFAULT", r.edit_id])

    ws_donor = wb.create_sheet("DonorSpecs")
    ws_donor.append(["specid", "mindonors", "pcentdonors", "n", "eligdon", "mustmatchid"])
    for s in strategy.steps:
        if s.process == "donorimputation":
            ws_donor.append(
                [
                    _default_spec_id(s),
                    s.min_donors,
                    s.percent_donors,
                    s.n_limit,
                    s.elig_don,
                    f"MM_{s.seqno}" if s.must_match_vars else "",
                ]
            )

    ws_err = wb.create_sheet("ErrorlocSpecs")
    ws_err.append(["specid", "cardinality", "timeperobs"])
    for s in strategy.steps:
        if s.process == "errorloc":
            ws_err.append([_default_spec_id(s), s.cardinality or "", s.time_per_obs])

    ws_out = wb.create_sheet("OutlierSpecs")
    ws_out.append(["specid", "method", "mii", "mei", "minobs"])
    for s in strategy.steps:
        if s.process == "outlier":
            ws_out.append([_default_spec_id(s), s.outlier_method, s.mii, s.mei, s.min_obs])

    ws_pro = wb.create_sheet("ProrateSpecs")
    ws_pro.append(["specid", "decimal", "lowerbound", "upperbound", "modifier", "method"])
    for s in strategy.steps:
        if s.process == "prorate":
            ws_pro.append(
                [
                    _default_spec_id(s),
                    s.prorate_decimal,
                    s.lower_bound,
                    s.upper_bound,
                    s.prorate_modifier,
                    s.prorate_method,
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

    group_by_edit: dict[str, str] = {}
    for r in _rows("EditGroups"):
        if r.get("editid") and r.get("editgroupid"):
            group_by_edit[str(r["editid"])] = str(r["editgroupid"])

    job_id = "job_importado"
    steps: list[JobStep] = []
    for idx, r in enumerate(_rows("Jobs"), start=1):
        if r.get("jobid"):
            job_id = str(r["jobid"])
        proc = str(r.get("process", "editstats")).strip().lower()
        seq = int(r.get("seqno") or idx)
        steps.append(
            JobStep(
                step_id=f"step_{seq}",
                seqno=seq,
                process=proc,  # type: ignore[arg-type]
                label=proc,
                enabled=True,
                edit_group_id=str(r["editgroupid"]) if r.get("editgroupid") else "DEFAULT",
                spec_id=str(r["specid"]) if r.get("specid") else None,
                control_id=str(r["controlid"]) if r.get("controlid") else None,
                accept_negative=str(r.get("acceptnegative", "n")).strip().lower() in {"y", "yes", "true", "1"},
            )
        )

    edits: list[EditRule] = []
    for r in _rows("Edits"):
        if not r.get("editid"):
            continue
        eid = str(r["editid"])
        edits.append(
            EditRule(
                edit_id=eid,
                group_id=group_by_edit.get(eid, "DEFAULT"),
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
                step_id=f"step_{seq}",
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
