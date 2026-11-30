#!/usr/bin/env bash
# Runs TLC on every model. MC.cfg must pass; MC_bug.cfg (the same model with
# its safeguard removed) must produce a counterexample.
set -u
cd "$(dirname "$0")"
JAR=.tools/tla2tools.jar
SHA=df7cef5d37bcca879817424c001696e07fd094d68a72690449af3045fd972469
URL=https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar
mkdir -p .tools
[ -f "$JAR" ] || curl -sSL -o "$JAR" "$URL"
echo "$SHA  $JAR" | shasum -a 256 -c - >/dev/null || { echo "tla2tools.jar checksum mismatch"; exit 2; }
fail=0
for m in approval:Approval execution:Execution budget:Budget isolation:Isolation classification:Classification; do
  dir=${m%%:*}; mod=${m##*:}
  for cfg in MC MC_bug; do
    out=$(cd "$dir" && java -XX:+UseParallelGC -cp "../$JAR" tlc2.TLC -deadlock -noGenerateSpecTE -workers auto \
          -metadir "../.tools/states/$dir-$cfg" -config "$cfg.cfg" "$mod.tla" 2>&1)
    states=$(echo "$out" | grep -Eo '[0-9]+ distinct states found' | tail -1)
    if echo "$out" | grep -q "Model checking completed. No error has been found."; then res=pass
    elif echo "$out" | grep -Eq "Invariant .* is violated|Temporal properties were violated|Action property .* is violated"; then
      res="violated: $(echo "$out" | grep -Eo 'Invariant [A-Za-z]+ is violated|Action property [A-Za-z]+ is violated|Temporal properties were violated' | head -1)"
    else res="ERROR"; echo "$out" | tail -25; fi
    want=pass; [ "$cfg" = MC_bug ] && want=violated
    ok=FAIL; case "$res" in "$want"*) ok=ok;; esac
    [ "$ok" = ok ] || fail=1
    printf '%-5s %-15s %-7s %s (%s)\n' "$ok" "$dir" "$cfg" "$res" "${states:-no state count}"
  done
done
exit $fail
