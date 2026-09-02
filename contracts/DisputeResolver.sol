// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import "@openzeppelin/contracts/utils/Strings.sol";
import "./BitcoinVerifier.sol";
import "./libraries/BitcoinAddress.sol";

/**
 * @title DisputeResolver
 * @notice Resolucao de disputas sobre metas de saldo Bitcoin acordadas entre as partes.
 * @dev Modelo de confianca: P2P + ORACULOS (M-de-N). A linha de base inicial e declarada
 *      pelo reclamante e aceita pelo desafiante ao financiar. O valor final e atestado
 *      por um conjunto de oraculos autorizados; e preciso um quorum
 *      (`requiredAttestations`) de oraculos DISTINTOS concordando. O contrato verifica:
 *        1) que cada parte controla a chave que comprometeu (assinatura - C1);
 *        2) um quorum de atestacoes do conjunto de oraculos (C2);
 *        3) uma janela de contestacao em que o desafiante pode apresentar um quorum de
 *           atestacoes mais recentes que contradigam a prova (C3).
 */
contract DisputeResolver is ReentrancyGuard, Pausable, Ownable {
    using MessageHashUtils for bytes32;
    using Strings for uint256;

    // ============ CUSTOM ERRORS ============

    error InvalidChallenger();
    error CannotChallengeYourself();
    error StakeMustBeGreaterThanZero();
    error InvalidAmount();
    error InvalidState(uint8 current, uint8 required);
    error NotParticipant();
    error NotChallenger();
    error OnlyClaimantCanSubmitProof();
    error ProofDeadlinePassed();
    error ValidationDeadlinePassed();
    error FundingPeriodExpired();
    error ProofPeriodNotExpired();
    error SetupPeriodNotExpired();
    error InsufficientTolerance(uint256 provided, uint256 minimum);
    error ChallengeAlreadySubmitted();
    error InvalidAttestation();
    error TooManyAttestations(uint256 provided, uint256 maximum);
    error ChallengeFailed();
    error ValidationDeadlineNotPassed();
    error InvalidOracle();
    error InvalidThreshold();
    error InvalidBitcoinAddress();
    error WithdrawFailed();
    error DisputeDoesNotExist();
    error NothingToWithdraw();
    error NotWithdrawable();
    error DirectDepositNotAllowed();
    error IdenticalAddresses();
    error StakeMismatch(uint256 expected, uint256 provided);
    error OracleIdentityLimitReached();
    error PageSizeTooLarge(uint256 provided, uint256 maximum);

    // ============ EVENTS ============

    event DisputeCreated(
        uint256 indexed disputeId,
        address indexed claimant,
        address indexed challenger,
        uint256 claimantStake,
        uint256 challengerStake
    );

    event StakeDeposited(
        uint256 indexed disputeId,
        address indexed depositor,
        uint256 amount
    );

    event ProofSubmitted(
        uint256 indexed disputeId,
        address indexed submitter
    );

    event ProofChallenged(
        uint256 indexed disputeId,
        address indexed challenger
    );

    event DisputeResolved(
        uint256 indexed disputeId,
        address indexed winner,
        uint256 totalPayout
    );

    event DisputeCancelled(
        uint256 indexed disputeId,
        address indexed canceller
    );

    event Withdrawable(
        uint256 indexed disputeId,
        address indexed recipient,
        uint256 amount
    );

    event Withdrawn(
        uint256 indexed disputeId,
        address indexed recipient,
        uint256 amount
    );

    event OracleAdded(address indexed oracle);
    event OracleRemoved(address indexed oracle);
    event RequiredAttestationsUpdated(uint256 required);

    // ============ ENUMS ============

    enum DisputeState {
        CREATED,
        FUNDED,
        PROOF_SUBMITTED,
        RESOLVED,
        CANCELLED
    }

    enum ProofStatus {
        NONE,
        VALID,
        INVALID
    }

    // ============ STRUCTS ============

    /**
     * @dev Atestacao de um oraculo sobre o valor final observado no endereco da disputa.
     */
    struct Attestation {
        uint256 disputeId;
        address subject;       // reclamante cujo endereco final foi observado
        uint256 finalAmount;   // valor observado (satoshis)
        uint64 observedAt;     // timestamp da observacao
        bytes signature;       // assinatura do oraculo (EIP-191)
    }

    struct OracleSnapshot {
        uint256 bitmap;
        uint16 oracleCount;
        uint16 requiredAttestations;
    }

    struct Dispute {
        address claimant;
        address challenger;
        uint128 claimantStake;
        uint128 challengerStake;
        // Valores em satoshis cabem em uint64 (max ~2.1e15 BTC-sat < 2^64). Agrupados com os
        // demais uint64 (tempos) para empacotar os campos em menos slots de storage.
        uint64 createdAt;
        uint64 deadline;
        uint64 validationDeadline;
        uint64 proofObservedAt;        // maior observedAt entre as atestacoes que cumprem o piso
        uint64 initialAmount;
        uint64 finalAmount;
        uint64 minFinalAmount;
        DisputeState state;
        ProofStatus proofStatus;
        bool proofChallenged;
        string initialAddress;
        string finalAddress;
    }

    // ============ STATE VARIABLES ============

    // Conjunto atual de oraculos + quorum (M-de-N). Cada disputa recebe um snapshot imutavel
    // dessa configuracao para permitir rotacao administrativa sem alterar disputas em andamento.
    mapping(address => bool) public isOracle;
    uint256 public oracleCount;
    uint256 public requiredAttestations;
    mapping(address => uint16) private oracleIdentity;
    uint16 private lastOracleIdentity;
    uint256 private activeOracleBitmap;
    mapping(uint256 => OracleSnapshot) private oracleSnapshots;

    mapping(uint256 => Dispute) public disputes;
    mapping(address => uint256[]) public userDisputes;

    mapping(uint256 => mapping(address => uint256)) public pendingWithdrawals;

    uint256 public disputeCounter;
    uint256 public constant MAX_USER_DISPUTE_PAGE_SIZE = 50;
    uint256 public constant MAX_ORACLE_IDENTITIES = 256;
    // Disputas com stake preso: metrica operacional; a configuracao de oraculos e isolada por snapshot.
    uint256 public activeDisputeCount;

    uint256 public constant SETUP_PERIOD = 3 days;
    uint256 public constant PROOF_PERIOD = 7 days;
    uint256 public constant VALIDATION_PERIOD = 1 days;
    // Atestacoes representam observacoes recentes; snapshots antigos nao contam para quorum.
    uint256 public constant MAX_ATTESTATION_AGE = 1 days;
    uint256 public constant MAX_TOLERANCE_BPS = 1000; // 10% do valor final

    // ============ CONSTRUCTOR ============

    constructor() Ownable(msg.sender) {
        // deployer e o primeiro oraculo, quorum 1-de-1; ajuste com addOracle/setRequiredAttestations.
        isOracle[msg.sender] = true;
        oracleCount = 1;
        requiredAttestations = 1;
        lastOracleIdentity = 1;
        oracleIdentity[msg.sender] = 1;
        activeOracleBitmap = 1;
        emit OracleAdded(msg.sender);
    }

    // ============ MODIFIERS ============

    modifier onlyParticipant(uint256 disputeId) {
        Dispute storage dispute = disputes[disputeId];
        if (msg.sender != dispute.claimant && msg.sender != dispute.challenger) {
            revert NotParticipant();
        }
        _;
    }

    modifier validState(uint256 disputeId, DisputeState requiredState) {
        DisputeState currentState = disputes[disputeId].state;
        if (currentState != requiredState) {
            revert InvalidState(uint8(currentState), uint8(requiredState));
        }
        _;
    }

    // ============ MAIN FUNCTIONS ============

    /**
     * @notice Cria uma disputa e deposita o stake do reclamante (msg.value).
     * @dev Valores em SATOSHIS (cabem em uint64). Invariantes:
     *      0 < initialAmount < minFinalAmount <= finalAmount;
     *      tolerancia (finalAmount-minFinalAmount) <= 10%
     *      (MAX_TOLERANCE_BPS); enderecos suportados (P2WPKH/P2PKH/P2SH) e DISTINTOS.
     * @param challenger quem duvida (nao pode ser o msg.sender)
     * @param initialAddress endereco Bitcoin de origem
     * @param finalAddress endereco Bitcoin de destino (deve diferir do inicial)
     * @param initialAmount linha de base declarada pelo reclamante (satoshis)
     * @param finalAmount valor final alegado (satoshis)
     * @param minFinalAmount piso final aceito; deve ser > initialAmount e <= finalAmount
     */
    function createDispute(
        address challenger,
        string memory initialAddress,
        string memory finalAddress,
        uint256 initialAmount,
        uint256 finalAmount,
        uint256 minFinalAmount
    ) external payable whenNotPaused {
        if (challenger == address(0)) revert InvalidChallenger();
        if (challenger == msg.sender) revert CannotChallengeYourself();
        if (msg.value == 0) revert StakeMustBeGreaterThanZero();
        if (msg.value > type(uint128).max) revert InvalidAmount();
        if (initialAmount == 0 || finalAmount <= initialAmount) revert InvalidAmount();
        if (minFinalAmount <= initialAmount || minFinalAmount > finalAmount) revert InvalidAmount();
        // Os valores sao armazenados em uint64 (satoshis). finalAmount e o maior dos tres
        // (initialAmount < finalAmount e minFinalAmount <= finalAmount), entao limita-lo basta.
        if (finalAmount > type(uint64).max) revert InvalidAmount();

        // Enderecos precisam ser de tipo suportado (P2WPKH/P2PKH/P2SH) e DISTINTOS — a disputa
        // compara uma linha de base e uma meta final entre dois enderecos diferentes.
        _requireSupportedAddress(initialAddress);
        _requireSupportedAddress(finalAddress);
        if (keccak256(bytes(initialAddress)) == keccak256(bytes(finalAddress))) revert IdenticalAddresses();

        // Tolerancia (slippage) limitada a MAX_TOLERANCE_BPS do valor final.
        uint256 tolerance = finalAmount - minFinalAmount;
        uint256 maxTolerance = (finalAmount * MAX_TOLERANCE_BPS) / 10_000;
        if (tolerance > maxTolerance) revert InsufficientTolerance(tolerance, maxTolerance);

        disputeCounter++;
        uint256 disputeId = disputeCounter;

        Dispute storage dispute = disputes[disputeId];
        dispute.claimant = msg.sender;
        dispute.challenger = challenger;
        dispute.claimantStake = uint128(msg.value);
        dispute.createdAt = uint64(block.timestamp);
        dispute.state = DisputeState.CREATED;
        dispute.proofStatus = ProofStatus.NONE;
        dispute.initialAmount = uint64(initialAmount);
        dispute.finalAmount = uint64(finalAmount);
        dispute.minFinalAmount = uint64(minFinalAmount);
        dispute.initialAddress = initialAddress;
        dispute.finalAddress = finalAddress;

        _snapshotOracleConfig(disputeId);

        userDisputes[msg.sender].push(disputeId);
        activeDisputeCount++;

        emit DisputeCreated(disputeId, msg.sender, challenger, msg.value, 0);
    }

    /**
     * @notice Desafiante deposita o seu stake (msg.value): a disputa vai para FUNDED e abre o
     *         prazo (SETUP_PERIOD + PROOF_PERIOD) para o reclamante submeter a prova.
     */
    function depositChallengerStake(
        uint256 disputeId
    ) external payable validState(disputeId, DisputeState.CREATED) whenNotPaused {
        Dispute storage dispute = disputes[disputeId];
        if (msg.sender != dispute.challenger) revert NotChallenger();
        if (block.timestamp >= dispute.createdAt + SETUP_PERIOD) revert FundingPeriodExpired();
        if (msg.value == 0) revert StakeMustBeGreaterThanZero();
        if (msg.value != dispute.claimantStake) revert StakeMismatch(dispute.claimantStake, msg.value);
        if (msg.value > type(uint128).max) revert InvalidAmount();

        dispute.challengerStake = uint128(msg.value);
        dispute.state = DisputeState.FUNDED;
        dispute.deadline = uint64(block.timestamp + SETUP_PERIOD + PROOF_PERIOD);
        userDisputes[msg.sender].push(disputeId);

        emit StakeDeposited(disputeId, msg.sender, msg.value);
    }

    /**
     * @dev Reclamante submete posse das chaves + um QUORUM de atestacoes do conjunto de oraculos.
     *      NAO resolve sincronamente quando valido: abre a janela de contestacao (C3).
     */
    function submitProof(
        uint256 disputeId,
        BitcoinVerifier.AddressProof calldata initialProof,
        BitcoinVerifier.AddressProof calldata finalProof,
        Attestation[] calldata attestations
    ) external onlyParticipant(disputeId) validState(disputeId, DisputeState.FUNDED) {
        Dispute storage dispute = disputes[disputeId];
        if (msg.sender != dispute.claimant) revert OnlyClaimantCanSubmitProof();
        if (block.timestamp > dispute.deadline) revert ProofDeadlinePassed();
        OracleSnapshot storage oracleSnapshot = oracleSnapshots[disputeId];
        uint256 required = oracleSnapshot.requiredAttestations;
        _requireAttestationLimit(attestations.length, oracleSnapshot.oracleCount);
        // invariante: validState(FUNDED) garante proofStatus == NONE aqui.

        (uint256 quorum, uint256 meetMin, uint64 maxObs) =
            _tallySubmit(attestations, disputeId, dispute.claimant, dispute.minFinalAmount);
        // Sem um quorum de oraculos distintos, a submissao e invalida (nao apenas perdida).
        if (quorum < required) revert InvalidAttestation();

        // Posse verificada e descartada: a prova nao precisa ser persistida (verify-and-discard).
        bool ownershipOk =
            _ownsAddress(disputeId, dispute.claimant, initialProof, dispute.initialAddress, "initial") &&
            _ownsAddress(disputeId, dispute.claimant, finalProof, dispute.finalAddress, "final");

        dispute.proofObservedAt = maxObs;
        dispute.state = DisputeState.PROOF_SUBMITTED;
        dispute.validationDeadline = uint64(block.timestamp + VALIDATION_PERIOD);

        bool valid = ownershipOk && meetMin >= required;
        dispute.proofStatus = valid ? ProofStatus.VALID : ProofStatus.INVALID;

        emit ProofSubmitted(disputeId, msg.sender);

        if (!valid) {
            _resolveDispute(disputeId, false);
        }
    }

    /**
     * @dev Desafiante contesta com um QUORUM de atestacoes MAIS RECENTES que contradizem a prova
     *      (valor final abaixo do minimo).
     */
    function challengeProof(
        uint256 disputeId,
        Attestation[] calldata counterAttestations
    ) external onlyParticipant(disputeId) validState(disputeId, DisputeState.PROOF_SUBMITTED) {
        Dispute storage dispute = disputes[disputeId];
        if (msg.sender != dispute.challenger) revert NotChallenger();
        if (dispute.proofChallenged) revert ChallengeAlreadySubmitted();
        if (block.timestamp > dispute.validationDeadline) revert ValidationDeadlinePassed();
        OracleSnapshot storage oracleSnapshot = oracleSnapshots[disputeId];
        uint256 required = oracleSnapshot.requiredAttestations;
        _requireAttestationLimit(counterAttestations.length, oracleSnapshot.oracleCount);

        uint256 against = _tallyChallenge(
            counterAttestations,
            disputeId,
            dispute.claimant,
            dispute.minFinalAmount,
            dispute.proofObservedAt,
            required
        );
        if (against < required) revert ChallengeFailed();

        dispute.proofChallenged = true;
        dispute.proofStatus = ProofStatus.INVALID;

        emit ProofChallenged(disputeId, msg.sender);
        _resolveDispute(disputeId, false);
    }

    /**
     * @dev Finaliza apos a janela de contestacao. Permissionless (qualquer um pode chamar).
     */
    function resolve(
        uint256 disputeId
    ) external validState(disputeId, DisputeState.PROOF_SUBMITTED) {
        Dispute storage dispute = disputes[disputeId];
        if (block.timestamp <= dispute.validationDeadline) revert ValidationDeadlineNotPassed();

        _resolveDispute(disputeId, dispute.proofStatus == ProofStatus.VALID);
    }

    function _resolveDispute(uint256 disputeId, bool claimantWins) internal {
        Dispute storage dispute = disputes[disputeId];
        DisputeState previousState = dispute.state;
        if (
            previousState == DisputeState.CREATED ||
            previousState == DisputeState.FUNDED ||
            previousState == DisputeState.PROOF_SUBMITTED
        ) {
            activeDisputeCount--;
        }
        dispute.state = DisputeState.RESOLVED;

        uint256 total = uint256(dispute.claimantStake) + uint256(dispute.challengerStake);
        address winner = claimantWins ? dispute.claimant : dispute.challenger;

        pendingWithdrawals[disputeId][winner] = total;

        emit DisputeResolved(disputeId, winner, total);
        emit Withdrawable(disputeId, winner, total);
    }

    /**
     * @notice Saca os fundos do vencedor (pull pattern). NAO e bloqueado por pause().
     * @dev CEI + nonReentrant. Se a transferencia falhar, reverte (WithdrawFailed) e a divida
     *      permanece resgatavel (o zeramento e desfeito junto com o revert).
     */
    function withdraw(uint256 disputeId) external nonReentrant {
        Dispute storage dispute = disputes[disputeId];

        if (dispute.claimant == address(0)) revert DisputeDoesNotExist();
        if (dispute.state != DisputeState.RESOLVED && dispute.state != DisputeState.CANCELLED) {
            revert NotWithdrawable();
        }

        uint256 amount = pendingWithdrawals[disputeId][msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        pendingWithdrawals[disputeId][msg.sender] = 0;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert WithdrawFailed();

        emit Withdrawn(disputeId, msg.sender, amount);
    }

    /**
     * @dev Reclamante nao submeteu prova ate o prazo -> perde por nao cumprir o onus da prova.
     *      O desafiante (que duvidou e nao recebeu prova) vence e leva os dois stakes.
     *      Sem isso, reivindicar e abandonar seria gratuito.
     */
    function cancelDispute(
        uint256 disputeId
    ) external validState(disputeId, DisputeState.FUNDED) {
        Dispute storage dispute = disputes[disputeId];
        if (block.timestamp <= dispute.deadline) revert ProofPeriodNotExpired();
        // invariante: validState(FUNDED) garante proofStatus == NONE aqui.

        _resolveDispute(disputeId, false); // claimantWins=false -> desafiante vence (state=RESOLVED no helper)
    }

    function refundIfUnfunded(
        uint256 disputeId
    ) external validState(disputeId, DisputeState.CREATED) {
        Dispute storage dispute = disputes[disputeId];
        if (dispute.claimant == address(0)) revert DisputeDoesNotExist();
        if (block.timestamp < dispute.createdAt + SETUP_PERIOD) {
            revert SetupPeriodNotExpired();
        }
        // invariante: validState(CREATED) garante challengerStake == 0 aqui.

        dispute.state = DisputeState.CANCELLED;
        activeDisputeCount--;

        pendingWithdrawals[disputeId][dispute.claimant] = dispute.claimantStake;
        emit DisputeCancelled(disputeId, msg.sender);
        emit Withdrawable(disputeId, dispute.claimant, dispute.claimantStake);
    }

    // ============ ORACLE / ATTESTATION ============

    // Digest com separacao de dominio + hash dos termos -> evita replay cross-contract/chain e
    // faz a assinatura comprometer o claim economico da disputa, nao apenas o id e o valor final.
    function _recoverAttestation(Attestation calldata a, bytes32 termsHash) internal view returns (address) {
        bytes32 digest = keccak256(
            abi.encode(block.chainid, address(this), a.disputeId, a.subject, termsHash, a.finalAmount, a.observedAt)
        );
        (address signer, ECDSA.RecoverError err, ) = ECDSA.tryRecover(digest.toEthSignedMessageHash(), a.signature);
        if (err != ECDSA.RecoverError.NoError) return address(0);
        return signer;
    }

    /**
     * @dev Conta oraculos DISTINTOS com atestacao valida (disputa/subject/tempo/assinatura).
     *      `quorum` = total distinto; `meetMin` = quantos atestam finalAmount >= minFinal;
     *      `maxObs` = maior observedAt ENTRE OS QUE CUMPREM O PISO (define o frescor da prova).
     *      Em duplicatas do mesmo oraculo, vale a PRIMEIRA atestacao listada.
     */
    function _tallySubmit(
        Attestation[] calldata atts,
        uint256 disputeId,
        address subject,
        uint256 minFinal
    ) internal view returns (uint256 quorum, uint256 meetMin, uint64 maxObs) {
        address[] memory seen = new address[](atts.length);
        uint256 seenLen = 0;
        bytes32 termsHash = _disputeTermsHash(disputes[disputeId]);

        for (uint256 i = 0; i < atts.length; i++) {
            Attestation calldata a = atts[i];
            address signer = _validOracle(a, disputeId, subject, termsHash, seen, seenLen);
            if (signer == address(0)) continue;

            seen[seenLen] = signer;
            seenLen++;
            quorum++;
            if (a.finalAmount >= minFinal) {
                meetMin++;
                if (a.observedAt > maxObs) maxObs = a.observedAt;
            }
        }
    }

    /**
     * @dev Conta oraculos DISTINTOS com atestacao valida MAIS RECENTE (observedAt > afterObs)
     *      que contradiz a prova (finalAmount < minFinal).
     */
    function _tallyChallenge(
        Attestation[] calldata atts,
        uint256 disputeId,
        address subject,
        uint256 minFinal,
        uint64 afterObs,
        uint256 required
    ) internal view returns (uint256 against) {
        address[] memory seen = new address[](atts.length);
        uint256 seenLen = 0;
        bytes32 termsHash = _disputeTermsHash(disputes[disputeId]);

        for (uint256 i = 0; i < atts.length; i++) {
            Attestation calldata a = atts[i];
            if (a.observedAt <= afterObs || a.finalAmount >= minFinal) continue;
            address signer = _validOracle(a, disputeId, subject, termsHash, seen, seenLen);
            if (signer == address(0)) continue;

            seen[seenLen] = signer;
            seenLen++;
            against++;
            if (against >= required) break;
        }
    }

    function _requireAttestationLimit(uint256 provided, uint256 maximum) private pure {
        if (provided > maximum) revert TooManyAttestations(provided, maximum);
    }

    /**
     * @dev Retorna o oraculo se `a` e uma atestacao valida e NAO-VISTA (disputa/subject/tempo/assinatura);
     *      caso contrario address(0). Centraliza o scaffolding comum aos dois tallies.
     */
    function _validOracle(
        Attestation calldata a,
        uint256 disputeId,
        address subject,
        bytes32 termsHash,
        address[] memory seen,
        uint256 seenLen
    ) private view returns (address) {
        if (a.disputeId != disputeId || a.subject != subject) return address(0);
        if (a.observedAt > block.timestamp) return address(0);
        if (block.timestamp - a.observedAt > MAX_ATTESTATION_AGE) return address(0);
        address signer = _recoverAttestation(a, termsHash);
        if (signer == address(0) || !_isDisputeOracle(disputeId, signer)) return address(0);
        for (uint256 i = 0; i < seenLen; i++) {
            if (seen[i] == signer) return address(0);
        }
        return signer;
    }

    function _disputeTermsHash(Dispute storage dispute) private view returns (bytes32) {
        return keccak256(
            abi.encode(
                dispute.claimant,
                dispute.challenger,
                keccak256(bytes(dispute.initialAddress)),
                keccak256(bytes(dispute.finalAddress)),
                dispute.initialAmount,
                dispute.finalAmount,
                dispute.minFinalAmount
            )
        );
    }

    function _requireSupportedAddress(string memory addr) internal pure {
        if (!BitcoinAddress.isSupported(addr)) revert InvalidBitcoinAddress();
    }

    function _ownsAddress(
        uint256 disputeId,
        address claimant,
        BitcoinVerifier.AddressProof calldata proof,
        string memory expectedAddr,
        string memory role
    ) internal view returns (bool) {
        if (keccak256(bytes(proof.btcAddress)) != keccak256(bytes(expectedAddr))) {
            return false;
        }
        if (keccak256(bytes(proof.message)) != keccak256(bytes(_ownershipMessage(disputeId, claimant, role, expectedAddr)))) {
            return false;
        }
        (bool ok, ) = BitcoinVerifier.verifyAddressOwnership(proof);
        return ok;
    }

    function _ownershipMessage(
        uint256 disputeId,
        address claimant,
        string memory role,
        string memory btcAddress
    ) internal view returns (string memory) {
        return string.concat(
            "Bitcoin Proof Dispute\n",
            "chainId:", block.chainid.toString(), "\n",
            "contract:", Strings.toHexString(address(this)), "\n",
            "disputeId:", disputeId.toString(), "\n",
            "claimant:", Strings.toHexString(claimant), "\n",
            "role:", role, "\n",
            "btcAddress:", btcAddress
        );
    }

    // ============ VIEW FUNCTIONS ============

    function getDispute(uint256 disputeId) external view returns (Dispute memory) {
        return disputes[disputeId];
    }

    function getDisputeOracleConfig(
        uint256 disputeId
    ) external view returns (uint256 count, uint256 required) {
        if (disputes[disputeId].claimant == address(0)) revert DisputeDoesNotExist();
        OracleSnapshot storage snapshot = oracleSnapshots[disputeId];
        return (snapshot.oracleCount, snapshot.requiredAttestations);
    }

    function isAuthorizedOracleForDispute(uint256 disputeId, address oracle) external view returns (bool) {
        if (disputes[disputeId].claimant == address(0)) revert DisputeDoesNotExist();
        return _isDisputeOracle(disputeId, oracle);
    }

    function _isDisputeOracle(uint256 disputeId, address oracle) private view returns (bool) {
        uint16 identity = oracleIdentity[oracle];
        if (identity == 0) return false;
        uint256 bit = uint256(1) << (uint256(identity) - 1);
        return oracleSnapshots[disputeId].bitmap & bit != 0;
    }

    function _snapshotOracleConfig(uint256 disputeId) private {
        oracleSnapshots[disputeId] = OracleSnapshot({
            bitmap: activeOracleBitmap,
            oracleCount: uint16(oracleCount),
            requiredAttestations: uint16(requiredAttestations)
        });
    }

    function getUserDisputeCount(address user) external view returns (uint256) {
        return userDisputes[user].length;
    }

    function getUserDisputes(
        address user,
        uint256 offset,
        uint256 limit
    ) external view returns (uint256[] memory page) {
        if (limit > MAX_USER_DISPUTE_PAGE_SIZE) {
            revert PageSizeTooLarge(limit, MAX_USER_DISPUTE_PAGE_SIZE);
        }

        uint256 length = userDisputes[user].length;
        if (limit == 0 || offset >= length) return new uint256[](0);

        uint256 end = offset + limit;
        if (end > length) end = length;
        page = new uint256[](end - offset);

        for (uint256 i; i < page.length; i++) {
            page[i] = userDisputes[user][offset + i];
        }
    }

    function getWithdrawable(uint256 disputeId, address user) external view returns (uint256) {
        return pendingWithdrawals[disputeId][user];
    }

    function ownershipMessage(uint256 disputeId, bool initial) external view returns (string memory) {
        Dispute storage dispute = disputes[disputeId];
        if (dispute.claimant == address(0)) revert DisputeDoesNotExist();
        return _ownershipMessage(
            disputeId,
            dispute.claimant,
            initial ? "initial" : "final",
            initial ? dispute.initialAddress : dispute.finalAddress
        );
    }

    // ============ ADMIN FUNCTIONS ============
    // Conjunto de oraculos + quorum = o TRUST BOUNDARY do sistema (quem atesta os fatos do Bitcoin).

    /// @notice Autoriza um oraculo a assinar atestacoes de valor final.
    function addOracle(address newOracle) external onlyOwner {
        if (newOracle == address(0) || isOracle[newOracle]) revert InvalidOracle();

        uint16 identity = oracleIdentity[newOracle];
        if (identity == 0) {
            if (lastOracleIdentity >= MAX_ORACLE_IDENTITIES) revert OracleIdentityLimitReached();
            identity = ++lastOracleIdentity;
            oracleIdentity[newOracle] = identity;
        }

        isOracle[newOracle] = true;
        activeOracleBitmap |= uint256(1) << (uint256(identity) - 1);
        oracleCount++;
        emit OracleAdded(newOracle);
    }

    /// @notice Revoga um oraculo. Reverte se isso deixaria o conjunto abaixo do quorum.
    function removeOracle(address oracleToRemove) external onlyOwner {
        if (!isOracle[oracleToRemove]) revert InvalidOracle();
        // Nao deixa o conjunto abaixo do quorum exigido.
        if (oracleCount - 1 < requiredAttestations) revert InvalidThreshold();
        isOracle[oracleToRemove] = false;
        uint16 identity = oracleIdentity[oracleToRemove];
        activeOracleBitmap &= ~(uint256(1) << (uint256(identity) - 1));
        oracleCount--;
        emit OracleRemoved(oracleToRemove);
    }

    /// @notice Define o quorum M (1 <= M <= oracleCount) de atestacoes distintas exigidas.
    function setRequiredAttestations(uint256 required) external onlyOwner {
        if (required == 0 || required > oracleCount) revert InvalidThreshold();
        requiredAttestations = required;
        emit RequiredAttestationsUpdated(required);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ============ RECEIVE ============

    receive() external payable {
        revert DirectDepositNotAllowed();
    }
}
