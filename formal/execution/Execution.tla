----------------------------- MODULE Execution ------------------------------
(***************************************************************************)
(* Review execution for one pull request: duplicate and reordered webhook  *)
(* deliveries, supersession, retries, cancellation, restart and            *)
(* publication.                                                            *)
(* Requirements: LIFE-001, LIFE-002, LIFE-004..LIFE-008.                   *)
(* Approval is abstracted away (see Approval.tla): a review is queued as   *)
(* soon as its event is accepted.                                          *)
(* Bug = TRUE removes supersession and the publication-time stale check.   *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxSha,     \* head SHAs are 1..MaxSha
          NStages,    \* durable stages per review
          MaxRetry,   \* transient retries allowed per stage
          Bug

VARIABLES head,     \* GitHub's current head SHA
          inbox,    \* deliveries that exist; never consumed, so each can be
                    \* delivered any number of times and in any order
          seen,     \* delivery IDs already processed
          known,    \* newest head SHA the orchestrator has accepted
          review,   \* SHA -> review state
          stage,    \* SHA -> number of completed stages
          attempts, \* SHA -> failed attempts of the current stage
          runs,     \* SHA -> number of executions started
          doneCnt,  \* SHA -> stage -> times that stage completed
          pubLog    \* history: <<published sha, known at publication>>

vars == <<head, inbox, seen, known, review, stage, attempts, runs, doneCnt, pubLog>>

Shas == 1..MaxSha
Stages == 1..NStages
Deliveries == Shas \X {1, 2}   \* two distinct events can name the same SHA
Terminal == {"succeeded", "failed", "cancelled", "superseded"}
States == {"none", "queued", "running"} \cup Terminal

Init == /\ head = 1
        /\ inbox = {<<1, 1>>, <<1, 2>>}
        /\ seen = {}
        /\ known = 0
        /\ review = [s \in Shas |-> "none"]
        /\ stage = [s \in Shas |-> 0]
        /\ attempts = [s \in Shas |-> 0]
        /\ runs = [s \in Shas |-> 0]
        /\ doneCnt = [s \in Shas |-> [k \in Stages |-> 0]]
        /\ pubLog = {}

Push == /\ head < MaxSha
        /\ head' = head + 1
        /\ inbox' = inbox \cup {<<head + 1, 1>>, <<head + 1, 2>>}
        /\ UNCHANGED <<seen, known, review, stage, attempts, runs, doneCnt, pubLog>>

\* LIFE-004: dedupe by delivery ID and by review target; ignore older SHAs.
Deliver(d) ==
    /\ d \in inbox
    /\ d \notin seen
    /\ seen' = seen \cup {d}
    /\ IF d[1] < known \/ review[d[1]] # "none"
         THEN UNCHANGED <<known, review>>
         ELSE /\ known' = d[1]
              /\ review' = [s \in Shas |->
                    IF s = d[1] THEN "queued"
                    ELSE IF ~Bug /\ s < d[1] /\ review[s] \in {"queued", "running"}
                         THEN "superseded"
                    ELSE review[s]]
    /\ UNCHANGED <<head, inbox, stage, attempts, runs, doneCnt, pubLog>>

Start(s) == /\ review[s] = "queued"
            /\ review' = [review EXCEPT ![s] = "running"]
            /\ runs' = [runs EXCEPT ![s] = @ + 1]
            /\ UNCHANGED <<head, inbox, seen, known, stage, attempts, doneCnt, pubLog>>

StageOk(s) == /\ review[s] = "running"
              /\ stage[s] < NStages
              /\ stage' = [stage EXCEPT ![s] = @ + 1]
              /\ attempts' = [attempts EXCEPT ![s] = 0]
              /\ doneCnt' = [doneCnt EXCEPT ![s][stage[s] + 1] = @ + 1]
              /\ UNCHANGED <<head, inbox, seen, known, review, runs, pubLog>>

\* LIFE-005: bounded retry of transient failures.
StageRetry(s) == /\ review[s] = "running"
                 /\ stage[s] < NStages
                 /\ attempts[s] < MaxRetry
                 /\ attempts' = [attempts EXCEPT ![s] = @ + 1]
                 /\ UNCHANGED <<head, inbox, seen, known, review, stage, runs, doneCnt, pubLog>>

StageFail(s) == /\ review[s] = "running"
                /\ stage[s] < NStages
                /\ review' = [review EXCEPT ![s] = "failed"]
                /\ UNCHANGED <<head, inbox, seen, known, stage, attempts, runs, doneCnt, pubLog>>

\* LIFE-008: an orchestrator restart loses only in-flight attempt state.
Restart(s) == /\ review[s] = "running"
              /\ attempts[s] > 0
              /\ attempts' = [attempts EXCEPT ![s] = 0]
              /\ UNCHANGED <<head, inbox, seen, known, review, stage, runs, doneCnt, pubLog>>

Cancel(s) == /\ review[s] \in {"queued", "running"}
             /\ review' = [review EXCEPT ![s] = "cancelled"]
             /\ UNCHANGED <<head, inbox, seen, known, stage, attempts, runs, doneCnt, pubLog>>

\* LIFE-007: publish only for the newest accepted head, atomically.
Publish(s) == /\ review[s] = "running"
              /\ stage[s] = NStages
              /\ (Bug \/ s = known)
              /\ review' = [review EXCEPT ![s] = "succeeded"]
              /\ pubLog' = pubLog \cup {<<s, known>>}
              /\ UNCHANGED <<head, inbox, seen, known, stage, attempts, runs, doneCnt>>

Next == \/ Push
        \/ \E d \in Deliveries : Deliver(d)
        \/ \E s \in Shas : \/ Start(s) \/ StageOk(s) \/ StageRetry(s)
                           \/ StageFail(s) \/ Restart(s) \/ Cancel(s) \/ Publish(s)

Fairness == \A s \in Shas : WF_vars(StageOk(s)) /\ WF_vars(Publish(s))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
TypeOK == /\ head \in Shas
          /\ inbox \subseteq Deliveries
          /\ seen \subseteq inbox
          /\ known \in 0..MaxSha
          /\ review \in [Shas -> States]
          /\ stage \in [Shas -> 0..NStages]
          /\ attempts \in [Shas -> 0..MaxRetry]

\* LIFE-004: one execution per review target, whatever is redelivered.
AtMostOneExecPerTarget == \A s \in Shas : runs[s] <= 1

\* LIFE-008: a completed stage is never executed again.
CompletedStageNotReRun == \A s \in Shas, k \in Stages : doneCnt[s][k] <= 1

\* LIFE-007: nothing is published for a SHA that was not the newest accepted.
NoPublishWhenStale == \A p \in pubLog : p[1] = p[2]

\* LIFE-001/004: at most one live review at a time.
AtMostOneLive ==
    Cardinality({s \in Shas : review[s] \in {"queued", "running"}}) <= 1

\* LIFE-002: terminal states are final.
TerminalIsFinal ==
    [][\A s \in Shas : review[s] \in Terminal => review'[s] = review[s]]_vars

\* LIFE-006: no stage progresses after cancellation or supersession.
NoStageAfterCancel ==
    [][\A s \in Shas : review[s] \in {"cancelled", "superseded"}
                          => stage'[s] = stage[s]]_vars

\* Liveness: a running review reaches a terminal state.
RunningEventuallyTerminal ==
    \A s \in Shas : (review[s] = "running") ~> (review[s] \in Terminal)
=============================================================================
