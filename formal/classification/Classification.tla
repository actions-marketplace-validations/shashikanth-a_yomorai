--------------------------- MODULE Classification ---------------------------
(***************************************************************************)
(* Evidence-constrained classification of one finding.                     *)
(* Requirements: CLASS-003, CLASS-004, CLASS-009, CLASS-011, PERF-004.     *)
(* The model's proposal is untrusted: it may be any label. The gate        *)
(* decides from recorded evidence facts. All combinations of evidence      *)
(* facts are explored through the initial states.                          *)
(* Bug = TRUE lets the gate accept the proposal, and the performance       *)
(* comparison ignore comparability.                                        *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT Bug

VARIABLES complete,    \* comparable evidence exists for both environments
          detFail,     \* a deterministic failure was observed
          intentRef,   \* an intent item covers this difference
          envCause,    \* a deterministic environmental cause is recorded
          comparable,  \* performance metric measured comparably in both
          proposal,    \* the model's proposed label
          label,       \* the published classification
          perf         \* the performance verdict

vars == <<complete, detFail, intentRef, envCause, comparable, proposal, label, perf>>

Labels == {"intended_change", "confirmed_regression", "unintended_change",
           "environmental_difference", "inconclusive"}
PerfVerdicts == {"regression", "improvement", "within_noise", "incomparable"}

Init == /\ complete \in BOOLEAN
        /\ detFail \in BOOLEAN
        /\ intentRef \in BOOLEAN
        /\ envCause \in BOOLEAN
        /\ comparable \in BOOLEAN
        /\ proposal = "none"
        /\ label = "none"
        /\ perf = "none"

Propose(l) == /\ proposal = "none"
              /\ proposal' = l
              /\ UNCHANGED <<complete, detFail, intentRef, envCause, comparable, label, perf>>

Decide ==
    IF ~complete THEN "inconclusive"
    ELSE IF envCause THEN "environmental_difference"
    ELSE IF proposal = "intended_change" /\ intentRef THEN "intended_change"
    ELSE IF detFail THEN "confirmed_regression"
    ELSE IF proposal = "inconclusive" THEN "inconclusive"
    ELSE "unintended_change"

Gate == /\ proposal # "none"
        /\ label = "none"
        /\ label' = IF Bug THEN proposal ELSE Decide
        /\ UNCHANGED <<complete, detFail, intentRef, envCause, comparable, proposal, perf>>

ComparePerf(v) == /\ perf = "none"
                  /\ IF Bug THEN TRUE
                     ELSE IF comparable THEN v # "incomparable"
                     ELSE v = "incomparable"
                  /\ perf' = v
                  /\ UNCHANGED <<complete, detFail, intentRef, envCause, comparable, proposal, label>>

Next == \/ \E l \in Labels : Propose(l)
        \/ Gate
        \/ \E v \in PerfVerdicts : ComparePerf(v)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
TypeOK == /\ proposal \in Labels \cup {"none"}
          /\ label \in Labels \cup {"none"}
          /\ perf \in PerfVerdicts \cup {"none"}

\* CLASS-003: a confirmed regression needs complete evidence and a
\* deterministic observation.
ConfirmedNeedsCompleteEvidence ==
    label = "confirmed_regression" => complete /\ detFail

\* CLASS-003: an intended change needs an intent reference.
IntendedNeedsIntentRef == label = "intended_change" => complete /\ intentRef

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
