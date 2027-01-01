#!/bin/bash
# after queue1: the probe tour again (fixed), the debug tests (chapter 6 up to 6c's clean-up), the Exception Settings tour
R=/home/hempe/.cache/shinobi-agents/sharpdbg
while ! grep -q QUEUE1-DONE $R/logs/queue1.txt; do sleep 30; done
for a in netcoredbg sharpdbg clrdbg; do PW_BUDGET=25 HEAVY_TIMEOUT=30m $R/run-chain.sh probe2-$a S-sharpdbg-probe $a; done
for a in sharpdbg clrdbg netcoredbg; do PW_BUDGET=50 HEAVY_TIMEOUT=55m $R/run-chain.sh 6-$a 6 $a UNTIL=6.29; done
for a in sharpdbg clrdbg; do PW_BUDGET=30 HEAVY_TIMEOUT=35m $R/run-chain.sh exc-$a S-exceptions-netcoredbg $a; done
for a in sharpdbg clrdbg; do PW_BUDGET=30 HEAVY_TIMEOUT=35m $R/run-chain.sh console-$a S-debug-console-open-vsx $a; done
echo QUEUE2-DONE
