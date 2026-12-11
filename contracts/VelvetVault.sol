// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint32, ebool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title VelvetVault — Confidential 5x5 Vault Grid Game on Zama FHEVM
/// @notice Generates an encrypted 25-bit trap mask onchain. Unclicked tiles remain unreadable until revealed.
contract VelvetVault is ZamaEthereumConfig {
    enum Status {
        None,
        Active,
        PendingReveal,
        Busted,
        CashedOut
    }

    struct Game {
        address player;
        euint32 boardMask;     // Encrypted 25-bit mask: bit i = 1 means trap, 0 means safe gem
        uint32 revealedMask;   // Plaintext bitmask of tiles already picked
        uint8 difficulty;      // 0 = Sweet (12.5%), 1 = Bold (25%), 2 = Wild (50%)
        uint8 safeCount;       // Safe gems cleared in this round
        uint8 pendingTile;     // Tile index awaiting public decryption proof
        ebool pendingResult;   // Encrypted trap result for pendingTile
        Status status;
    }

    uint256 public nextGameId = 1;
    mapping(uint256 => Game) private _games;
    mapping(address => uint256) public highScoreBps; // Best multiplier in basis points (10000 = 1.00x)
    mapping(address => uint256) public activeGameOf;

    event GameStarted(uint256 indexed gameId, address indexed player, uint8 difficulty, bytes32 boardHandle);
    event TilePicked(uint256 indexed gameId, uint8 tileIndex, bytes32 resultHandle);
    event TileResolved(uint256 indexed gameId, uint8 tileIndex, bool isTrap, uint8 safeCount);
    event GameEnded(uint256 indexed gameId, Status outcome, uint256 multiplierBps, bytes32 boardHandle);

    /// @notice Starts a new 5x5 round with an onchain encrypted trap board.
    function startGame(uint8 difficulty) external returns (uint256 gameId) {
        require(difficulty <= 2, "Invalid difficulty");

        // Onchain FHE randomness: bitwise AND tunes trap density cleanly
        euint32 mask = FHE.randEuint32();
        if (difficulty <= 1) {
            mask = FHE.and(mask, FHE.randEuint32()); // 25% trap rate
        }
        if (difficulty == 0) {
            mask = FHE.and(mask, FHE.randEuint32()); // 12.5% trap rate
        }
        // Keep only bits 0..24 (25 tiles)
        mask = FHE.and(mask, FHE.asEuint32(0x1FFFFFF));

        // Contract-only ACL: nobody can decrypt the board while the round is active
        FHE.allowThis(mask);

        gameId = nextGameId++;
        _games[gameId] = Game({
            player: msg.sender,
            boardMask: mask,
            revealedMask: 0,
            difficulty: difficulty,
            safeCount: 0,
            pendingTile: 0,
            pendingResult: FHE.asEbool(false),
            status: Status.Active
        });
        activeGameOf[msg.sender] = gameId;

        emit GameStarted(gameId, msg.sender, difficulty, euint32.unwrap(mask));
    }

    /// @notice Picks a tile (0..24) and marks only that tile's encrypted result as publicly decryptable.
    function pickTile(uint256 gameId, uint8 tileIndex) external {
        Game storage g = _games[gameId];
        require(g.player == msg.sender, "Not player");
        require(g.status == Status.Active, "Game not active");
        require(tileIndex < 25, "Out of bounds");
        require((g.revealedMask & (uint32(1) << tileIndex)) == 0, "Tile already picked");

        euint32 shifted = FHE.shr(g.boardMask, tileIndex);
        euint32 bit = FHE.and(shifted, FHE.asEuint32(1));
        ebool isTrap = FHE.ne(bit, FHE.asEuint32(0));

        FHE.allowThis(isTrap);
        FHE.makePubliclyDecryptable(isTrap);

        g.pendingTile = tileIndex;
        g.pendingResult = isTrap;
        g.status = Status.PendingReveal;

        emit TilePicked(gameId, tileIndex, ebool.unwrap(isTrap));
    }

    /// @notice Verifies the KMS decryption proof for the picked tile and advances the round.
    function resolvePick(
        uint256 gameId,
        bool isTrap,
        bytes calldata decryptionProof
    ) external {
        Game storage g = _games[gameId];
        require(g.status == Status.PendingReveal, "Nothing pending");

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(g.pendingResult);
        FHE.checkSignatures(handles, abi.encode(isTrap), decryptionProof);

        g.revealedMask |= (uint32(1) << g.pendingTile);

        if (isTrap) {
            g.status = Status.Busted;
            // Reveal full encrypted board for post-game provable fairness
            FHE.makePubliclyDecryptable(g.boardMask);
            emit TileResolved(gameId, g.pendingTile, true, g.safeCount);
            emit GameEnded(gameId, Status.Busted, 0, euint32.unwrap(g.boardMask));
        } else {
            g.safeCount += 1;
            g.status = Status.Active;
            emit TileResolved(gameId, g.pendingTile, false, g.safeCount);
        }
    }

    /// @notice Locks in the current multiplier and unlocks the full board for fairness verification.
    function cashOut(uint256 gameId) external {
        Game storage g = _games[gameId];
        require(g.player == msg.sender, "Not player");
        require(g.status == Status.Active, "Game not active");
        require(g.safeCount > 0, "Pick at least 1 tile");

        g.status = Status.CashedOut;
        uint256 multBps = calculateMultiplierBps(g.difficulty, g.safeCount);
        if (multBps > highScoreBps[msg.sender]) {
            highScoreBps[msg.sender] = multBps;
        }

        FHE.makePubliclyDecryptable(g.boardMask);
        emit GameEnded(gameId, Status.CashedOut, multBps, euint32.unwrap(g.boardMask));
    }

    /// @notice Returns plaintext game metadata + ciphertext handles for UI & Etherscan verification.
    function getGame(uint256 gameId)
        external
        view
        returns (
            address player,
            uint32 revealedMask,
            uint8 difficulty,
            uint8 safeCount,
            uint8 pendingTile,
            Status status,
            bytes32 boardHandle,
            bytes32 pendingResultHandle
        )
    {
        Game storage g = _games[gameId];
        return (
            g.player,
            g.revealedMask,
            g.difficulty,
            g.safeCount,
            g.pendingTile,
            g.status,
            euint32.unwrap(g.boardMask),
            ebool.unwrap(g.pendingResult)
        );
    }

    /// @notice Computes the multiplier in basis points (10000 = 1.00x).
    function calculateMultiplierBps(uint8 difficulty, uint8 safeCount) public pure returns (uint256) {
        uint256 step = difficulty == 0 ? 11200 : (difficulty == 1 ? 13000 : 19400);
        uint256 mult = 10000;
        for (uint8 i = 0; i < safeCount; i++) {
            mult = (mult * step) / 10000;
        }
        return mult;
    }
}
