#!/usr/bin/env bash
# Runs TLC on every model. MC.cfg must pass; MC_bug.cfg and every further
# MC_bug_<name>.cfg (the same model with one safeguard removed) must produce a
# counterexample.
#
# Writes machine-readable results to verification/reports/tlc.json.
# Requires Java 11+. Exits non-zero if any run does not match its expectation.
set -u
cd "$(dirname "$0")"
JAR=.tools/tla2tools.jar
SHA=df7cef5d37bcca879817424c001696e07fd094d68a72690449af3045fd972469
URL=https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar
REPORT="${TLC_REPORT:-$PWD/../verification/reports/tlc.json}"
mkdir -p .tools ../verification/reports
[ -f "$JAR" ] || curl -sSL -o "$JAR" "$URL"
echo "$SHA  $JAR" | shasum -a 256 -c - >/dev/null || { echo "tla2tools.jar checksum mismatch"; exit 2; }

MODELS="${TLC_MODELS:-approval:Approval execution:Execution budget:Budget isolation:Isolation classification:Classification cache:Cache}"
fail=0
first=1
printf '[' > "$REPORT"
for m in $MODELS; do
  dir=${m%%:*}; mod=${m##*:}
  extra=$(cd "$dir" && ls MC_bug_*.cfg 2>/dev/null | sed 's/\.cfg$//' | sort)
  for cfg in MC MC_bug $extra; do
    [ -f "$dir/$cfg.cfg" ] || continue
    out=$(cd "$dir" && java -XX:+UseParallelGC -cp "../$JAR" tlc2.TLC -deadlock -noGenerateSpecTE -workers auto \
          -metadir "../.tools/states/$dir-$cfg" -config "$cfg.cfg" "$mod.tla" 2>&1)
    states=$(echo "$out" | grep -Eo '[0-9]+ distinct states found' | tail -1 | grep -Eo '^[0-9]+')
    detail=""
    if echo "$out" | grep -q "Model checking completed. No error has been found."; then
      # A completed check always reports how many states it explored; a log without that did not come from a real run.
      if [ -n "$states" ]; then res=pass; else res=error; detail="TLC reported success without a state count"; fi
    elif echo "$out" | grep -Eq "Invariant .* is violated|Temporal properties were violated|Action property .* is violated"; then
      res=violated
      detail=$(echo "$out" | grep -Eo 'Invariant [A-Za-z]+ is violated|Action property [A-Za-z]+ is violated|Temporal properties were violated' | head -1)
    else res=error; detail="TLC did not complete"; echo "$out" | tail -25; fi
    want=pass; case "$cfg" in MC_bug*) want=violated;; esac
    ok=ok; [ "$res" = "$want" ] || { ok=FAIL; fail=1; }
    checks=$(grep -E '^(INVARIANTS|PROPERTIES)' "$dir/$cfg.cfg" | sed -E 's/^(INVARIANTS|PROPERTIES) *//' | tr '\n' ' ' | sed -E 's/ +$//; s/ +/","/g')
    [ $first = 1 ] || printf ',' >> "$REPORT"; first=0
    printf '\n  {"model":"%s","config":"%s.cfg","expected":"%s","result":"%s","checks":["%s"],"states":%s,"detail":"%s"}' \
      "$dir" "$cfg" "$want" "$res" "$checks" "${states:-null}" "$detail" >> "$REPORT"
    printf '%-5s %-15s %-7s %s %s (%s distinct states)\n' "$ok" "$dir" "$cfg" "$res" "$detail" "${states:-?}"
  done
done
printf '\n]\n' >> "$REPORT"
exit $fail
