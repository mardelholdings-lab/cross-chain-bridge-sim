// Cross-Chain Bridge Sim — executable test suite
// Compiles all contracts with solc 0.8.20, deploys both bridge sides to ONE
// local Ganache chain (the standard local simulation: the two contracts play
// the two chains, with configured chain ids 1 and 137), and exercises the
// full round trip: lock -> validator-attested mint -> burn -> attested
// unlock, plus every replay/forgery path reverting.
// Signing model: validators sign the 32-byte payload hash with the Ethereum
// signed-message prefix (ethers signMessage); contracts ecrecover it.
// Run: npm install && npm test
const fs = require("fs");
const path = require("path");
const solc = require("solc");
const ganache = require("ganache");
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log("  PASS", name); }
  else { failed++; console.log("  FAIL", name); }
}
async function expectRevert(name, promise) {
  try { await promise; check(name + " (reverts)", false); }
  catch { check(name + " (reverts)", true); }
}

function compile() {
  const files = ["MockERC20.sol", "WrappedToken.sol", "ValidatorCheck.sol", "SourceBridge.sol", "DestBridge.sol"];
  const sources = {};
  for (const f of files) sources[f] = { content: fs.readFileSync(path.join(ROOT, "contracts", f), "utf8") };
  const input = { language: "Solidity", sources,
    settings: { outputSelection: { "*": { "*": ["abi", "evm.bytecode"] } } } };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors || []).filter(e => e.severity === "error");
  if (errors.length) throw new Error(errors.map(e => e.formattedMessage).join("\n"));
  const artifacts = {};
  for (const f in out.contracts) for (const c in out.contracts[f])
    if (out.contracts[f][c].evm.bytecode.object) artifacts[c] = out.contracts[f][c];
  return artifacts;
}

async function main() {
  const art = compile();
  console.log("Compiled:", Object.keys(art).join(", "));
  // Local test wallets with known keys: validators must SIGN payload hashes,
  // and Ganache's HTTP provider does not expose personal_sign — so keys are
  // held locally (ethers.Wallet) and funded inside Ganache's wallet config.
  const keys = [0,1,2,3,4,5,6,7].map(i => ethers.id("cross-chain-bridge-sim-test-" + i));
  const server = ganache.server({ logging: { quiet: true },
    wallet: { accounts: keys.map(k => ({ secretKey: k, balance: "0x3635c9adc5dea00000" })) } });
  await server.listen(0);
  const port = server.address().port;
  const provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${port}`, undefined, { cacheTimeout: -1 });
  const signers = keys.map(k => new ethers.Wallet(k, provider));
  const [deployer, v1, v2, v3, alice, bob, carol, mallory] = signers;
  const addr = async s => s.getAddress();
  const T = n => ethers.parseEther(String(n));
  const SRC = 1n, DST = 137n;

  async function deploy(name, signer, args = []) {
    const f = new ethers.ContractFactory(art[name].abi, art[name].evm.bytecode.object, signer);
    const c = await f.deploy(...args); await c.waitForDeployment(); return c;
  }
  const sign = async (signer, payloadHash) => signer.signMessage(ethers.getBytes(payloadHash));

  const validatorAddrs = [await addr(v1), await addr(v2), await addr(v3)];
  const token = await deploy("MockERC20", deployer, ["Source Token", "SRC"]);
  const wrapped = await deploy("WrappedToken", deployer, ["Wrapped SRC", "wSRC"]);
  const source = await deploy("SourceBridge", deployer, [await token.getAddress(), SRC, validatorAddrs, 2]);
  const dest = await deploy("DestBridge", deployer, [await wrapped.getAddress(), DST, validatorAddrs, 2]);
  await (await wrapped.setOwner(await dest.getAddress())).wait();

  await (await token.mint(await addr(alice), T(1000))).wait();
  await (await token.connect(alice).approve(await source.getAddress(), T(1000))).wait();

  console.log("\nDeposit (source side)");
  await (await source.connect(alice).deposit(T(400), DST, await addr(bob))).wait();
  check("deposit locks exactly 400 in the bridge", (await token.balanceOf(await source.getAddress())) === T(400));
  check("alice debited exactly 400", (await token.balanceOf(await addr(alice))) === T(600));
  const dep0 = await source.deposits(0);
  check("deposit recorded (nonce 0, amount, recipient, dest chain)",
    dep0.amount === T(400) && dep0.recipient === await addr(bob) && dep0.destChainId === DST && dep0.exists);
  await expectRevert("deposit to same chain", source.connect(alice).deposit(T(1), SRC, await addr(bob)));
  await expectRevert("zero-amount deposit", source.connect(alice).deposit(0, DST, await addr(bob)));

  console.log("\nMint (destination side, validator attestation)");
  const mintHash0 = await source.mintPayloadHash(0, await addr(bob), T(400), DST);
  check("both sides agree on the mint payload hash",
    mintHash0 === await dest.mintPayloadHash(0, await addr(bob), T(400)));
  const sigs2 = [await sign(v1, mintHash0), await sign(v2, mintHash0)];
  await (await dest.connect(mallory).mintFromDeposit(0, await addr(bob), T(400), sigs2)).wait();
  check("2-of-3 validator sigs mint exactly 400 wrapped to bob",
    (await wrapped.balanceOf(await addr(bob))) === T(400));
  await expectRevert("replay: same deposit nonce mints twice",
    dest.mintFromDeposit(0, await addr(bob), T(400), sigs2));

  // Fresh deposit (nonce 1) for the negative attestation tests.
  await (await source.connect(alice).deposit(T(100), DST, await addr(bob))).wait();
  const mintHash1 = await source.mintPayloadHash(1, await addr(bob), T(100), DST);
  await expectRevert("only 1 validator sig",
    dest.mintFromDeposit(1, await addr(bob), T(100), [await sign(v1, mintHash1)]));
  await expectRevert("same validator signing twice",
    dest.mintFromDeposit(1, await addr(bob), T(100), [await sign(v1, mintHash1), await sign(v1, mintHash1)]));
  await expectRevert("non-validator signatures",
    dest.mintFromDeposit(1, await addr(bob), T(100), [await sign(mallory, mintHash1), await sign(carol, mintHash1)]));
  await expectRevert("one valid + one non-validator sig",
    dest.mintFromDeposit(1, await addr(bob), T(100), [await sign(v1, mintHash1), await sign(mallory, mintHash1)]));
  await expectRevert("signed amount tampered (100 -> 101)",
    dest.mintFromDeposit(1, await addr(bob), T(101),
      [await sign(v1, mintHash1), await sign(v2, mintHash1)]));
  await expectRevert("signed recipient tampered (bob -> carol)",
    dest.mintFromDeposit(1, await addr(carol), T(100),
      [await sign(v1, mintHash1), await sign(v2, mintHash1)]));
  // The genuine attestation still works after all the failed attempts.
  await (await dest.mintFromDeposit(1, await addr(bob), T(100),
    [await sign(v2, mintHash1), await sign(v3, mintHash1)])).wait();
  check("valid 2-of-3 (v2+v3) mints nonce 1", (await wrapped.balanceOf(await addr(bob))) === T(500));

  console.log("\nReturn trip (burn on dest -> unlock on source)");
  await (await dest.connect(bob).burn(T(150), await addr(alice))).wait();
  check("burn removes exactly 150 wrapped from bob",
    (await wrapped.balanceOf(await addr(bob))) === T(350));
  const unlockHash = await source.unlockPayloadHash(0, await addr(alice), T(150));
  const unlockSigs = [await sign(v1, unlockHash), await sign(v3, unlockHash)];
  const aliceBefore = await token.balanceOf(await addr(alice));
  await expectRevert("unlock with 1 sig",
    source.unlock(0, await addr(alice), T(150), [unlockSigs[0]]));
  await expectRevert("unlock with tampered amount",
    source.unlock(0, await addr(alice), T(151), unlockSigs));
  await (await source.connect(mallory).unlock(0, await addr(alice), T(150), unlockSigs)).wait();
  check("attested unlock releases exactly 150 originals to alice",
    (await token.balanceOf(await addr(alice))) - aliceBefore === T(150));
  check("bridge balance drops by the unlocked amount",
    (await token.balanceOf(await source.getAddress())) === T(350));
  await expectRevert("replay: same burn nonce unlocks twice",
    source.unlock(0, await addr(alice), T(150), unlockSigs));
  await expectRevert("burn more wrapped than held",
    dest.connect(bob).burn(T(351), await addr(alice)));

  await server.close();
  console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
