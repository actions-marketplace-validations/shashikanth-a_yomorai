------------------------------ MODULE Approval ------------------------------
(***************************************************************************)
(* Approval and commit consistency for one pull request.                   *)
(* Requirements: AUTHZ-001, AUTHZ-002, AUTHZ-003, AUTHZ-004, AUTHZ-007.     *)
(* Bug = TRUE disables approval invalidation on push and the pre-execution *)
(* re-check; MC_bug.cfg must produce a counterexample.                     *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxSha,       \* head SHAs are 1..MaxSha, each push moves to the next
          Users,        \* everyone who can attempt an approval
          Maintainers,  \* users whose live permission meets the minimum
          Author,       \* the PR author
          SelfApprove,  \* policy: may the author approve their own PR
          Bug

ASSUME /\ Maintainers \subseteq Users
       /\ Author \in Users
       /\ MaxSha \in Nat \ {0}

VARIABLES head,       \* current head SHA of the PR
          state,      \* state of the review for the current head
          approvals,  \* set of <<sha, approver>>
          executed,   \* SHAs for which protected execution started
          everOk      \* history: SHAs validly approved while they were head

vars == <<head, state, approvals, executed, everOk>>

Shas == 1..MaxSha

CanApprove(u) == /\ u \in Maintainers
                 /\ (u # Author \/ SelfApprove)

Init == /\ head = 1
        /\ state = "pending_approval"
        /\ approvals = {}
        /\ executed = {}
        /\ everOk = {}

\* A new commit: new review, all earlier approvals invalid (AUTHZ-003).
Push == /\ head < MaxSha
        /\ head' = head + 1
        /\ state' = "pending_approval"
        /\ approvals' = IF Bug THEN approvals ELSE {}
        /\ UNCHANGED <<executed, everOk>>

\* An approval names a SHA; only the current head is accepted (AUTHZ-002/004).
Approve(u, s) == /\ state = "pending_approval"
                 /\ CanApprove(u)
                 /\ s = head
                 /\ approvals' = approvals \cup {<<s, u>>}
                 /\ everOk' = everOk \cup {s}
                 /\ state' = "queued"
                 /\ UNCHANGED <<head, executed>>

Revoke == /\ state = "queued"
          /\ approvals' = {}
          /\ state' = "pending_approval"
          /\ UNCHANGED <<head, executed, everOk>>

\* Authorization is re-validated immediately before execution (AUTHZ-007).
Start == /\ \/ state = "queued"
            \/ (Bug /\ state = "pending_approval" /\ approvals # {})
         /\ (Bug \/ \E a \in approvals : a[1] = head)
         /\ state' = "running"
         /\ executed' = executed \cup {head}
         /\ UNCHANGED <<head, approvals, everOk>>

Finish == /\ state = "running"
          /\ state' = "done"
          /\ UNCHANGED <<head, approvals, executed, everOk>>

Next == \/ Push
        \/ \E u \in Users, s \in Shas : Approve(u, s)
        \/ Revoke
        \/ Start
        \/ Finish

Spec == Init /\ [][Next]_vars /\ WF_vars(Start)

-----------------------------------------------------------------------------
TypeOK == /\ head \in Shas
          /\ state \in {"pending_approval", "queued", "running", "done"}
          /\ approvals \subseteq (Shas \X Users)
          /\ executed \subseteq Shas
          /\ everOk \subseteq Shas

\* AUTHZ-001/002: execution only ever starts on a SHA that was approved.
ExecImpliesApprovedSha == executed \subseteq everOk

\* AUTHZ-003: no approval for a SHA other than the current head survives.
ApprovalsOnlyForHead == \A a \in approvals : a[1] = head

\* AUTHZ-004: every live approval comes from a permitted approver.
ApproverHadPermission == \A a \in approvals : CanApprove(a[2])

\* AUTHZ-007: while running, a valid approval for the head exists.
NoExecOnStaleApproval ==
    state = "running" => \E a \in approvals : a[1] = head

\* Liveness: an approved review starts, or is sent back by a push or revoke.
ApprovedEventuallyStarts ==
    (state = "queued") ~> (state \in {"running", "pending_approval"})
=============================================================================
