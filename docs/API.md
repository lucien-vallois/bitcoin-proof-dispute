# API Reference - DisputeResolver

Referência completa da API do contrato `DisputeResolver`.

## Contrato: DisputeResolver

### Estado

```solidity
enum DisputeState {
    CREATED,          // 0: Disputa criada (aguardando stake do desafiante)
    FUNDED,           // 1: Ambos depositaram
    PROOF_SUBMITTED,  // 2: Prova submetida (janela de contestacao aberta)
    RESOLVED,         // 3: Resolvida
    CANCELLED         // 4: Cancelada
}

enum ProofStatus {
    NONE,     // 0: Nenhuma prova
    VALID,    // 1: Valida
    INVALID   // 2: Invalida
}
```

### Construtor

O construtor define `msg.sender` como owner e primeiro oraculo, com quorum inicial 1-de-1. Esse
bootstrap serve ao ambiente local; uma operacao real precisaria configurar um conjunto independente
de oraculos e governanca de chaves antes de aceitar disputas.

---

## Funções Principais

### `createDispute`

Cria uma nova disputa.

```solidity
function createDispute(
    address challenger,
    string memory initialAddress,
    string memory finalAddress,
    uint256 initialAmount,
    uint256 finalAmount,
    uint256 minFinalAmount
) external payable
```

**Parâmetros:**
- `challenger`: Endereço do desafiante (Pessoa B)
- `initialAddress`: Endereço Bitcoin inicial (onde havia 3 BTC)
- `finalAddress`: Endereço Bitcoin final (onde possui 200 BTC)
- `initialAmount`: Valor inicial em satoshis (ex: 300000000 para 3 BTC)
- `finalAmount`: Valor final em satoshis (ex: 20000000000 para 200 BTC)
- `minFinalAmount`: Piso aceito em satoshis (slippage). `initialAmount < minFinalAmount <= finalAmount`; a tolerância `finalAmount - minFinalAmount` não pode exceder `MAX_TOLERANCE_BPS` (10%) do `finalAmount`.

**Valor:** Deve enviar a moeda nativa da rede como garantia (ex: `{ value: ethers.parseEther("10") }`). O stake deve caber em `uint128`.

**Emite:**
- `DisputeCreated(uint256 disputeId, address claimant, address challenger, uint256 claimantStake, uint256 challengerStake)` — `challengerStake` é emitido como `0` (o desafiante deposita depois).

**Reverte com (custom errors):**
- `InvalidChallenger()` se `challenger == address(0)`
- `CannotChallengeYourself()` se `challenger == msg.sender`
- `StakeMustBeGreaterThanZero()` se `msg.value == 0`
- `InvalidAmount()` se o stake exceder `uint128`, `initialAmount == 0`, `finalAmount <= initialAmount`, `finalAmount > type(uint64).max`, ou `minFinalAmount <= initialAmount || minFinalAmount > finalAmount`
- `InvalidBitcoinAddress()` se algum endereço não for P2WPKH/P2PKH/P2SH-P2WPKH suportado
- `IdenticalAddresses()` se `initialAddress == finalAddress`
- `InsufficientTolerance(provided, minimum)` se a tolerância exceder 10% do `finalAmount`

**Exemplo:**
```javascript
await disputeResolver.createDispute(
  challengerAddress,
  "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
  "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
  ethers.parseUnits("3", 8),   // 3 BTC (initialAmount)
  ethers.parseUnits("200", 8), // 200 BTC (finalAmount)
  ethers.parseUnits("190", 8), // 190 BTC (minFinalAmount, slippage <= 10%)
  { value: ethers.parseEther("10") }
);
```

---

### `depositChallengerStake`

Deposita garantia do desafiante.

```solidity
function depositChallengerStake(uint256 disputeId) external payable
```

**Parâmetros:**
- `disputeId`: ID da disputa

**Valor:** Deve enviar exatamente a mesma moeda nativa depositada pelo reclamante (`claimantStake`). O stake deve caber em `uint128`.

**Emite:**
- `StakeDeposited(uint256 disputeId, address depositor, uint256 amount)`

**Reverte com (custom errors):**
- `InvalidState(current, required)` se o estado não for `CREATED`
- `NotChallenger()` se `msg.sender != challenger`
- `FundingPeriodExpired()` se `block.timestamp >= createdAt + SETUP_PERIOD`
- `StakeMustBeGreaterThanZero()` se `msg.value == 0`
- `StakeMismatch(expected, provided)` se `msg.value != claimantStake`
- `InvalidAmount()` se o stake exceder `uint128`

**Efeitos:**
- Atualiza estado para `FUNDED`
- Define `deadline = block.timestamp + SETUP_PERIOD + PROOF_PERIOD`
- Mantém `activeDisputeCount` ativo até resolução/cancelamento; a disputa já conta desde `CREATED`

---

### `submitProof`

Submete a prova de posse das chaves + a atestação do oráculo sobre o valor final.
NÃO resolve sincronamente quando válido: abre a janela de contestação (C3).
Não é bloqueada por `pause()`, para impedir censura/admin lock durante uma disputa já financiada.

```solidity
function submitProof(
    uint256 disputeId,
    BitcoinVerifier.AddressProof calldata initialProof,
    BitcoinVerifier.AddressProof calldata finalProof,
    Attestation[] calldata attestations
) external
```

**Estruturas:**

```solidity
struct AddressProof {
    string btcAddress;   // endereco Bitcoin (bc1q... / 1... / 3...)
    string message;      // deve ser exatamente ownershipMessage(disputeId, initial/final)
    bytes signature;     // assinatura Bitcoin compacta (65 bytes: header || r || s)
    bytes32 pubKeyX;     // chave pública secp256k1 (X)
    bytes32 pubKeyY;     // chave pública secp256k1 (Y)
}
// Posse REAL (C1): o contrato exige a mensagem canonica da disputa, decodifica o endereco
// (P2WPKH/P2PKH/P2SH-P2WPKH) -> hash160, exige binding chave->endereco, e verifica
// que a assinatura Bitcoin Signed Message foi feita por essa chave.

struct Attestation {
    uint256 disputeId;
    address subject;     // reclamante
    uint256 finalAmount; // satoshis observados no endereço final
    uint64 observedAt;   // timestamp da observação
    bytes signature;     // assinatura do oráculo (EIP-191)
}
```

A assinatura EIP-191 do oráculo cobre `chainId`, contrato, `disputeId`, `subject`, hash dos termos
on-chain da disputa (`claimant`, `challenger`, endereços e valores) e a observação
(`finalAmount`, `observedAt`).

**Reverte com (custom errors):**
- `InvalidState(current, required)` se o estado não for `FUNDED`
- `OnlyClaimantCanSubmitProof()` se `msg.sender != claimant`
- `ProofDeadlinePassed()` se `block.timestamp > deadline`
- Atestacoes com `observedAt > block.timestamp` ou com idade maior que
  `MAX_ATTESTATION_AGE` nao contam para quorum.
- `InvalidAttestation()` se não houver o quórum salvo na disputa de atestações de oráculos distintos do snapshot

> Mensagem de posse não-canônica, endereço divergente ou assinatura Bitcoin inválida não revertem:
> a prova entra como `proofStatus = INVALID` e o desafiante vence.

**Efeitos (assíncrono — NÃO resolve sincronamente quando válido):**
- Sempre passa o estado para `PROOF_SUBMITTED` e define `validationDeadline = block.timestamp + VALIDATION_PERIOD`; guarda `proofObservedAt` (maior `observedAt` entre as atestações que cumprem o piso)
- `proofStatus = VALID` se a posse dos dois endereços é válida E o quórum salvo na disputa atesta `finalAmount >= minFinalAmount`; senão `INVALID`
- VALID → permanece em `PROOF_SUBMITTED`; abre a janela de contestação (`VALIDATION_PERIOD`). A resolução ocorre depois, via `challengeProof()` ou `resolve()`
- INVALID → resolve de imediato (desafiante vence) e estado vai para `RESOLVED`

---

### `challengeProof`

Desafiante contesta com uma atestação do oráculo MAIS RECENTE que contradiz a prova.

```solidity
function challengeProof(uint256 disputeId, Attestation[] calldata counterAttestations) external
```

**Reverte com (custom errors):**
- `InvalidState(current, required)` se o estado não for `PROOF_SUBMITTED`
- `NotChallenger()` se `msg.sender != challenger`
- `ChallengeAlreadySubmitted()` se já contestado
- `ValidationDeadlinePassed()` se `block.timestamp > validationDeadline`
- Contra-atestacoes futuras ou mais antigas que `MAX_ATTESTATION_AGE` sao ignoradas no tally.
- `ChallengeFailed()` se não houver um QUÓRUM de atestações com `observedAt > proofObservedAt` E `finalAmount < minFinalAmount`

**Efeitos:**
- Marca contestado, `proofStatus = INVALID`, estado `RESOLVED`, resolve (desafiante vence)

---

### `resolve`

Finaliza a disputa após a janela de contestação (qualquer um pode chamar).

```solidity
function resolve(uint256 disputeId) external
```

**Reverte com (custom errors):**
- `InvalidState(current, required)` se o estado não for `PROOF_SUBMITTED`
- `ValidationDeadlineNotPassed()` se `block.timestamp <= validationDeadline`

**Efeitos:**
- Estado `RESOLVED`. `proofStatus == VALID` → reclamante vence; senão → desafiante vence
- Pagamento é pull-based: o vencedor saca com `withdraw(disputeId)`

---

### `withdraw`

Saca o valor a que o chamador tem direito (pull-payment). Resolver/cancelar apenas creditam
`pendingWithdrawals`; os fundos são retirados aqui. Não é bloqueado por `pause()`.

```solidity
function withdraw(uint256 disputeId) external nonReentrant
```

**Parâmetros:**
- `disputeId`: ID da disputa

**Reverte com (custom errors):**
- `DisputeDoesNotExist()` se a disputa não existe
- `NotWithdrawable()` se o estado não for `RESOLVED` nem `CANCELLED`
- `NothingToWithdraw()` se o saldo a sacar for `0`
- `WithdrawFailed()` se a transferência da moeda nativa falhar

---

### `cancelDispute`

Reclamante não submeteu prova até o `deadline` -> perde por não cumprir o ônus da prova.
Permissionless (qualquer um pode chamar).

```solidity
function cancelDispute(uint256 disputeId) external
```

**Parâmetros:**
- `disputeId`: ID da disputa

**Emite:**
- `DisputeResolved(uint256 disputeId, address winner, uint256 totalPayout)`
- `Withdrawable(uint256 disputeId, address recipient, uint256 amount)`

**Reverte com (custom errors):**
- `InvalidState(current, required)` se o estado não for `FUNDED`
- `ProofPeriodNotExpired()` se `block.timestamp <= deadline`

**Efeitos:**
- Estado `RESOLVED`. O **desafiante vence e leva os dois stakes** (saque via `withdraw`) — não é um reembolso a ambos. Isto evita que reivindicar e abandonar seja gratuito.

---

### `refundIfUnfunded`

Depois do prazo, qualquer endereço pode encerrar uma disputa que o desafiante não financiou. O
crédito é sempre destinado ao reclamante; o chamador não consegue redirecioná-lo.

```solidity
function refundIfUnfunded(uint256 disputeId) external
```

**Parâmetros:**
- `disputeId`: ID da disputa

**Emite:**
- `DisputeCancelled(uint256 disputeId, address canceller)`
- `Withdrawable(uint256 disputeId, address recipient, uint256 amount)`

**Reverte com (custom errors):**
- `InvalidState(current, required)` se o estado não for `CREATED`
- `SetupPeriodNotExpired()` se `block.timestamp < createdAt + SETUP_PERIOD`
- `DisputeDoesNotExist()` se o ID não existir

**Efeitos:**
- Estado `CANCELLED`. Credita o stake do reclamante em `pendingWithdrawals` (saque via `withdraw`)

---

## Funções de Visualização

### `getDispute`

Retorna informações completas da disputa.

```solidity
function getDispute(uint256 disputeId) external view returns (Dispute memory)
```

**Parâmetros:**
- `disputeId`: ID da disputa

**Retorna:**
```solidity
struct Dispute {
    address claimant;
    address challenger;
    uint128 claimantStake;
    uint128 challengerStake;
    uint64 createdAt;
    uint64 deadline;
    uint64 validationDeadline;
    uint64 proofObservedAt;       // maior observedAt entre as atestacoes que cumprem o piso
    uint64 initialAmount;
    uint64 finalAmount;           // esperado (definido na criacao)
    uint64 minFinalAmount;        // piso aceito (slippage)
    DisputeState state;
    ProofStatus proofStatus;
    bool proofChallenged;
    string initialAddress;
    string finalAddress;
}
```

> Nota: as provas de posse (`AddressProof`) e as atestações são verificadas e **descartadas**
> (verify-and-discard) — não ficam persistidas no struct. Por isso não há `attestedFinalAmount`,
> `initialProof` nem `finalProof` no storage.

---

### `getUserDisputeCount` / `getUserDisputes`

Retorna a quantidade e uma página limitada dos IDs de disputas do usuário.

```solidity
function getUserDisputeCount(address user) external view returns (uint256)
function getUserDisputes(
    address user,
    uint256 offset,
    uint256 limit
) external view returns (uint256[] memory page)
```

**Parâmetros:**
- `user`: Endereço do usuário
- `offset`: Índice inicial da página
- `limit`: Quantidade máxima solicitada; deve ser `<= MAX_USER_DISPUTE_PAGE_SIZE` (50)

**Retorna:**
- Contagem total ou página de IDs. Limite zero e offset fora da faixa retornam um array vazio.

---

### `getWithdrawable`

Retorna o valor (em wei) que `user` pode sacar nessa disputa via `withdraw`.

```solidity
function getWithdrawable(uint256 disputeId, address user) external view returns (uint256)
```

---

### `ownershipMessage`

Retorna a mensagem canônica que deve ser assinada pela carteira Bitcoin para a disputa.

```solidity
function ownershipMessage(uint256 disputeId, bool initial) external view returns (string memory)
```

**Parâmetros:**
- `disputeId`: ID da disputa
- `initial`: `true` para o endereço inicial; `false` para o endereço final

**Formato retornado:**
```text
Bitcoin Proof Dispute
chainId:<chain id>
contract:<endereco do contrato>
disputeId:<id>
claimant:<endereco Ethereum do reclamante>
role:<initial|final>
btcAddress:<endereco Bitcoin esperado>
```

**Reverte com:**
- `DisputeDoesNotExist()` se a disputa não existe

---

### `disputeCounter`

Contador global de disputas.

```solidity
uint256 public disputeCounter
```

### `activeDisputeCount`

Quantidade de disputas não terminais (`CREATED`, `FUNDED` ou `PROOF_SUBMITTED`), exposta como
métrica operacional. Mudanças administrativas são isoladas das disputas abertas pelos snapshots.

```solidity
uint256 public activeDisputeCount
```

---

## Funções Administrativas

### `pause`

Pausa o contrato (apenas owner).

```solidity
function pause() external onlyOwner
```

### `unpause`

Despausa o contrato (apenas owner).

```solidity
function unpause() external onlyOwner
```

### `addOracle` / `removeOracle`

Gerencia o conjunto atual de oráculos autorizados (apenas owner). `removeOracle` não deixa o
conjunto abaixo de `requiredAttestations`. Cada disputa salva um snapshot imutável do conjunto e
do quórum no momento da criação; portanto a rotação não altera disputas em andamento.

```solidity
function addOracle(address newOracle) external onlyOwner
function removeOracle(address oracleToRemove) external onlyOwner
```

### `setRequiredAttestations`

Define o quórum M (1..oracleCount) para novas disputas (apenas owner). Disputas existentes usam o
quórum salvo no próprio snapshot.

```solidity
function setRequiredAttestations(uint256 required) external onlyOwner
```

### Views de oráculo

```solidity
mapping(address => bool) public isOracle
uint256 public oracleCount
uint256 public requiredAttestations
function getDisputeOracleConfig(uint256 disputeId) external view returns (uint256 count, uint256 required)
function isAuthorizedOracleForDispute(uint256 disputeId, address oracle) external view returns (bool)
```

> Nota: o saque dos participantes (`withdraw`) NAO e bloqueado por `pause()`, entao
> pausar nunca prende os fundos dos usuarios. Nao existe funcao de saque administrativo
> (`emergencyWithdraw` foi removida por permitir que o owner drenasse fundos de terceiros).

---

## Eventos

### `DisputeCreated`

```solidity
event DisputeCreated(
    uint256 indexed disputeId,
    address indexed claimant,
    address indexed challenger,
    uint256 claimantStake,
    uint256 challengerStake
);
```

### `StakeDeposited`

```solidity
event StakeDeposited(
    uint256 indexed disputeId,
    address indexed depositor,
    uint256 amount
);
```

### `ProofSubmitted`

```solidity
event ProofSubmitted(
    uint256 indexed disputeId,
    address indexed submitter
);
```

### `ProofChallenged`

```solidity
event ProofChallenged(
    uint256 indexed disputeId,
    address indexed challenger
);
```

### `DisputeResolved`

```solidity
event DisputeResolved(
    uint256 indexed disputeId,
    address indexed winner,
    uint256 totalPayout
);
```

### `DisputeCancelled`

```solidity
event DisputeCancelled(
    uint256 indexed disputeId,
    address indexed canceller
);
```

### `Withdrawable`

Emitido quando um valor fica disponível para saque (após resolução/cancelamento).

```solidity
event Withdrawable(
    uint256 indexed disputeId,
    address indexed recipient,
    uint256 amount
);
```

### Eventos de oráculo

```solidity
event OracleAdded(address indexed oracle);
event OracleRemoved(address indexed oracle);
event RequiredAttestationsUpdated(uint256 required);
```

---

## Constantes

```solidity
uint256 public constant SETUP_PERIOD = 3 days;
uint256 public constant PROOF_PERIOD = 7 days;
uint256 public constant VALIDATION_PERIOD = 1 days;
uint256 public constant MAX_ATTESTATION_AGE = 1 days;
uint256 public constant MAX_TOLERANCE_BPS = 1000;
```

---

## Tratamento de Erros

O contrato NÃO usa `require()` com strings — usa **custom errors** (Solidity `error`), mais baratos
em gas e tipados. Todos estão declarados em `DisputeResolver`. Em ethers v6 chegam em
`error.revert?.name` / `error.revert?.args`. Lista completa:

| Custom error | Quando |
|---|---|
| `InvalidChallenger()` | `challenger == address(0)` |
| `CannotChallengeYourself()` | `challenger == msg.sender` |
| `StakeMustBeGreaterThanZero()` | `msg.value == 0` |
| `StakeMismatch(uint256 expected, uint256 provided)` | stake do desafiante diferente de `claimantStake` |
| `InvalidAmount()` | valores inválidos (stake > uint128, `initialAmount == 0`, `finalAmount <= initialAmount`, `finalAmount > uint64`, `minFinalAmount` fora de `(initialAmount, finalAmount]`) |
| `InvalidState(uint8 current, uint8 required)` | disputa no estado errado para a operação |
| `NotParticipant()` | chamador não é reclamante nem desafiante |
| `NotChallenger()` | chamador não é o desafiante |
| `OnlyClaimantCanSubmitProof()` | apenas o reclamante submete prova |
| `ProofDeadlinePassed()` | `block.timestamp > deadline` ao submeter |
| `FundingPeriodExpired()` | desafiante tentou financiar depois do `SETUP_PERIOD` |
| `ValidationDeadlinePassed()` | janela de contestação já fechou |
| `ValidationDeadlineNotPassed()` | `resolve()` chamado antes de fechar a janela |
| `ProofPeriodNotExpired()` | `cancelDispute()` antes do `deadline` |
| `SetupPeriodNotExpired()` | `refundIfUnfunded()` antes do `SETUP_PERIOD` |
| `InsufficientTolerance(uint256 provided, uint256 minimum)` | slippage > `MAX_TOLERANCE_BPS` (10%) |
| `ChallengeAlreadySubmitted()` | já houve contestação |
| `InvalidAttestation()` | sem quórum de oráculos distintos no `submitProof` |
| `TooManyAttestations(uint256 provided, uint256 maximum)` | array de atestações maior que o número de oráculos salvo na disputa |
| `ChallengeFailed()` | sem quórum de contra-atestações mais recentes |
| `InvalidOracle()` | oráculo inválido/duplicado em `addOracle`/`removeOracle` |
| `InvalidThreshold()` | quórum `== 0`, `> oracleCount`, ou deixaria o conjunto abaixo do quórum |
| `OracleIdentityLimitReached()` | tentativa de cadastrar mais de 256 identidades de oráculo distintas ao longo da vida do contrato |
| `PageSizeTooLarge(uint256 provided, uint256 maximum)` | página de disputas solicitada acima do limite 50 |
| `InvalidBitcoinAddress()` | endereço não é P2WPKH/P2PKH/P2SH-P2WPKH suportado |
| `IdenticalAddresses()` | `initialAddress == finalAddress` |
| `NotWithdrawable()` | `withdraw` chamado antes de `RESOLVED`/`CANCELLED` |
| `WithdrawFailed()` | transferência da moeda nativa falhou em `withdraw` |
| `DisputeDoesNotExist()` | disputa inexistente em `withdraw` |
| `NothingToWithdraw()` | nada a sacar |
| `DirectDepositNotAllowed()` | envio direto da moeda nativa ao contrato (`receive`) |

---

## Sequencia de Chamadas

### Criacao, Prova e Resolucao Assincrona de Disputa

O trecho abaixo e pseudocodigo de integracao: pressupoe contrato, signers, provas e atestacoes ja
inicializados. Para uma referencia executavel, consulte `test/integration/DisputeFlow.e2e.test.js`.

```javascript
// 1. Criar disputa
const tx1 = await disputeResolver.connect(claimant).createDispute(
  challenger.address,
  initialAddress, // bc1q... / 1... / 3... suportado
  finalAddress,
  ethers.parseUnits("3", 8),
  ethers.parseUnits("200", 8),
  ethers.parseUnits("190", 8), // minFinalAmount (slippage, > 0)
  { value: ethers.parseEther("10") }
);
await tx1.wait();

// 2. Desafiante deposita
const tx2 = await disputeResolver.connect(challenger).depositChallengerStake(
  1, // disputeId
  { value: ethers.parseEther("10") } // exatamente o claimantStake
);
await tx2.wait();

// 3. Mensagens Bitcoin a assinar; copie exatamente estes textos para a carteira Bitcoin
const initialMessage = await disputeResolver.ownershipMessage(1, true);
const finalMessage = await disputeResolver.ownershipMessage(1, false);

// 4. Reclamante submete prova (NAO resolve sincronamente quando valido — abre a janela)
const tx3 = await disputeResolver.connect(claimant).submitProof(
  1,
  initialProof,   // { btcAddress, message: initialMessage, signature, pubKeyX, pubKeyY }
  finalProof,     // { btcAddress, message: finalMessage, signature, pubKeyX, pubKeyY }
  attestations    // ARRAY: quorum de atestacoes de oraculos distintos
);
await tx3.wait();

// 5. Prova valida -> estado PROOF_SUBMITTED, janela de contestacao aberta
let dispute = await disputeResolver.getDispute(1);
console.log("Estado:", dispute.state);        // 2 = PROOF_SUBMITTED
console.log("Status da Prova:", dispute.proofStatus); // 1 = VALID (ou 2 = INVALID)

// 6a. (Opcional) Desafiante contesta com contra-atestacoes MAIS RECENTES dentro da janela
// await disputeResolver.connect(challenger).challengeProof(1, [counterAttestation]);

// 6b. Apos a janela (VALIDATION_PERIOD), qualquer um finaliza
await disputeResolver.resolve(1); // só após block.timestamp > validationDeadline

// 7. Resolvida -> vencedor saca (pull-payment)
dispute = await disputeResolver.getDispute(1);
console.log("Estado:", dispute.state); // 3 = RESOLVED
await disputeResolver.connect(claimant).withdraw(1);
```

---

## Notas Importantes

1. **Valores em Satoshis**: Valores Bitcoin devem estar em satoshis (1 BTC = 100000000 satoshis)
2. **Timestamps**: Usar Unix timestamp (segundos desde 1970)
3. **Assinaturas**: Formato Bitcoin Signed Message, sempre sobre a mensagem retornada por `ownershipMessage`
4. **Gas**: Operacoes complexas podem consumir bastante gas na moeda nativa da rede
5. **Deadlines**: Respeite os prazos ou fundos podem ser perdidos
6. **Fluxo assíncrono**: `submitProof` abre a janela de contestação; a resolução vem depois via `challengeProof()`/`resolve()`. O pagamento é pull-based (`withdraw`)

---

## Segurança

- Pagamento pull-based; `withdraw` protegido por `nonReentrant` (checks-effects-interactions)
- Custom errors em vez de strings; estados validados antes de cada transição
- Separação de domínio nas assinaturas Bitcoin (`ownershipMessage`) contra replay entre disputas/contratos/redes
- Separação de domínio nas atestações (chainId + address(this) + termos da disputa) contra replay cross-chain/contract e ambiguidade de claim
- Prazos on-chain com transicoes acionadas por `refundIfUnfunded`, `cancelDispute` e `resolve`; `withdraw` e `submitProof` de disputas financiadas não são bloqueados por `pause()`
- Cada disputa fixa seu conjunto/quórum de oráculos na criação; rotações posteriores só afetam novas disputas
- Eventos para auditoria completa

Para mais detalhes sobre a arquitetura, veja [ARCHITECTURE.md](./ARCHITECTURE.md)
