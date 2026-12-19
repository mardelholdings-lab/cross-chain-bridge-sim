// Cross-Chain Bridge Sim demo front-end — ethers v6, MetaMask, local/testnet only.
// Validator signatures are collected OFF-CHAIN (validators sign the payload
// hash with the Ethereum signed-message format); this page only relays
// signatures pasted into the form to mintFromDeposit / unlock.
const SOURCE_ABI = [
  "function deposit(uint256 amount, uint256 destChainId, address recipient) returns (uint256 nonce)",
  "function deposits(uint256) view returns (address sender, address recipient, uint256 amount, uint256 destChainId, bool exists)",
  "function nextDepositNonce() view returns (uint256)",
  "function processedUnlocks(uint256) view returns (bool)",
  "function mintPayloadHash(uint256 nonce, address recipient, uint256 amount, uint256 destChainId) pure returns (bytes32)",
  "function unlockPayloadHash(uint256 burnNonce, address recipient, uint256 amount) view returns (bytes32)",
  "function unlock(uint256 burnNonce, address recipient, uint256 amount, bytes[] signatures)",
  "function chainId() view returns (uint256)",
  "function threshold() view returns (uint256)",
  "function validatorCount() view returns (uint256)",
  "event DepositLocked(uint256 indexed nonce, address indexed sender, address indexed recipient, uint256 amount, uint256 destChainId)",
  "event Unlocked(uint256 indexed burnNonce, address indexed recipient, uint256 amount)"
];
const DEST_ABI = [
  "function mintFromDeposit(uint256 nonce, address recipient, uint256 amount, bytes[] signatures)",
  "function processedMints(uint256) view returns (bool)",
  "function burn(uint256 amount, address sourceRecipient) returns (uint256 burnNonce)",
  "function burns(uint256) view returns (address burner, address sourceRecipient, uint256 amount, bool exists)",
  "function nextBurnNonce() view returns (uint256)",
  "function mintPayloadHash(uint256 nonce, address recipient, uint256 amount) view returns (bytes32)",
  "function chainId() view returns (uint256)",
  "function threshold() view returns (uint256)",
  "function validatorCount() view returns (uint256)",
  "event Minted(uint256 indexed depositNonce, address indexed recipient, uint256 amount)",
  "event BurnInitiated(uint256 indexed burnNonce, address indexed burner, address indexed sourceRecipient, uint256 amount)"
];
const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)"
];

let provider, signer, account;
let srcDec = 18, wrapDec = 18, srcSym = "SRC", wrapSym = "wSRC";
const $ = (id) => document.getElementById(id);
const status = (m) => { $("status").textContent = m; };
const err = (e) => e.shortMessage || e.message;

async function connect() {
  if (!window.ethereum) { status("MetaMask not detected. Install MetaMask to use this demo."); return; }
  provider = new ethers.BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  signer = await provider.getSigner();
  account = await signer.getAddress();
  $("account").textContent = "Connected: " + account;
  if (!$("depRecipient").value.trim()) $("depRecipient").value = account;
  if (!$("burnRecipient").value.trim()) $("burnRecipient").value = account;
  status("Wallet connected. Paste the contract addresses and load the bridge info.");
  refresh();
}

function contracts() {
  const sourceAddr = $("sourceAddr").value.trim();
  const destAddr = $("destAddr").value.trim();
  const tokenAddr = $("tokenAddr").value.trim();
  const wrappedAddr = $("wrappedAddr").value.trim();
  for (const [v, label] of [[sourceAddr, "SourceBridge"], [destAddr, "DestBridge"], [tokenAddr, "source token"], [wrappedAddr, "wrapped token"]]) {
    if (!ethers.isAddress(v)) { status("Enter a valid " + label + " address first."); return null; }
  }
  return {
    source: new ethers.Contract(sourceAddr, SOURCE_ABI, signer),
    dest: new ethers.Contract(destAddr, DEST_ABI, signer),
    token: new ethers.Contract(tokenAddr, ERC20_ABI, signer),
    wrapped: new ethers.Contract(wrappedAddr, ERC20_ABI, signer),
    sourceAddr, destAddr, tokenAddr, wrappedAddr
  };
}

async function loadTokenMeta(c) {
  srcDec = await c.token.decimals().catch(() => 18);
  wrapDec = await c.wrapped.decimals().catch(() => 18);
  srcSym = await c.token.symbol().catch(() => "SRC");
  wrapSym = await c.wrapped.symbol().catch(() => "wSRC");
}

async function refresh() {
  const c = contracts(); if (!c || !signer) return;
  try {
    await loadTokenMeta(c);
    const fS = (v) => ethers.formatUnits(v, srcDec) + " " + srcSym;
    const fW = (v) => ethers.formatUnits(v, wrapDec) + " " + wrapSym;
    const srcChain = await c.source.chainId();
    const dstChain = await c.dest.chainId();
    $("srcChain").textContent = srcChain.toString();
    $("dstChain").textContent = dstChain.toString();
    const [st, sc, dt, dc] = await Promise.all([
      c.source.threshold(), c.source.validatorCount(),
      c.dest.threshold(), c.dest.validatorCount()
    ]);
    $("threshold").textContent = st + " of " + sc + " (source) · " + dt + " of " + dc + " (dest)";
    $("srcBal").textContent = fS(await c.token.balanceOf(account));
    $("lockedBal").textContent = fS(await c.token.balanceOf(c.sourceAddr));
    $("wrapBal").textContent = fW(await c.wrapped.balanceOf(account));
    $("nextNonce").textContent = (await c.source.nextDepositNonce()).toString();
    if (!$("depDestChain").value.trim()) $("depDestChain").value = dstChain.toString();
    status("Bridge info loaded.");
  } catch (e) { status("Load failed: " + err(e)); }
}

function findEvent(receipt, abi, name) {
  const iface = new ethers.Interface(abi);
  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog({ topics: log.topics, data: log.data });
      if (parsed && parsed.name === name) return parsed;
    } catch (_) { /* not this contract's log */ }
  }
  return null;
}

function parseSignatures(textareaId) {
  const parts = $(textareaId).value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  for (const p of parts) {
    if (!ethers.isHexString(p, 65)) {
      status("Invalid signature: each entry must be a 65-byte hex string (0x + 130 hex chars). Check: " + p.slice(0, 20) + "…");
      return null;
    }
  }
  if (parts.length === 0) { status("Paste at least the threshold number of validator signatures first."); return null; }
  return parts;
}

async function deposit() {
  const c = contracts(); if (!c) return;
  await loadTokenMeta(c);
  const amount = ethers.parseUnits($("depAmount").value || "0", srcDec);
  if (amount <= 0n) { status("Enter an amount to bridge."); return; }
  const recipient = $("depRecipient").value.trim() || account;
  if (!ethers.isAddress(recipient)) { status("Enter a valid recipient address."); return; }
  const destChainId = $("depDestChain").value.trim();
  if (!destChainId) { status("Enter the destination chain id."); return; }
  try {
    const nonceBefore = await c.source.nextDepositNonce();
    const allowance = await c.token.allowance(account, c.sourceAddr);
    if (allowance < amount) {
      status("Approving source token spend… confirm in MetaMask.");
      await (await c.token.approve(c.sourceAddr, amount)).wait();
    }
    status("Locking deposit… confirm in MetaMask.");
    const receipt = await (await c.source.deposit(amount, BigInt(destChainId), recipient)).wait();
    const ev = findEvent(receipt, SOURCE_ABI, "DepositLocked");
    const nonce = ev ? ev.args.nonce : nonceBefore;
    $("depNonce").textContent = nonce.toString();
    $("mintNonce").value = nonce.toString();
    const payload = await c.source.mintPayloadHash(nonce, recipient, amount, BigInt(destChainId));
    $("depPayload").textContent = payload;
    status("Deposit locked. Deposit nonce: " + nonce + ".\nValidators now sign the mint payload hash off-chain; paste their signatures in section 2 and submit the mint.");
    refresh();
  } catch (e) { status("Deposit failed: " + err(e)); }
}

async function readDeposit(c, nonce) {
  const d = await c.source.deposits(nonce);
  if (!d.exists) { status("No deposit exists under nonce " + nonce + "."); return null; }
  return d;
}

async function checkDeposit() {
  const c = contracts(); if (!c) return;
  await loadTokenMeta(c);
  const nonceStr = $("mintNonce").value.trim();
  if (nonceStr === "") { status("Enter a deposit nonce to check."); return; }
  const nonce = BigInt(nonceStr);
  try {
    const d = await readDeposit(c, nonce); if (!d) return;
    const minted = await c.dest.processedMints(nonce);
    $("depDetail").textContent =
      d.sender + " → " + d.recipient + ", " +
      ethers.formatUnits(d.amount, srcDec) + " " + srcSym +
      ", dest chain " + d.destChainId.toString();
    $("mintPayload").textContent = await c.dest.mintPayloadHash(nonce, d.recipient, d.amount);
    $("mintStatus").textContent = minted
      ? "Already minted on DestBridge (this nonce cannot mint again)"
      : "Not minted yet — awaiting validator attestation";
    status(minted
      ? "Deposit " + nonce + " has already been minted on the destination side."
      : "Deposit " + nonce + " is locked and waiting. Collect at least the threshold number of validator signatures over the mint payload hash (off-chain), paste them below, and submit the mint.");
  } catch (e) { status("Check failed: " + err(e)); }
}

async function submitMint() {
  const c = contracts(); if (!c) return;
  const nonceStr = $("mintNonce").value.trim();
  if (nonceStr === "") { status("Enter the deposit nonce first (section 2)."); return; }
  const nonce = BigInt(nonceStr);
  const sigs = parseSignatures("mintSigs"); if (!sigs) return;
  try {
    const d = await readDeposit(c, nonce); if (!d) return;
    if (await c.dest.processedMints(nonce)) { status("This deposit nonce was already minted — replay is blocked by the contract."); return; }
    status("Submitting mint with " + sigs.length + " signature(s)… confirm in MetaMask.");
    await (await c.dest.mintFromDeposit(nonce, d.recipient, d.amount, sigs)).wait();
    $("mintStatus").textContent = "Minted — wrapped tokens released to the recipient";
    status("Mint complete. The recipient now holds the wrapped tokens on the destination side.");
    refresh();
  } catch (e) { status("Mint failed: " + err(e) + "\n(Common causes: fewer signatures than the threshold, the same validator signing twice, a non-validator signer, or signatures over a different payload hash.)"); }
}

async function burn() {
  const c = contracts(); if (!c) return;
  await loadTokenMeta(c);
  const amount = ethers.parseUnits($("burnAmount").value || "0", wrapDec);
  if (amount <= 0n) { status("Enter a wrapped amount to burn."); return; }
  const sourceRecipient = $("burnRecipient").value.trim() || account;
  if (!ethers.isAddress(sourceRecipient)) { status("Enter a valid source-side recipient address."); return; }
  try {
    const nonceBefore = await c.dest.nextBurnNonce();
    status("Burning wrapped tokens… confirm in MetaMask. (No approve needed — DestBridge burns directly.)");
    const receipt = await (await c.dest.burn(amount, sourceRecipient)).wait();
    const ev = findEvent(receipt, DEST_ABI, "BurnInitiated");
    const burnNonce = ev ? ev.args.burnNonce : nonceBefore;
    $("burnNonceOut").textContent = burnNonce.toString();
    $("unlockNonce").value = burnNonce.toString();
    const payload = await c.source.unlockPayloadHash(burnNonce, sourceRecipient, amount);
    $("burnPayload").textContent = payload;
    status("Burn recorded. Burn nonce: " + burnNonce + ".\nValidators sign the unlock payload hash off-chain; paste their signatures below and submit the unlock on the source side.");
    refresh();
  } catch (e) { status("Burn failed: " + err(e)); }
}

async function readBurn(c, burnNonce) {
  const b = await c.dest.burns(burnNonce);
  if (!b.exists) { status("No burn exists under nonce " + burnNonce + "."); return null; }
  return b;
}

async function checkBurn() {
  const c = contracts(); if (!c) return;
  await loadTokenMeta(c);
  const nonceStr = $("unlockNonce").value.trim();
  if (nonceStr === "") { status("Enter a burn nonce to check."); return; }
  const burnNonce = BigInt(nonceStr);
  try {
    const b = await readBurn(c, burnNonce); if (!b) return;
    const unlocked = await c.source.processedUnlocks(burnNonce);
    $("burnDetail").textContent =
      b.burner + " → " + b.sourceRecipient + ", " +
      ethers.formatUnits(b.amount, wrapDec) + " " + wrapSym + " burned";
    $("burnPayload").textContent = await c.source.unlockPayloadHash(burnNonce, b.sourceRecipient, b.amount);
    $("unlockStatus").textContent = unlocked
      ? "Already unlocked on SourceBridge (this burn nonce cannot unlock again)"
      : "Not unlocked yet — awaiting validator attestation";
    status(unlocked
      ? "Burn " + burnNonce + " has already been unlocked on the source side."
      : "Burn " + burnNonce + " is recorded. Collect at least the threshold number of validator signatures over the unlock payload hash (off-chain), paste them below, and submit the unlock.");
  } catch (e) { status("Check failed: " + err(e)); }
}

async function submitUnlock() {
  const c = contracts(); if (!c) return;
  const nonceStr = $("unlockNonce").value.trim();
  if (nonceStr === "") { status("Enter the burn nonce first (section 3)."); return; }
  const burnNonce = BigInt(nonceStr);
  const sigs = parseSignatures("unlockSigs"); if (!sigs) return;
  try {
    const b = await readBurn(c, burnNonce); if (!b) return;
    if (await c.source.processedUnlocks(burnNonce)) { status("This burn nonce was already unlocked — replay is blocked by the contract."); return; }
    status("Submitting unlock with " + sigs.length + " signature(s)… confirm in MetaMask.");
    await (await c.source.unlock(burnNonce, b.sourceRecipient, b.amount, sigs)).wait();
    $("unlockStatus").textContent = "Unlocked — originals released to the source recipient";
    status("Unlock complete. The original tokens are back with the source-side recipient. Round trip done.");
    refresh();
  } catch (e) { status("Unlock failed: " + err(e) + "\n(Common causes: fewer signatures than the threshold, the same validator signing twice, a non-validator signer, or signatures over a different payload hash.)"); }
}

$("connect").onclick = connect;
$("refresh").onclick = refresh;
$("deposit").onclick = deposit;
$("checkDeposit").onclick = checkDeposit;
$("submitMint").onclick = submitMint;
$("burn").onclick = burn;
$("checkBurn").onclick = checkBurn;
$("submitUnlock").onclick = submitUnlock;
