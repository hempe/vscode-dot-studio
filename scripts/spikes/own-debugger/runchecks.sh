#!/usr/bin/env bash
# PROBE (probe/own-debugger): runs Playwright checks with an adapter of ours, on display :89, logs into $T/results.
# usage: runchecks.sh <adapter netcoredbg|clrdbg|sharpdbg|off> <csharp none|open-vsx> check1.mjs check2.mjs ...
T=${OWN_DBG_ROOT:-~/.cache/shinobi-agents/own-debugger/tmp}
A=$1; C=$2; shift 2
case $A in
  netcoredbg) OWN="[\"$T/bin/ncd/netcoredbg/netcoredbg\",\"--interpreter=vscode\"]" ;;
  clrdbg) OWN="[\"$T/bin/clr/clrdbg\"]" ;;
  sharpdbg) OWN="[\"$T/dotnet11/dotnet\",\"$T/bin/sharp/tools/net11.0/any/SharpDbg.Cli.dll\",\"--interpreter=vscode\"]" ;;
  off) OWN="" ;;
esac
mkdir -p $T/results
cd "$(dirname "$0")/../playwright"
for c in "$@"; do
  out=$T/results/$A-$C-${c%.mjs}.log
  echo "### $A $C $c" > $out
  if [ -n "$OWN" ]; then export PW_OWN_DEBUGGER="$OWN"; else unset PW_OWN_DEBUGGER; fi
  TMPDIR=$T PW_DISPLAY=89 PW_CSHARP=$C PW_SHOTS=$T/results/shots-$A-$C PW_LOG=shinobi.dotnet-studio=trace HEAVY_TIMEOUT=15m ~/.heavy.sh ./run.sh $c >> $out 2>&1
  echo "exit=$?" >> $out
  W=$(ls -td $T/shinobi-pw-*/ | grep -v template | head -1)
  grep -rh "OwnDebuggerProbe\|RunWithoutDebugger" $W/profile/logs 2>/dev/null | head -20 >> $out
  rm -rf "$W"
  grep -c "^PASS" $out | sed "s/^/$A $C $c PASS=/"; grep "^FAIL" $out | head -5
done
