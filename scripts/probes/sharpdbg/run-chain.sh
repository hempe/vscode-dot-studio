#!/bin/bash
# usage: run-chain.sh <label> <CHAPTERS> [netcoredbg|sharpdbg|clrdbg] [extra env...]  -- one chain run on :85 with that adapter through pipeTransport
R=/home/hempe/.cache/shinobi-agents/sharpdbg
label=$1; chapters=$2; adapter=${3:-netcoredbg}; shift 3
case $adapter in
  sharpdbg) export PW_DEBUG_ADAPTER='["/usr/bin/dotnet","'$R'/bin/sharpdbg/SharpDbg.Cli.dll","--interpreter=vscode"]' ;;
  sharpdbg-log) export PW_DEBUG_ADAPTER='["/usr/bin/dotnet","'$R'/bin/sharpdbg/SharpDbg.Cli.dll","--interpreter=vscode","--engineLogging='$R'/logs/sharpdbg-engine-'$label'.log"]' ;;
  sharpdbg-fix) FIXDIR=sharpdbg-fix; case $label in exc-*|console-*) FIXDIR=sharpdbg-fix3 ;; esac  # fix3: + the exception filter conditions
    export PW_DEBUG_ADAPTER='["/usr/bin/dotnet","'$R'/bin/'$FIXDIR'/SharpDbg.Cli.dll","--interpreter=vscode","--engineLogging='$R'/logs/sharpdbg-engine-'$label'.log"]' ;;
  clrdbg) export PW_DEBUG_ADAPTER='["/usr/bin/dotnet","'$R'/bin/clrdbg-patched/clrdbg.dll"]' ;;
  *) unset PW_DEBUG_ADAPTER ;;
esac
export TMPDIR=$R/tmp CHAIN_CHECKPOINTS=$R/checkpoints CHAIN_OUT=$R/logs/chain-$label CHAPTERS=$chapters PW_DISPLAY=85
cd $R/wt/src/test/e2e || exit 2
env "$@" HEAVY_TIMEOUT=${HEAVY_TIMEOUT:-60m} PW_BUDGET=${PW_BUDGET:-55} /home/hempe/.heavy.sh ./run.sh chain/run.mjs > $R/logs/chain-$label.txt 2>&1
rc=$?
echo "rc=$rc" >> $R/logs/chain-$label.txt
grep -E '^(PASS|FAIL|NOT RUN|XFAIL)' $R/logs/chain-$label.txt | awk '{print $1}' | sort | uniq -c
exit $rc
