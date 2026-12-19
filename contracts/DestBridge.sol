// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./ValidatorCheck.sol";
import "./WrappedToken.sol";

/// @notice Destination-chain side of the bridge simulation.
/// Mints wrapped tokens ONLY when M-of-N validators attest to a source-side
/// deposit (signatures over a payload binding nonce, recipient, amount and
/// this chain's id). Burning wrapped tokens here starts the return trip:
/// validators attest to the burn and the source side unlocks the originals.
///
/// EDUCATIONAL SIMULATION — see README. Not a production bridge.
contract DestBridge is ValidatorCheck {
    WrappedToken public wrapped;
    /// @notice Simulated chain id of THIS (destination) chain.
    uint256 public chainId;

    /// @notice deposit nonces (from the source side) already minted here.
    mapping(uint256 => bool) public processedMints;
    uint256 public nextBurnNonce;

    struct Burn {
        address burner;
        address sourceRecipient; // who receives the unlocked originals
        uint256 amount;
        bool exists;
    }
    mapping(uint256 => Burn) public burns;

    event Minted(uint256 indexed depositNonce, address indexed recipient, uint256 amount);
    event BurnInitiated(
        uint256 indexed burnNonce,
        address indexed burner,
        address indexed sourceRecipient,
        uint256 amount
    );

    constructor(
        address _wrapped,
        uint256 _chainId,
        address[] memory _validators,
        uint256 _threshold
    ) ValidatorCheck(_validators, _threshold) {
        wrapped = WrappedToken(_wrapped);
        chainId = _chainId;
    }

    /// @notice Must match SourceBridge.mintPayloadHash for the same deposit.
    function mintPayloadHash(
        uint256 nonce,
        address recipient,
        uint256 amount
    ) public view returns (bytes32) {
        return keccak256(abi.encode("BRIDGE_MINT", nonce, recipient, amount, chainId));
    }

    /// @notice Mint wrapped tokens for a source-side deposit. Requires
    /// M-of-N validator signatures; each deposit nonce mints exactly once,
    /// and the signed payload binds the amount and recipient — tampering
    /// with either makes the signatures invalid.
    function mintFromDeposit(
        uint256 nonce,
        address recipient,
        uint256 amount,
        bytes[] calldata signatures
    ) external {
        require(!processedMints[nonce], "already minted");
        require(amount > 0, "zero amount");
        require(recipient != address(0), "zero recipient");
        bytes32 payload = mintPayloadHash(nonce, recipient, amount);
        require(_verifyAttestation(payload, signatures), "bad attestation");
        processedMints[nonce] = true;
        wrapped.mint(recipient, amount);
        emit Minted(nonce, recipient, amount);
    }

    /// @notice Burn wrapped tokens to start the trip back. Returns the burn
    /// nonce validators will sign over for the source-side unlock.
    function burn(uint256 amount, address sourceRecipient) external returns (uint256 burnNonce) {
        require(amount > 0, "zero amount");
        require(sourceRecipient != address(0), "zero recipient");
        burnNonce = nextBurnNonce++;
        burns[burnNonce] = Burn({
            burner: msg.sender,
            sourceRecipient: sourceRecipient,
            amount: amount,
            exists: true
        });
        wrapped.burnFrom(msg.sender, amount);
        emit BurnInitiated(burnNonce, msg.sender, sourceRecipient, amount);
    }
}
