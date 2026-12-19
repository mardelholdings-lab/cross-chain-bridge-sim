# Cross-Chain Bridge — Local Simulation

A lock-and-mint bridge between two simulated chains, gated by **M-of-N
validator attestation**. Part of the Mardel Holdings Solidity portfolio —
Build #6 of the Top-10 slate.

## How it works

```
SOURCE SIDE (chain 1)                     DESTINATION SIDE (chain 137)
┌────────────────────┐                    ┌──────────────────────┐
│ SourceBridge       │   validators sign  │ DestBridge           │
│  deposit(): LOCK ──┼──► payload hash ──►│  mintFromDeposit():  │
│  400 SRC           │   (2-of-3 ECDSA)   │  MINT 400 wSRC       │
│                    │                    │                      │
│  unlock(): RELEASE ◄── validators sign │  burn(): BURN wSRC ──┘
│  originals         │   the burn         │  (return trip)       │
└────────────────────┘                    └──────────────────────┘
```

1. **Lock** — a user deposits ERC-20 into `SourceBridge` with a destination
   chain id and recipient. The deposit is recorded under a nonce.
2. **Attest** — off-chain validators observe the deposit and sign a payload
   hash binding **nonce + recipient + amount + destination chain id**
   (`keccak256(abi.encode("BRIDGE_MINT", …))`, Ethereum signed-message format).
3. **Mint** — anyone relays the signatures to `DestBridge.mintFromDeposit`.
   The contract `ecrecover`s each signer, requires ≥ threshold **distinct
   validators** (2-of-3 in the tests), marks the nonce processed, and mints
   the wrapped token. Tampering with the amount or recipient invalidates the
   signatures; replaying the nonce reverts.
4. **Return trip** — burning wrapped tokens on `DestBridge` records a burn
   nonce; validators sign the unlock payload and `SourceBridge.unlock`
   releases the original tokens — exactly once per burn nonce.

## Contracts

| Contract | Role |
|---|---|
| `SourceBridge.sol` | Locks deposits; releases originals on attested burns |
| `DestBridge.sol` | Mints wrapped tokens on attested deposits; burns for the return trip |
| `WrappedToken.sol` | Wrapped ERC-20, mint/burn controlled by DestBridge only |
| `ValidatorCheck.sol` | Shared M-of-N ECDSA attestation check (distinct-signer enforced) |
| `MockERC20.sol` | Test-only source token |

## Demo front-end (`frontend/`)
A working bridge-tracker UI for the simulation: MetaMask connect, live
bridge state (simulated chain ids, validator threshold, locked balance,
wrapped balance, next deposit nonce), a deposit panel that locks tokens and
surfaces the deposit nonce + mint payload hash, an attestation panel that
reads a deposit by nonce, shows whether its mint has been processed, and
relays pasted validator signatures to `mintFromDeposit`, and a burn/return
panel that burns wrapped tokens, surfaces the burn nonce + unlock payload
hash, and relays unlock signatures to `SourceBridge.unlock`. Static HTML +
ethers v6 — open `frontend/index.html`, deploy both bridge sides and the two
tokens (locally or on a testnet), paste the addresses, and bridge.
**Validator signatures are collected off-chain** — validators sign the
payload hash shown in the UI; the page only relays signatures, it cannot
create them. Local/testnet simulation only; see the honest-scope warning
below before treating any of this as a real bridge.

## Tests

`npm install && npm test` — **22/22 pass** (solc 0.8.20, Ganache, ethers v6).
Coverage: exact lock amounts, payload-hash agreement between both sides,
2-of-3 mint, replay (mint and unlock), single-signature, duplicate-signer,
non-validator, and tampered amount/recipient reverts, the full burn→unlock
return trip with exact balances. See TEST-REPORT.md.

Signing model: because Ganache's HTTP provider doesn't expose
`personal_sign`, the suite holds deterministic test keys locally
(`ethers.Wallet`) and funds them in Ganache's wallet config — the same
signed-message scheme a real validator set would use.

## ⚠️ Honest scope — read this before admiring it

- **This is a local simulation on ONE EVM.** Both "chains" are contracts on
  the same Ganache instance with configured chain ids (1 / 137) standing in
  for `block.chainid`. A real bridge is two deployments on two networks plus
  validator infrastructure watching both.
- **Bridges are the most-hacked category in crypto** — Ronin (~$625M),
  Wormhole (~$326M) and Nomad (~$190M) were all bridge exploits, most of
  them key/validator or verification failures. This code is an educational
  model of the attestation pattern, **NOT a production bridge** and NOT
  audited. A production design needs hardened key management (HSMs,
  distributed validator operations), rate limits, pause controls, monitoring,
  and an independent audit before it touches real value.
- Templates only. No real funds, no mainnet deployment.

## Status
- [x] Written, self-contained (solc 0.8.20)
- [x] Tested Dec 19, 2026 — 22/22 pass
- [x] Published to GitHub Dec 19, 2026
- [x] Demo bridge-tracker front-end (MetaMask) added Dec 19, 2026
- [ ] Testnet deployment (two networks) — owner's wallet step
