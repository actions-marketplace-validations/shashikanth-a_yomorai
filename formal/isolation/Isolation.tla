------------------------------ MODULE Isolation -----------------------------
(***************************************************************************)
(* Browser-context and credential isolation between executions.            *)
(* Requirements: BROWSER-006, AUTH-004, AUTH-006.                          *)
(* An execution is <<repo, env, pr>>. The secret for <<repo, env>> may be  *)
(* loaded only into a context owned by an execution of that repo and env,  *)
(* and its cookies may be set only for that environment's origin (the      *)
(* origin is abstracted as the env).                                       *)
(* Bug = TRUE returns contexts to the pool without destroying them.        *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Repos, Envs, PRs, Ctxs, None, Bug

VARIABLES owner,    \* context -> owning execution, or None
          secrets,  \* context -> set of <<repo, env>> secrets present
          cookies,  \* context -> set of origins (envs) holding session cookies
          phase     \* execution -> "idle" | "running" | "ended"

vars == <<owner, secrets, cookies, phase>>

Execs == Repos \X Envs \X PRs

Init == /\ owner = [c \in Ctxs |-> None]
        /\ secrets = [c \in Ctxs |-> {}]
        /\ cookies = [c \in Ctxs |-> {}]
        /\ phase = [e \in Execs |-> "idle"]

\* BROWSER-006: every execution gets a fresh context.
Launch(e, c) == /\ phase[e] = "idle"
                /\ owner[c] = None
                /\ owner' = [owner EXCEPT ![c] = e]
                /\ phase' = [phase EXCEPT ![e] = "running"]
                /\ UNCHANGED <<secrets, cookies>>

\* AUTH-004/006: decrypt the profile inside the execution, bind to origin.
LoadProfile(c) == /\ owner[c] # None
                  /\ LET e == owner[c] IN
                       /\ secrets' = [secrets EXCEPT ![c] = @ \cup {<<e[1], e[2]>>}]
                       /\ cookies' = [cookies EXCEPT ![c] = @ \cup {e[2]}]
                  /\ UNCHANGED <<owner, phase>>

\* End covers success, failure and cancellation: the context is destroyed.
End(c) == /\ owner[c] # None
          /\ phase' = [phase EXCEPT ![owner[c]] = "ended"]
          /\ owner' = [owner EXCEPT ![c] = None]
          /\ secrets' = IF Bug THEN secrets ELSE [secrets EXCEPT ![c] = {}]
          /\ cookies' = IF Bug THEN cookies ELSE [cookies EXCEPT ![c] = {}]

Next == \/ \E e \in Execs, c \in Ctxs : Launch(e, c)
        \/ \E c \in Ctxs : LoadProfile(c) \/ End(c)

Spec == Init /\ [][Next]_vars /\ \A c \in Ctxs : WF_vars(End(c))

-----------------------------------------------------------------------------
TypeOK == /\ owner \in [Ctxs -> Execs \cup {None}]
          /\ secrets \in [Ctxs -> SUBSET (Repos \X Envs)]
          /\ cookies \in [Ctxs -> SUBSET Envs]
          /\ phase \in [Execs -> {"idle", "running", "ended"}]

\* BROWSER-006: an execution never spans two contexts.
ContextSingleOwner ==
    \A e \in Execs : Cardinality({c \in Ctxs : owner[c] = e}) <= 1

\* AUTH-004: a context only ever holds its own repo+env secret.
NoSecretAcrossRepoEnv ==
    \A c \in Ctxs : owner[c] # None =>
        secrets[c] \subseteq {<<owner[c][1], owner[c][2]>>}

\* AUTH-006: cookies exist only for the owning execution's origin.
NoCookieOutsideOrigin ==
    \A c \in Ctxs : owner[c] # None => cookies[c] \subseteq {owner[c][2]}

\* BROWSER-006: nothing survives the end of an execution.
ContextDestroyedOnEnd ==
    \A c \in Ctxs : owner[c] = None => secrets[c] = {} /\ cookies[c] = {}

\* Liveness: every running execution ends and releases its context.
RunningEventuallyEnds ==
    \A e \in Execs : (phase[e] = "running") ~> (phase[e] = "ended")
=============================================================================
