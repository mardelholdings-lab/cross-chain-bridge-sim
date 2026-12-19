// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./ValidatorCheck.sol";
import "./MockERC20.sol";

/// @notice Source-chain side of the bridge simulation.
/// Users LOCK tokens here to bridge out. On the return trip, burning wrapped
/// tokens on the destination side + validator attestation UNLOCKS the
/// originals here. Each deposit and each unlock is nonce-tracked and
/// non-replayable.
///
/// EDUCATIONAL SIMULATION — see README. Not a production bridge.
contract SourceBridge is ValidatorCheck {
    MockERC20 public token;
    /// @notice Simulated chain id of THIS (source) chain. In production this
    /// would be block.chainid; the sim configures it so both sides can live
    /// on one local EVM.
    uint256 public chainId;

    struct Deposit {
        address sender;
        address recipient; // recipient on the destination chain
        uint256 amount;
        uint256 destChainId;
        bool exists;
    }

    uint256 public nextDepositNonce;
    mapping(uint256 => Deposit) public deposits;
    /// @notice burn nonces (from the destination side) already unlocked here.
    mapping(uint256 => bool) public processedUnlocks;

    event DepositLocked(
        uint256 indexed nonce,
        address indexed sender,
        address indexed recipient,
        uint256 amount,
        uint256 destChainId
    );
    event Unlocked(uint256 indexed burnNonce, address indexed recipient, uint256 amount);

    constructor(
        address _token,
        uint256 _chainId,
        address[] memory _validators,
        uint256 _threshold
    ) ValidatorCheck(_validators, _threshold) {
        token = MockERC20(_token);
        chainId = _chainId;
    }

    /// @notice The exact payload validators sign to authorize a mint on the
    /// destination side for a deposit made here. Binds nonce, recipient,
    /// amount and the destination chain id.
    function mintPayloadHash(
        uint256 nonce,
        address recipient,
        uint256 amount,
        uint256 destChainId
    ) public pure returns (bytes32) {
        return keccak256(abi.encode("BRIDGE_MINT", nonce, recipient, amount, destChainId));
    }

    /// @notice The exact payload validators sign to authorize an unlock here
    /// after a burn on the destination side. Binds burn nonce, recipient,
    /// amount and THIS chain's id.
    function unlockPayloadHash(
        uint256 burnNonce,
        address recipient,
        uint256 amount
    ) public view returns (bytes32) {
        return keccak256(abi.encode("BRIDGE_UNLOCK", burnNonce, recipient, amount, chainId));
    }

    /// @notice Lock tokens to bridge out. Caller must approve this contract.
    function deposit(uint256 amount, uint256 destChainId, address recipient)
        external
        returns (uint256 nonce)
    {
        require(amount > 0, "zero amount");
        require(recipient != address(0), "zero recipient");
        require(destChainId != chainId, "same chain");
        nonce = nextDepositNonce++;
        deposits[nonce] = Deposit({
            sender: msg.sender,
            recipient: recipient,
            amount: amount,
            destChainId: destChainId,
            exists: true
        });
        require(token.transferFrom(msg.sender, address(this), amount), "lock failed");
        emit DepositLocked(nonce, msg.sender, recipient, amount, destChainId);
    }

    /// @notice Release locked tokens after a destination-side burn, proven by
    /// M-of-N validator signatures over unlockPayloadHash. Each burn nonce
    /// can unlock exactly once.
    function unlock(
        uint256 burnNonce,
        address recipient,
        uint256 amount,
        bytes[] calldata signatures
    ) external {
        require(!processedUnlocks[burnNonce], "already unlocked");
        require(amount > 0, "zero amount");
        bytes32 payload = unlockPayloadHash(burnNonce, recipient, amount);
        require(_verifyAttestation(payload, signatures), "bad attestation");
        processedUnlocks[burnNonce] = true;
        require(token.transfer(recipient, amount), "unlock failed");
        emit Unlocked(burnNonce, recipient, amount);
    }
}
