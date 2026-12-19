# Test Report — Cross-Chain Bridge Sim
Run: Dec 19, 2026 · solc 0.8.20 · Ganache · ethers v6 · `npm test`
**Result: 22 passed, 0 failed**

## Deposit (source side) — 5 checks
- Deposit locks exactly 400 in the bridge; alice debited exactly 400
- Deposit recorded (nonce 0, amount, recipient, dest chain)
- Deposit to same chain reverts; zero-amount deposit reverts

## Mint (destination side, validator attestation) — 10 checks
- Both sides agree on the mint payload hash
- 2-of-3 validator sigs mint exactly 400 wrapped to bob (relayed by a third party)
- Replay: same deposit nonce mints twice — reverts
- Only 1 validator sig — reverts
- Same validator signing twice — reverts (distinct-signer enforced)
- Non-validator signatures — reverts
- One valid + one non-validator sig — reverts
- Signed amount tampered (100 → 101) — reverts
- Signed recipient tampered (bob → carol) — reverts
- Valid 2-of-3 (v2+v3) mints nonce 1; bob's wrapped balance exactly 500

## Return trip (burn → unlock) — 7 checks
- Burn removes exactly 150 wrapped from bob
- Unlock with 1 sig — reverts; unlock with tampered amount — reverts
- Attested unlock releases exactly 150 originals to alice
- Bridge balance drops by the unlocked amount (500 → 350)
- Replay: same burn nonce unlocks twice — reverts
- Burn more wrapped than held — reverts

Functional + access-control tests on a local simulation. Not an audit.
