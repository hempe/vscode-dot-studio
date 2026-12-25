The console app of the chain's Exception Settings side tours (`src/test/e2e/chain/side/exceptions-*.mjs`, from check-exception-settings.mjs):
it loops; each round it throws an InvalidOperationException caught in user code, and a Demo.OrderException and a NotSupportedException
from user lambdas that Lib (optimized, no symbols: not user code) swallows, so both are user-unhandled. Each round writes `round.txt`.
