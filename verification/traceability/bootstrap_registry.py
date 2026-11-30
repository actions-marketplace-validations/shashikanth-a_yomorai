#!/usr/bin/env python3
"""Generate verification/traceability/requirements.yaml from the OpenSpec specs.

Bootstrap for the pre-implementation gate; ported to TypeScript in task 3.1.
The registry never stores a verification status: status is computed from CI
results by the verification report (VERIFY-002).

Usage: python3 verification/traceability/bootstrap_registry.py [--check]
"""
import glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SPEC_GLOBS = ["openspec/specs/**/spec.md", "openspec/changes/*/specs/**/spec.md"]
TASKS = glob.glob(os.path.join(ROOT, "openspec/changes/*/tasks.md"))
OUT = os.path.join(ROOT, "verification/traceability/requirements.yaml")

# Requirement -> (model, invariants / properties). Mirrors formal/README.md.
MODEL = {
    "AUTHZ-001": ("approval", ["ExecImpliesApprovedSha"]),
    "AUTHZ-002": ("approval", ["ExecImpliesApprovedSha", "ApprovalsOnlyForHead"]),
    "AUTHZ-003": ("approval", ["ApprovalsOnlyForHead"]),
    "AUTHZ-004": ("approval", ["ApproverHadPermission"]),
    "AUTHZ-007": ("approval", ["NoExecOnStaleApproval"]),
    "LIFE-001": ("execution", ["AtMostOneLive"]),
    "LIFE-002": ("execution", ["TerminalIsFinal"]),
    "LIFE-004": ("execution", ["AtMostOneExecPerTarget", "AtMostOneLive"]),
    "LIFE-005": ("execution", ["RunningEventuallyTerminal"]),
    "LIFE-006": ("execution", ["NoStageAfterCancel"]),
    "LIFE-007": ("execution", ["NoPublishWhenStale"]),
    "LIFE-008": ("execution", ["CompletedStageNotReRun"]),
    "BUDGET-002": ("budget", ["NoOpWithoutReservation", "WithinBudget"]),
    "BUDGET-003": ("budget", ["WithinBudget", "IdleHoldsNothing", "ReservationsEventuallySettle"]),
    "BUDGET-005": ("budget", ["WithinBudget"]),
    "BROWSER-006": ("isolation", ["ContextSingleOwner", "ContextDestroyedOnEnd"]),
    "AUTH-004": ("isolation", ["NoSecretAcrossRepoEnv"]),
    "AUTH-006": ("isolation", ["NoCookieOutsideOrigin"]),
    "CLASS-003": ("classification", ["ConfirmedNeedsCompleteEvidence", "IntendedNeedsIntentRef", "LabelIsFinal"]),
    "CLASS-004": ("classification", ["MissingEvidenceNotNegative"]),
    "CLASS-009": ("classification", ["EnvironmentalNeedsCause"]),
    "CLASS-011": ("classification", ["ConfirmedNeedsCompleteEvidence"]),
    "PERF-004": ("classification", ["IncomparableNoPerfVerdict"]),
}
MODULE = {"approval": "Approval", "execution": "Execution", "budget": "Budget",
          "isolation": "Isolation", "classification": "Classification"}

# Named critical mutations (VERIFY-005 plus three added in task 24.2).
MUTATION = {
    "AUTHZ-001": "remove-approval-validation",
    "AUTHZ-002": "allow-unapproved-sha",
    "LIFE-007": "allow-stale-publish",
    "BUDGET-002": "skip-budget-reservation",
    "BROWSER-006": "reuse-browser-session-across-prs",
    "RUNTIME-003": "suppress-runtime-errors",
    "PERF-004": "missing-perf-evidence-as-improvement",
    "CLASS-003": "promote-inconclusive-to-confirmed",
    "LIFE-009": "skip-webhook-signature-check",
    "SCEN-003": "remove-production-guard",
    "MODEL-004": "remove-prompt-redaction",
}

# Capabilities whose acceptance evidence is mainly integration or browser e2e.
INTEGRATION = {"deployment-discovery", "github-reporting", "self-hosted-deployment",
               "evidence-storage", "model-adapters", "mcp-server", "cli"}
E2E = {"browser-execution", "scenario-planning", "review-dashboard", "landing-site",
       "test-authentication", "performance-analysis", "test-generation"}


def spec_files():
    seen = []
    for g in SPEC_GLOBS:
        seen += sorted(glob.glob(os.path.join(ROOT, g), recursive=True))
    return seen


def parse(path):
    cap = os.path.basename(os.path.dirname(path))
    text = open(path).read()
    blocks = re.split(r"(?m)^### Requirement: ", text)[1:]
    for b in blocks:
        title = b.splitlines()[0].strip()
        m = re.search(r"(?m)^ID ([A-Z]+-\d{3})( \(critical\))?\. (.*)$", b)
        if not m:
            raise SystemExit(f"{path}: requirement '{title}' has no ID line")
        scenarios = re.findall(r"(?m)^#### Scenario: (.+)$", b)
        yield {"id": m.group(1), "critical": bool(m.group(2)), "title": title,
               "statement": m.group(3).strip(), "capability": cap,
               "spec": os.path.relpath(path, ROOT), "scenarios": scenarios}


def task_refs():
    refs = {}
    for t in TASKS:
        for line in open(t).read().splitlines():
            m = re.match(r"- \[[ xX]\] (\d+\.\d+) ", line)
            if not m:
                continue
            ids = set(re.findall(r"[A-Z]+-\d{3}", line))
            for a, b, c in re.findall(r"([A-Z]+)-(\d{3})\.\.(?:[A-Z]+-)?(\d{3})", line):
                ids |= {f"{a}-{n:03d}" for n in range(int(b), int(c) + 1)}
            for i in ids:
                refs.setdefault(i, []).append(m.group(1))
            for pfx in re.findall(r"([A-Z]+)-\*", line):
                refs.setdefault(pfx + "-*", []).append(m.group(1))
    return refs


def q(s):
    return json.dumps(s, ensure_ascii=False)


def main():
    reqs = [r for f in spec_files() for r in parse(f)]
    ids = [r["id"] for r in reqs]
    dup = sorted({i for i in ids if ids.count(i) > 1})
    if dup:
        raise SystemExit(f"duplicate requirement IDs: {dup}")
    refs = task_refs()
    reqs.sort(key=lambda r: (r["capability"], r["id"]))
    out = ["# Requirements traceability registry.",
           "# Generated by bootstrap_registry.py from the OpenSpec specs; do not edit ids or statements by hand.",
           "# 'methods' and 'artifacts' are PLANNED verification until the artifact exists and passes in CI.",
           "# Status is never stored here: the verification report computes it from CI results (VERIFY-002).",
           f"count: {len(reqs)}",
           f"critical: {sum(r['critical'] for r in reqs)}",
           "requirements:"]
    for r in reqs:
        rid, cap = r["id"], r["capability"]
        prefix = rid.split("-")[0]
        tasks = sorted(set(refs.get(rid, []) + refs.get(prefix + "-*", [])),
                       key=lambda x: [int(n) for n in x.split(".")])
        methods = ["acceptance"]
        arts = [("acceptance", f"verification/acceptance/{cap}.test.ts", f"[{rid}]", False)]
        if cap in INTEGRATION:
            methods.append("integration")
            arts.append(("integration", f"verification/contracts/{cap}.contract.test.ts", f"[{rid}]", False))
        if cap in E2E:
            methods.append("e2e")
            arts.append(("e2e", f"verification/acceptance/e2e/{cap}.spec.ts", f"[{rid}]", False))
        if rid in MODEL:
            model, invs = MODEL[rid]
            methods += ["model", "property"]
            arts.append(("model", f"formal/{model}/{MODULE[model]}.tla", ", ".join(invs), True))
            arts.append(("property", f"verification/model-based/{model}.conformance.test.ts", f"[{rid}]", False))
        if rid in MUTATION:
            methods.append("mutation")
            arts.append(("mutation", f"verification/mutations/{MUTATION[rid]}.patch", "must be killed", False))
        if r["critical"] and rid not in MODEL and cap not in INTEGRATION | E2E:
            methods.append("adversarial")
            arts.append(("adversarial", f"verification/adversarial/{cap}.test.ts", f"[{rid}]", False))
        out += [f"  - id: {rid}",
                f"    title: {q(r['title'])}",
                f"    capability: {cap}",
                f"    critical: {'true' if r['critical'] else 'false'}",
                f"    statement: {q(r['statement'])}",
                f"    spec: {r['spec']}",
                "    acceptance:"]
        out += [f"      - {q(sc)}" for sc in r["scenarios"]]
        out.append(f"    methods: [{', '.join(methods)}]")
        out.append("    artifacts:")
        for kind, path, ref, exists in arts:
            out.append(f"      - {{kind: {kind}, path: {path}, ref: {q(ref)}, exists: {'true' if exists else 'false'}}}")
        out.append(f"    tasks: [{', '.join(q(t) for t in tasks)}]")
    text = "\n".join(out) + "\n"
    untasked = [r["id"] for r in reqs if not (refs.get(r["id"]) or refs.get(r["id"].split("-")[0] + "-*"))]
    if "--check" in sys.argv:
        ok = os.path.exists(OUT) and open(OUT).read() == text
        print(f"{len(reqs)} requirements, {sum(r['critical'] for r in reqs)} critical; registry {'up to date' if ok else 'OUT OF DATE'}; without task: {untasked}")
        sys.exit(0 if ok and not untasked else 1)
    open(OUT, "w").write(text)
    print(f"wrote {len(reqs)} requirements ({sum(r['critical'] for r in reqs)} critical); without task: {untasked}")


if __name__ == "__main__":
    main()
