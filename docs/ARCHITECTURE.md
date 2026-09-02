<!-- Data: 2026-09-02 | Descricao: Arquitetura tecnica local com testnet opcional -->
# Arquitetura do Sistema

## Visao Geral

O sistema de resolucao de disputas sobre prova de lucro Bitcoin e construido com arquitetura
modular, focada em seguranca, transparencia e limites de confianca explicitos.

## Componentes Principais

### 1. DisputeResolver.sol

**Responsabilidades:**
- Gerencia escrow de fundos dos participantes
- Controla maquina de estados da disputa
- Coordena verificacao on-chain de posse Bitcoin e quorum de atestacoes
- Executa resolucao e distribuicao de fundos

**Estados da Disputa** (enum `DisputeState`, 5 valores):
```
CREATED(0) -> FUNDED(1) -> PROOF_SUBMITTED(2) --(apos a janela)--> RESOLVED(3)
    |                              |
    v                              +-- challengeProof() -> RESOLVED(3)
CANCELLED(4) / RESOLVED            (prova INVALID resolve na hora)
```

**Fluxo de Estados:**

1. **CREATED (0)**: Disputa criada, aguardando deposito do desafiante
2. **FUNDED (1)**: Ambos depositaram, aguardando provas
3. **PROOF_SUBMITTED (2)**: Reclamante submeteu provas; abre a janela `VALIDATION_PERIOD` para
   contestacao. Prova INVALID resolve na hora; VALID aguarda `resolve()` ou `challengeProof()`.
4. **RESOLVED (3)**: Disputa resolvida, fundos disponiveis via `withdraw` (pull pattern)
5. **CANCELLED (4)**: `refundIfUnfunded` (desafiante nunca depositou) — reclamante reembolsado

### 2. BitcoinVerifier.sol

**Responsabilidades:**
- Prova REAL de posse de endereco P2WPKH/P2PKH/P2SH-P2WPKH: liga assinatura -> chave -> hash160 -> endereco.

**Funcoes Principais:**

- `verifyAddressOwnership()`: retorna `(isValid, hash160)`. Decodifica o endereco suportado
  (bech32 ou Base58Check), exige que a chave publica gere aquele endereco e verifica a assinatura
  "Bitcoin Signed Message" (double-SHA256) com `ecrecover` casando o pubkey fornecido. Nao reverte.

> Os fatos do Bitcoin (saldos/transacoes) NAO sao verificados aqui: sao atestados por um
> QUORUM de oraculos (M-de-N: `isOracle`/`requiredAttestations` no DisputeResolver), o trust
> boundary explicito do sistema. As antigas funcoes de "verificacao" de historico/SPV foram
> removidas por serem forjaveis (self-reported), assim como a lib orfa `MerkleProof`. A `Base58`
> foi reescrita (Base58Check com checksum) e e usada para enderecos P2PKH/P2SH.

### 3. Bibliotecas (Libraries)

#### Bech32.sol
- Decodifica enderecos P2WPKH (bech32, BIP173) -> hash160 (witness program)
- Verifica o checksum bech32; aceita apenas hrp "bc" e witness version 0
- Validada contra o vetor canonico do BIP173

#### Base58.sol / BitcoinAddress.sol
- Decodifica Base58Check com checksum para P2PKH (`1...`) e P2SH-P2WPKH (`3...`)
- Encaminha a verificacao por tipo de endereco; P2TR (`bc1p...`) fica fora do escopo

#### BitcoinSignature.sol
- Hash real "Bitcoin Signed Message": double-SHA256(prefixo + varint(len) + mensagem)
- Verifica a assinatura compacta (65 bytes) via `ecrecover`, casando o pubkey fornecido
- Deriva hash160 = RIPEMD160(SHA256(pubkey comprimido)) usando os precompiles 0x02/0x03

## Fluxo de Dados

```
+-----------------------------------------------------+
|  Reclamante (Pessoa A)                              |
|  - Assina posse dos enderecos (chave + assinatura)  |
|  - Obtem um quorum de atestacoes do oraculo         |
+----------------+------------------------------------+
                 |
                 | submitProof(initialProof, finalProof, [attestations])
                 v
+-----------------------------------------------------+
|  DisputeResolver                                     |
|  - Verifica posse (via BitcoinVerifier)             |
|  - Verifica quorum de oraculos (M-de-N)             |
|  - Abre janela de contestacao (NAO resolve ja)      |
+----------------+------------------------------------+
                 |
                 | verifyAddressOwnership()
                 v
+-----------------------------------------------------+
|  BitcoinVerifier + Bech32                            |
|  - Decodifica endereco suportado -> hash160         |
|  - chave publica gera o endereco reivindicado       |
|  - Assinatura "Bitcoin Signed Message" da chave     |
+----------------+------------------------------------+
                 |
                 | apos a janela: resolve() / challengeProof()
                 v
+-----------------------------------------------------+
|  DisputeResolver                                     |
|  - Valido e nao contestado -> claimant vence        |
|  - Invalido ou contestado   -> challenger vence     |
|  - Saque via pull pattern (withdraw)                |
+-----------------------------------------------------+
```

## Estrutura de Provas

### AddressProof (posse real P2WPKH/P2PKH/P2SH-P2WPKH)

```solidity
struct AddressProof {
    string btcAddress;   // Endereco Bitcoin (bc1q... / 1... / 3...)
    string message;      // Mensagem canonica ownershipMessage(...)
    bytes signature;     // Assinatura Bitcoin compacta (65 bytes: header || r || s)
    bytes32 pubKeyX;     // Chave publica secp256k1 (X)
    bytes32 pubKeyY;     // Chave publica secp256k1 (Y)
}
```

### Attestation (fato Bitcoin atestado pelo oraculo)

```solidity
struct Attestation {
    uint256 disputeId;
    address subject;     // reclamante
    uint256 finalAmount; // satoshis observados no endereco final
    uint64 observedAt;   // timestamp da observacao
    bytes signature;     // assinatura do oraculo (EIP-191)
}
```

`submitProof` recebe `(initialProof, finalProof, Attestation[] attestations)` e exige um
quorum (`requiredAttestations`) de oraculos DISTINTOS.

## Validacao da Posse (real, on-chain)

1. **Mensagem canonica:** `DisputeResolver` exige que `message == ownershipMessage(disputeId, initial/final)`.
2. **Hash da mensagem (Bitcoin real):** `dSHA256("\x18Bitcoin Signed Message:\n" + varint(len) + message)`
3. **Recuperacao da chave:** `ecrecover(msgHash, v, r, s)` (testa v=27/28) deve casar com
   `keccak256(pubKeyX || pubKeyY)[12:]` — prova que a assinatura e da chave informada.
4. **hash160:** `RIPEMD160(SHA256(compressed(pubKey)))`; para P2PKH legado tambem calcula a pubkey nao comprimida.
5. **Endereco:** confere o `btcAddress` contra a chave, por tipo:
   - **P2WPKH** (`bc1q...`, bech32): witness program == hash160(pubkey)
   - **P2PKH** (`1...`, Base58 v0x00): payload == hash160(pubkey comprimida ou nao comprimida)
   - **P2SH-P2WPKH** (`3...`, Base58 v0x05): payload == hash160(0x0014 || hash160(pubkey))

Resultado: a posse so e valida se a assinatura for da chave E essa chave gerar o endereco
reivindicado. Reivindicar um endereco sem a chave privada e impossivel.
P2TR (`bc1p...`, taproot/Schnorr) NAO e suportado (fora do alcance do `ecrecover`).

### Separacao de dominio

As assinaturas Bitcoin usam a mensagem canonica `ownershipMessage`, que inclui `block.chainid`,
`address(this)`, `disputeId`, reclamante, papel (`initial`/`final`) e endereco Bitcoin. O digest
da atestacao do oraculo tambem inclui `block.chainid` e `address(this)`. Isso impede replay entre
disputas, contratos e redes.

## Seguranca

### Protecoes Implementadas

1. **ReentrancyGuard**
   - Previne ataques de reentrancia em funcoes que transferem fundos

2. **Pausable**
   - Permite pausar criacao/funding em emergencias
   - Nao bloqueia `submitProof` de disputa financiada nem `withdraw`
   - Apenas owner pode pausar/despausar

3. **Ownable**
   - Controle administrativo limitado
   - Funcoes criticas protegidas
   - Cada disputa fixa o conjunto/quorum de oraculos na criacao; rotacoes afetam apenas novas disputas

4. **Timeouts**
   - Deadlines rigidos para cada fase
   - Desafiante nao deposita -> reclamante reembolsado (`refundIfUnfunded`)
   - Reclamante nao prova ate o prazo -> desafiante vence (`cancelDispute`)

5. **Validacao Matematica**
   - Provas verificadas matematicamente
   - Trust boundary humano fica explicito no quorum de oraculos

### Padroes de Seguranca

- Checks-Effects-Interactions
- SafeMath (Solidity 0.8+ tem overflow check nativo)
- Eventos para auditoria
- Validacao de entrada rigorosa
- Separacao de dominio para assinaturas e atestacoes

## Gas Optimization

### Otimizacoes Implementadas

1. **Packed Structs**: Quando possivel, usa structs compactos
2. **Events**: Logs eficientes para auditoria
3. **External Calls**: Minimiza chamadas externas caras
4. **Storage vs Memory**: Usa memory quando apropriado
5. **Custom Errors**: Substitui require strings por erros customizados (reduz gas)

## Extensoes Fora do Escopo Atual

### Consideracoes Futuras

1. **Servico de oraculos**: observacao Bitcoin hospedada, assinatura, logs e alertas
2. **SPV/light-client ou ZK**: pesquisa para reduzir a confianca no quorum off-chain
3. **P2TR/Schnorr**: suporte exigiria uma abordagem criptografica diferente de `ecrecover`
4. **Operacao multi-chain**: possivel somente com novo desenho de deploy, oraculos e docs

## Limitacoes Conhecidas

1. **Assinaturas Bitcoin**: Requer conversao entre formatos BTC e ETH
2. **Dados Off-Chain**: Dados de exchanges nao sao nativamente verificaveis
3. **Gas Costs**: Validacao complexa pode ser cara (mitigado com Polygon)
4. **Oraculos**: Dados Bitcoin precisam de oraculos para validacao completa

## Melhorias Futuras

1. **Operacao Oracle**: servico independente para observar Bitcoin e emitir atestacoes auditaveis
2. **Docs Amoy**: fluxo manual completo com enderecos e transacoes de exemplo
3. **Frontend**: interface mais guiada para assinatura Bitcoin e atestacoes
4. **Coverage/CI**: gate minimo de cobertura e artefatos efemeros de smoke publicados pela CI
5. **Auditoria**: revisao profissional antes de qualquer uso com valor real
