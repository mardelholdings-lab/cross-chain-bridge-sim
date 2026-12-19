// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Shared M-of-N validator attestation check.
/// A message is accepted when at least `threshold` DISTINCT validators have
/// signed the same payload hash (Ethereum signed-message format). Signers are
/// recovered with ecrecover and matched against the validator set.
abstract contract ValidatorCheck {
    address[] public validators;
    mapping(address => bool) public isValidator;
    uint256 public threshold;

    constructor(address[] memory _validators, uint256 _threshold) {
        require(_threshold > 0 && _threshold <= _validators.length, "bad threshold");
        for (uint256 i = 0; i < _validators.length; i++) {
            require(_validators[i] != address(0), "zero validator");
            require(!isValidator[_validators[i]], "dup validator");
            isValidator[_validators[i]] = true;
            validators.push(_validators[i]);
        }
        threshold = _threshold;
    }

    function validatorCount() external view returns (uint256) {
        return validators.length;
    }

    /// @dev payloadHash is the raw 32-byte hash of the bound message. Each
    /// signature must be over the Ethereum signed-message digest of it.
    function _verifyAttestation(bytes32 payloadHash, bytes[] calldata signatures)
        internal
        view
        returns (bool)
    {
        if (signatures.length < threshold) return false;
        bytes32 digest = keccak256(
            abi.encodePacked("\x19Ethereum Signed Message:\n32", payloadHash)
        );
        address[] memory seen = new address[](signatures.length);
        uint256 valid = 0;
        for (uint256 i = 0; i < signatures.length; i++) {
            address signer = _recover(digest, signatures[i]);
            if (signer == address(0) || !isValidator[signer]) return false;
            for (uint256 j = 0; j < valid; j++) {
                if (seen[j] == signer) return false; // same validator twice
            }
            seen[valid] = signer;
            valid++;
        }
        return valid >= threshold;
    }

    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
