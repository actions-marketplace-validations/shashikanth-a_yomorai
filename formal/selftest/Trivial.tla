------------------------------ MODULE Trivial -------------------------------
(* Self-test for the TLC runner: a counter that must stay below Limit.     *)
(* MC.cfg bounds the counter; MC_bug.cfg lets it run past the invariant.   *)
EXTENDS Naturals
CONSTANTS Limit, Bug
VARIABLE n
Init == n = 0
Next == /\ (Bug \/ n < Limit)
        /\ n < Limit + 2
        /\ n' = n + 1
Spec == Init /\ [][Next]_n
Bounded == n <= Limit
=============================================================================
