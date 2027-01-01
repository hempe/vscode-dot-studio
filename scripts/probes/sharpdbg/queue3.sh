#!/bin/bash
# proofs with the fixed SharpDbg (both fixes), then the Exception Settings and console tours with the alternative adapters
R=/home/hempe/.cache/shinobi-agents/sharpdbg
PW_BUDGET=50 HEAVY_TIMEOUT=55m $R/run-chain.sh 7-sharpdbg-fix 7 sharpdbg-fix
PW_BUDGET=50 HEAVY_TIMEOUT=55m $R/run-chain.sh 6-sharpdbg-fix 6 sharpdbg-fix UNTIL=6.29
for a in sharpdbg-fix clrdbg; do PW_BUDGET=30 HEAVY_TIMEOUT=35m $R/run-chain.sh exc-$a S-exceptions-netcoredbg $a; done
for a in sharpdbg-fix clrdbg; do PW_BUDGET=30 HEAVY_TIMEOUT=35m $R/run-chain.sh console-$a S-debug-console-open-vsx $a; done
echo QUEUE3-DONE
