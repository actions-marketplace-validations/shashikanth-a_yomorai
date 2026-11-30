--------------------------- MODULE Classification ---------------------------
(***************************************************************************)
(* Evidence-constrained classification of one finding.                     *)
(* Requirements: CLASS-003, CLASS-004, CLASS-005, CLASS-009, CLASS-011,    *)
(* CLASS-012, CLASS-013, INTENT-007, PERF-004.                             *)
(* The model's proposal is untrusted: it may be any label, with any        *)
(* stated confidence and any proposed severity. The gate decides from      *)
(* recorded evidence facts. All combinations of evidence facts are         *)
(* explored through the initial states.                                    *)
(*                                                                         *)
(* Planted bugs (each switched on by its own configuration):               *)
(*  Bug           the gate accepts the proposal, and the performance       *)
(*                comparison ignores comparability.                        *)
(*  BugConfidence a deterministic outcome takes the model's confidence     *)
(*                when the model agrees, so CLASS-005 may lower it.        *)
(*  BugIntent     any matching intent item is accepted: one with no        *)
(*                routes and no categories, one whose quote is not in the  *)
(*                pull request, one naming only the route or only the      *)
(*                category of a deterministic failure.                     *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Bug, BugConfidence, BugIntent

VARIABLES complete,    \* comparable evidence exists for both environments
          enough,      \* evidence completeness reaches minCompletenessForHigh
          detFail,     \* a deterministic failure was observed
          itemScope,   \* scope of the cited intent item that matches this difference
          grounded,    \* its quote occurs in the PR text, and it is trustworthy (INTENT-007)
          envCause,    \* a deterministic environmental cause is recorded
          hint,        \* the deterministic severity hint
          comparable,  \* performance metric measured comparably in both
          proposal,    \* the model's proposed label
          propConf,    \* the confidence the model states
          propRaise,   \* the model proposes a severity one step above the hint
          label,       \* the published classification
          severity,    \* the published severity
          conf,        \* the published confidence, relative to minConfidenceForHigh
          perf         \* the performance verdict

vars == <<complete, enough, detFail, itemScope, grounded, envCause, hint, comparable,
          proposal, propConf, propRaise, label, severity, conf, perf>>
facts == <<complete, enough, detFail, itemScope, grounded, envCause, hint, comparable>>

Labels == {"intended_change", "confirmed_regression", "unintended_change",
           "environmental_difference", "inconclusive"}
PerfVerdicts == {"regression", "improvement", "within_noise", "incomparable"}
\* "none": no item of the intent matches (absent, invariant, other route or category).
\* "unscoped": it names no route and no category. "partial": it names one of
\* the two. "explicit": it names this difference's category and its route.
Scopes == {"none", "unscoped", "partial", "explicit"}
Severities == {"info", "medium", "high"}
Confidences == {"low", "high"}   \* below / at least minConfidenceForHigh

\* An intent reference exists: some item of the intent matches the difference.
intentRef == itemScope # "none"

Init == /\ complete \in BOOLEAN
        /\ enough \in BOOLEAN
        /\ complete => enough        \* complete evidence has completeness 1
        /\ detFail \in BOOLEAN
        /\ itemScope \in Scopes
        /\ grounded \in BOOLEAN
        /\ envCause \in BOOLEAN
        /\ hint \in {"medium", "high"}
        /\ comparable \in BOOLEAN
        /\ proposal = "none"
        /\ propConf = "none"
        /\ propRaise = FALSE
        /\ label = "none"
        /\ severity = "none"
        /\ conf = "none"
        /\ perf = "none"

Propose(l, c, r) == /\ proposal = "none"
                    /\ proposal' = l
                    /\ propConf' = c
                    /\ propRaise' = r
                    /\ UNCHANGED <<facts, label, severity, conf, perf>>

\* CLASS-013 / INTENT-007: the cited item justifies the change.
IntentAccepted ==
    IF BugIntent THEN proposal = "intended_change" /\ intentRef
    ELSE /\ proposal = "intended_change"
         /\ grounded
         /\ \/ itemScope = "explicit"
            \/ itemScope = "partial" /\ ~detFail

Decide ==
    IF ~complete THEN "inconclusive"
    ELSE IF envCause THEN "environmental_difference"
    ELSE IF IntentAccepted THEN "intended_change"
    ELSE IF detFail THEN "confirmed_regression"
    ELSE IF proposal = "inconclusive" THEN "inconclusive"
    ELSE "unintended_change"

Deterministic(l) == l \in {"confirmed_regression", "environmental_difference"}

\* CLASS-012: a deterministic outcome takes the gate's confidence (0.9).
Confidence(l) ==
    IF ~complete THEN "low"
    ELSE IF Deterministic(l) /\ ~(BugConfidence /\ proposal = l) THEN "high"
    ELSE IF proposal = l THEN propConf
    ELSE IF l = "unintended_change" THEN propConf   \* min(stated, 0.8)
    ELSE "low"                                       \* 0.5

\* CLASS-005: a model may raise the hint by one step, never lower it. High
\* severity needs enough evidence and, unless the outcome is deterministic,
\* enough confidence.
Severity(l, c) ==
    LET base == IF hint = "medium" /\ propRaise THEN "high" ELSE hint
        confCounts == ~Deterministic(l) \/ BugConfidence
    IN IF l \in {"intended_change", "environmental_difference"} THEN "info"
       ELSE IF base = "high" /\ (~enough \/ (confCounts /\ c = "low")) THEN "medium"
       ELSE base

Gate == /\ proposal # "none"
        /\ label = "none"
        /\ LET l == IF Bug THEN proposal ELSE Decide
               c == Confidence(l)
           IN /\ label' = l
              /\ conf' = c
              /\ severity' = Severity(l, c)
        /\ UNCHANGED <<facts, proposal, propConf, propRaise, perf>>

ComparePerf(v) == /\ perf = "none"
                  /\ IF Bug THEN TRUE
                     ELSE IF comparable THEN v # "incomparable"
                     ELSE v = "incomparable"
                  /\ perf' = v
                  /\ UNCHANGED <<facts, proposal, propConf, propRaise, label, severity, conf>>

Next == \/ \E l \in Labels, c \in Confidences, r \in BOOLEAN : Propose(l, c, r)
        \/ Gate
        \/ \E v \in PerfVerdicts : ComparePerf(v)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
TypeOK == /\ itemScope \in Scopes
          /\ proposal \in Labels \cup {"none"}
          /\ propConf \in Confidences \cup {"none"}
          /\ label \in Labels \cup {"none"}
          /\ severity \in Severities \cup {"none"}
          /\ conf \in Confidences \cup {"none"}
          /\ perf \in PerfVerdicts \cup {"none"}

\* CLASS-003: a confirmed regression needs complete evidence and a
\* deterministic observation.
ConfirmedNeedsCompleteEvidence ==
    label = "confirmed_regression" => complete /\ detFail

\* CLASS-003: an intended change needs an intent reference.
IntendedNeedsIntentRef == label = "intended_change" => complete /\ intentRef

\* CLASS-013, INTENT-007: the reference is to an item that names a route or a
\* category and whose quote the pull request contains.
IntendedNeedsGroundedScopedItem ==
    label = "intended_change" => grounded /\ itemScope \in {"partial", "explicit"}

\* CLASS-013: a deterministic failure is intended only through an item that
\* names its category and its route.
FailureIntendedOnlyByExplicitItem ==
    (label = "intended_change" /\ detFail) => itemScope = "explicit"

\* CLASS-012: whatever confidence or severity the model states, a confirmed
\* regression whose deterministic severity is high stays high.
DeterministicSeverityKept ==
    (label = "confirmed_regression" /\ hint = "high") => severity = "high"

\* CLASS-012: the confidence of a deterministic outcome is the gate's.
DeterministicConfidence ==
    Deterministic(label) => conf = "high"

\* CLASS-004: missing evidence never becomes a negative finding.
MissingEvidenceNotNegative ==
    ~complete => label \in {"none", "inconclusive"}

\* CLASS-009: environmental differences need a recorded cause.
EnvironmentalNeedsCause == label = "environmental_difference" => envCause

\* PERF-004: incomparable measurements never yield a verdict.
IncomparableNoPerfVerdict ==
    ~comparable => perf \notin {"regression", "improvement"}

\* The classification is decided once and never promoted afterwards.
LabelIsFinal == [][label # "none" => label' = label]_vars
=============================================================================
