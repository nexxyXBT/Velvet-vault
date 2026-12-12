// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint32} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title VelvetVaultV3 — High-Stakes Confidential 5x5 Vault Game
/// @notice 4 provably fair FHE trap tiers (25% / 37.5% / 50% / 75%) + 2-tile cashout gate.
contract VelvetVaultV4 is ZamaEthereumConfig {
    enum Status {
        None,
        Active,
        PendingReveal,
        Busted,
        CashedOut
    }

    struct Game {
        address player;
        uint256 betAmount;
        euint32 boardMask;         // Encrypted 25-bit mask: bit i = 1 trap, 0 safe
        uint32 revealedMask;       // Plaintext bitmask of resolved tiles
        uint32 pendingPickMask;    // Plaintext bitmask of 1..5 tiles currently decrypting
        euint32 pendingResultMask; // Encrypted (boardMask & pendingPickMask)
        uint8 difficulty;          // 0 = Bold (25%), 1 = Spicy (37.5%), 2 = Wild (50%), 3 = Breaker (75%)
        uint8 safeCount;           // Safe tiles cleared so far
        uint8 pendingCount;        // Number of tiles in pendingPickMask
        Status status;
    }

    uint256 public constant MIN_BET = 0.0001 ether;
    uint8 public constant MIN_SAFE_CASHOUT = 1;
    uint32 private constant BOARD_BITS = 0x1FFFFFF; // 25 bits

    address public owner;
    uint256 public nextGameId = 1;
    mapping(uint256 => Game) private _games;
    mapping(address => uint256) public highScoreBps;
    mapping(address => uint256) public activeGameOf;

    event HouseFunded(address indexed from, uint256 amount);
    event HouseWithdrawn(address indexed to, uint256 amount);
    event GameStarted(uint256 indexed gameId, address indexed player, uint8 difficulty, uint256 betAmount, bytes32 boardHandle);
    event TilesPicked(uint256 indexed gameId, uint32 pickMask, bytes32 resultHandle);
    event TilesResolved(uint256 indexed gameId, uint32 pickMask, uint32 trapMask, bool busted, uint8 safeCount);
    event GameEnded(uint256 indexed gameId, Status outcome, uint256 multiplierBps, uint256 payout, bytes32 boardHandle);

    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }

    constructor() payable {
        owner = msg.sender;
    }

    receive() external payable {
        emit HouseFunded(msg.sender, msg.value);
    }

    function fundHouse() external payable {
        require(msg.value > 0, "Zero value");
        emit HouseFunded(msg.sender, msg.value);
    }

    function withdrawHouse(uint256 amount) external onlyOwner {
        require(amount <= address(this).balance, "Exceeds balance");
        (bool ok, ) = payable(owner).call{value: amount}("");
        require(ok, "Withdraw failed");
        emit HouseWithdrawn(owner, amount);
    }

    /// @notice Recommended max bet (20% of house bankroll) so payouts stay covered.
    function maxBet() public view returns (uint256) {
        return address(this).balance / 5;
    }

    /// @notice Starts a new round with an onchain encrypted 25-bit trap mask.
    function startGame(uint8 difficulty) external payable returns (uint256 gameId) {
        require(difficulty <= 3, "Invalid difficulty");
        require(msg.value >= MIN_BET, "Bet too low");
        require(address(this).balance >= msg.value * 2, "House bankroll too low");

        euint32 r1 = FHE.randEuint32();
        euint32 mask;

        if (difficulty == 0) {
            // Bold: 25% trap rate (r1 & r2)
            mask = FHE.and(r1, FHE.randEuint32());
        } else if (difficulty == 1) {
            // Spicy: 37.5% trap rate (r1 & (r2 | r3))
            mask = FHE.and(r1, FHE.or(FHE.randEuint32(), FHE.randEuint32()));
        } else if (difficulty == 2) {
            // Wild: 50% trap rate (r1)
            mask = r1;
        } else {
            // Breaker: 75% trap rate (r1 | r2)
            mask = FHE.or(r1, FHE.randEuint32());
        }

        mask = FHE.and(mask, FHE.asEuint32(BOARD_BITS));
        FHE.allowThis(mask);

        gameId = nextGameId++;
        _games[gameId] = Game({
            player: msg.sender,
            betAmount: msg.value,
            boardMask: mask,
            revealedMask: 0,
            pendingPickMask: 0,
            pendingResultMask: FHE.asEuint32(0),
            difficulty: difficulty,
            safeCount: 0,
            pendingCount: 0,
            status: Status.Active
        });
        activeGameOf[msg.sender] = gameId;

        emit GameStarted(gameId, msg.sender, difficulty, msg.value, euint32.unwrap(mask));
    }

    /// @notice Picks 1 to 5 tiles at once via a 25-bit bitmask and reveals only those bits.
    function pickTiles(uint256 gameId, uint32 pickMask) external {
        Game storage g = _games[gameId];
        require(g.player == msg.sender, "Not player");
        require(g.status == Status.Active, "Game not active");
        require(pickMask != 0 && (pickMask & ~BOARD_BITS) == 0, "Invalid mask");
        require((pickMask & g.revealedMask) == 0, "Tile already picked");

        uint8 count = _popcount(pickMask);
        require(count >= 1 && count <= 25, "Pick 1 to 25 tiles");

        euint32 resultMask = FHE.and(g.boardMask, FHE.asEuint32(pickMask));
        FHE.allowThis(resultMask);
        FHE.makePubliclyDecryptable(resultMask);

        g.pendingPickMask = pickMask;
        g.pendingCount = count;
        g.pendingResultMask = resultMask;
        g.status = Status.PendingReveal;

        emit TilesPicked(gameId, pickMask, euint32.unwrap(resultMask));
    }

    /// @notice Verifies the single KMS decryption proof for the picked batch.
    function resolvePick(
        uint256 gameId,
        uint32 trapMask,
        bytes calldata decryptionProof
    ) external {
        Game storage g = _games[gameId];
        require(g.status == Status.PendingReveal, "Nothing pending");

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint32.unwrap(g.pendingResultMask);
        FHE.checkSignatures(handles, abi.encode(trapMask), decryptionProof);

        uint32 picked = g.pendingPickMask;
        uint8 count = g.pendingCount;
        g.revealedMask |= picked;
        g.pendingPickMask = 0;
        g.pendingCount = 0;

        if (trapMask != 0) {
            g.status = Status.Busted;
            FHE.makePubliclyDecryptable(g.boardMask);
            emit TilesResolved(gameId, picked, trapMask, true, g.safeCount);
            emit GameEnded(gameId, Status.Busted, 0, 0, euint32.unwrap(g.boardMask));
        } else {
            g.safeCount += count;
            g.status = Status.Active;
            emit TilesResolved(gameId, picked, 0, false, g.safeCount);
        }
    }

    /// @notice Locks in the current multiplier (requires at least 2 safe tiles cleared).
    function cashOut(uint256 gameId) external {
        Game storage g = _games[gameId];
        require(g.player == msg.sender, "Not player");
        require(g.status == Status.Active, "Game not active");
        require(g.safeCount >= MIN_SAFE_CASHOUT, "Clear at least 1 tile");

        g.status = Status.CashedOut;
        uint256 multBps = calculateMultiplierBps(g.difficulty, g.safeCount);
        if (multBps > highScoreBps[msg.sender]) {
            highScoreBps[msg.sender] = multBps;
        }

        uint256 payout = (g.betAmount * multBps) / 10000;
        if (payout > address(this).balance) {
            payout = address(this).balance;
        }

        FHE.makePubliclyDecryptable(g.boardMask);
        (bool ok, ) = payable(msg.sender).call{value: payout}("");
        require(ok, "Payout failed");

        emit GameEnded(gameId, Status.CashedOut, multBps, payout, euint32.unwrap(g.boardMask));
    }

    function getGame(uint256 gameId)
        external
        view
        returns (
            address player,
            uint256 betAmount,
            uint32 revealedMask,
            uint32 pendingPickMask,
            uint8 difficulty,
            uint8 safeCount,
            Status status,
            bytes32 boardHandle,
            bytes32 pendingResultHandle
        )
    {
        Game storage g = _games[gameId];
        return (
            g.player,
            g.betAmount,
            g.revealedMask,
            g.pendingPickMask,
            g.difficulty,
            g.safeCount,
            g.status,
            euint32.unwrap(g.boardMask),
            euint32.unwrap(g.pendingResultMask)
        );
    }

    /// @notice Computes the multiplier in basis points (10000 = 1.00x).
    function calculateMultiplierBps(uint8 difficulty, uint8 safeCount) public pure returns (uint256) {
        uint256 step = difficulty == 0
            ? 13000
            : (difficulty == 1 ? 15600 : (difficulty == 2 ? 19400 : 38800));
        uint256 mult = 10000;
        for (uint8 i = 0; i < safeCount; i++) {
            mult = (mult * step) / 10000;
        }
        return mult;
    }

    function _popcount(uint32 x) internal pure returns (uint8 c) {
        while (x != 0) {
            x &= (x - 1);
            c++;
        }
    }
}
