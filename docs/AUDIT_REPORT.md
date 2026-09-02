# Relatorio de Auditoria - Bitcoin Proof Dispute

**Atualizado em**: 2026-06-19
**Escopo**: contratos (`contracts/`), frontend (`frontend/`), scripts, testes, docs e config
**Status atual**: portfolio/testnet only; nao pronto para mainnet ou valor real

## ESTADO ATUAL

O projeto foi reescrito e endurecido desde os achados iniciais. O nucleo atual implementa:

- verificacao real de posse de endereco Bitcoin para P2WPKH, P2PKH e P2SH-P2WPKH;
- escrow com CEI, pull pattern, `ReentrancyGuard`, rejeicao de deposito direto e sem saque
  emergencial do owner;
- quorum M-de-N de oraculos com separacao de dominio (`chainId` + contrato + disputa), janela de
  contestacao e frescor on-chain de atestacoes (`MAX_ATTESTATION_AGE = 1 days`);
- frontend React/wagmi funcional, buildavel, com smoke visual desktop/mobile;
- suite documentada com 93 testes passando e audits npm limpos em nivel moderado.

Ainda assim, este **nao e um sistema trustless de Bitcoin**. O valor final em BTC depende de
oraculos off-chain; nao ha servico hosted de oraculo neste repositorio; P2TR nao e suportado; e
nao houve auditoria profissional independente.

## CONTEXTO HISTORICO

Este relatorio substituiu uma versao antiga que afirmava "0 vulnerabilidades criticas" e
"projeto pronto para producao". Aquela conclusao estava **incorreta**: a verificacao
criptografica central era forjavel e havia um vetor de drenagem de fundos pelo owner. As secoes
abaixo mantem esse historico e registram o status de cada correcao.

---

## RESUMO EXECUTIVO

O estado atual e substancialmente diferente do estado auditado inicialmente. A prova
self-reported foi removida, a posse de enderecos Bitcoin passou a ser verificada de forma
criptografica no contrato, e os fatos Bitcoin que nao cabem no EVM foram movidos para um limite
de confianca explicito: quorum de oraculos. O resultado e um prototipo de portfolio solido para
testnet, mas nao um produto mainnet.

---

## ACHADOS CRITICOS HISTORICOS E STATUS

### C1. Prova de posse de endereco Bitcoin e forjavel
`contracts/libraries/BitcoinSignature.sol` - `verifyAndRecover` ignora completamente o
`btcAddress` e retorna valido para qualquer assinatura que recupere um endereco != 0.
Existe uma funcao quase-correta (`verifyBitcoinSignature` com `expectedSigner`) que **nunca e
chamada**. Alem disso o esquema usa keccak256 + EIP-191 em vez do hashing real do Bitcoin
(double-SHA256), de modo que nem consegue verificar assinaturas reais de carteiras Bitcoin.
**Impacto**: o reclamante vence sempre; o stake do desafiante e roubavel por construcao.
**Status**: CORRIGIDO (binding REAL) - `verifyAddressOwnership` decodifica o endereco P2WPKH
(bech32, validado contra o vetor canonico do BIP173) -> hash160, exige `hash160(pubkey)` ==
hash160 do endereco E que a assinatura "Bitcoin Signed Message" (double-SHA256) tenha sido feita
por essa chave (ecrecover sobre o digest, casando com o pubkey fornecido). Reivindicar um
endereco sem a chave privada correspondente e impossivel.

### C2. Nenhuma verificacao esta ancorada a blockchain Bitcoin real
`contracts/BitcoinVerifier.sol` - o historico de transacoes e auto-reportado: a `merkleRoot`
e fornecida pelo usuario e comparada com uma raiz recalculada a partir dos proprios dados do
usuario (tautologia). Os `amounts` sao numeros arbitrarios. O SPV (`verifySPVProof`) checa
Merkle contra uma root fornecida pelo usuario, sem header de bloco nem proof-of-work, e nem e
chamado pelo fluxo principal. O proprio `scripts/generateBitcoinProof.cjs` admite: historico
"self-reported", "nao substitui prova de saldo na chain Bitcoin".
**Impacto**: valores e transferencias nao sao verificaveis on-chain.
**Status**: CORRIGIDO (com trade-off) - os fatos Bitcoin sao atestados por um QUORUM de
oraculos (M-de-N), um trust boundary explicito. As funcoes de "verificacao" falsas
(SPV/historico/leverage) foram removidas. NAO e trustless - foi a escolha de produto em vez de
um light client SPV completo.

### C3. Mecanismo de contestacao/validacao e codigo morto
`contracts/DisputeResolver.sol` - `submitProof` chama `_validateProof` de forma sincrona na
mesma transacao, levando o estado direto para `RESOLVED`. As funcoes `challengeProof`,
`validateProof` e `autoResolve` exigem o estado `PROOF_SUBMITTED`, que nunca persiste entre
transacoes -> sao inalcancaveis. O desafiante nunca consegue contestar.
**Impacto**: o jogo e irracional para o desafiante (depositar = perda garantida contra um
reclamante competente).
**Status**: CORRIGIDO - `submitProof` abre uma janela de contestacao (nao resolve
sincronamente quando valido); `challengeProof`/`resolve` sao alcancaveis. O desafiante reverte
a prova com um quorum de atestacoes mais recentes que a contradigam.

### C4. `emergencyWithdraw` permitia o owner drenar todo o contrato  -  CORRIGIDO
`emergencyWithdraw()` enviava `address(this).balance` inteiro ao owner, incluindo stakes de
disputas em andamento e fundos ja marcados para saque de terceiros. Vetor de rug-pull que
contradiz a alegacao "100% P2P, sem arbitros".
**Status**: CORRIGIDO - funcao removida. O saque dos participantes (`withdraw`) nao e
bloqueado por `pause()`, entao nenhuma funcao legitima foi perdida.

---

## ACHADOS ALTOS / MEDIOS

| ID | Achado | Status |
|----|--------|--------|
| A1 | Frontend nao-funcional: ABI versionado vazio (`"abi": []`) e gerador de ABI quebrado (CommonJS em pacote ESM) | CORRIGIDO (gerador convertido p/ ESM; ABI regenerado a partir do artifact) |
| A2 | Build de producao do frontend quebrado (imports/vars nao usados; `tsc` falha) | CORRIGIDO (`tsc` + `vite build` passam) |
| A3 | Bug no hook: `abi` recebia o objeto-wrapper em vez de `.abi`, sem tipo `Abi` | CORRIGIDO |
| A4 | Frontend sem `refundIfUnfunded` -> fundos do reclamante presos se o desafiante nao deposita | CORRIGIDO (acao adicionada) |
| A5 | Lib `Base58` original perde zeros a esquerda, sem checksum, overflow p/ inputs longos | CORRIGIDO (reescrita como `Base58.decodeCheck` correta — checksum dSHA256, zeros a esquerda; usada por `BitcoinAddress` p/ P2PKH/P2SH. `MerkleProof` removida) |
| M1 | `fraudPenaltyMultiplier` settavel mas nunca usado | CORRIGIDO (removido) |
| M2 | Docs contradizem o codigo (README: redes Mumbai/mainnet inexistentes; quem submete a prova; exemplo de `createDispute` sem `minFinalAmount`) | CORRIGIDO |
| M3 | `deploy.cjs` faz deploy de um `BitcoinVerifier` orfao | CORRIGIDO — `BitcoinVerifier` virou `library` inlinada no DisputeResolver (sem contrato/deploy separado nem CALL externa) |
| M4 | Validacao de input fraca no frontend (endereco, assinatura, tolerancia) | CORRIGIDO (isAddress, 65 bytes, teto de 10%) |
| M5 | Race de confirmacao em `CreateDispute` (`isConfirmed` do render atual) | CORRIGIDO (aguarda recibo on-chain) |
| B1 | Custom errors nao usados (`AlreadyResolved`, `InvalidProofIndex`, `EmergencyPauseActive`) | CORRIGIDO (removidos) |

---

## REVISAO ADVERSARIAL (2026-06-05) - correcoes adicionais

A cripto nova (Bech32 + BitcoinSignature + binding) foi verificada numericamente como correta
(vetor canonico BIP173, ~200 assinaturas Bitcoin reais). Maleabilidade high-s e rejeitada: OZ
`ECDSA` nas atestacoes e, desde o polimento de jun/2026, um check low-s explicito em `verifySig`.
Os achados ficaram na economia/maquina de estados - todos CORRIGIDOS:

- **H1 (ALTO)** - `minFinalAmount = 0` anulava o piso de lucro: qualquer valor atestado vencia e
  o desafio ficava impossivel. Agora `createDispute` exige `minFinalAmount > 0`.
- **H2 (ALTO)** - reclamante que nao prova ate o prazo era reembolsado (reivindicar e abandonar
  era gratuito). Agora `cancelDispute` resolve a favor do desafiante (forfeit).
- **M2** - `autoResolve` era redundante com `resolve` (a "janela extra" de 7 dias era ilusoria). Removido.
- **M3** - digest da atestacao sem dominio permitia replay cross-contract/chain. Agora inclui
  `block.chainid` + `address(this)`.
- **M4** - `createDispute` aceitava enderecos invalidos (prova de posse impossivel -> fundos
  presos). Agora valida o formato de endereco suportado (revert cedo).

### Extensao de tipos de endereco (2026-06-05)

A verificacao de posse, antes so P2WPKH, passou a suportar tambem **P2PKH (`1...`)** e
**P2SH-P2WPKH (`3...`)** — todos single-key/ECDSA. Adicionado um decoder **Base58Check correto**
(trata zeros a esquerda + checksum double-SHA256), validado contra o vetor canonico da Bitcoin
wiki, e a lib `BitcoinAddress` que despacha por tipo. **P2TR (`bc1p...`, Schnorr) NAO e suportado**
(fora do alcance do `ecrecover`) e e rejeitado.

Cobertura apos esta passagem: **69 testes**, incluindo os casos adversariais acima
(replay de dominio, forfeit, timing de resolve/challenge, admin de oraculos, double-withdraw) e
a posse real para P2WPKH/P2PKH/P2SH com o decoder Base58 validado por vetor.

---

## POLIMENTO PRODUCTION-GRADE (revisao adversarial, jun/2026)

Revisao adversarial multi-pass + verificacao local. Veredito: nucleo de seguranca solido
(nenhum critico/high nos contratos; sem roubo de fundos / bypass de quorum). Itens "afiados":

- **Estado morto removido:** `attestedFinalAmount` (computado e nunca lido) e os dois `AddressProof`
  persistidos no struct (verificados e nunca relidos — economia grande de gas) foram removidos.
- **Enums fantasma removidos:** `DisputeState.VALIDATING` e `ProofStatus.PENDING` (nunca atribuidos)
  e o parametro `fraudDetected` do evento `DisputeResolved` (sempre falso).
- **Maleabilidade:** check low-s explicito em `BitcoinSignature.verifySig` (alinha com OZ).
- **Invariante:** `createDispute` exige `initialAddress != finalAddress` (`IdenticalAddresses`).
- **Erros distintos:** `DisputeDoesNotExist` / `NothingToWithdraw` / `DirectDepositNotAllowed`;
  eventos de oraculo movidos para a interface; `MAX_TOLERANCE_BPS` e helper `_validOracle` (DRY).
- **Frontend P0:** guarda de rede (banner + bloqueio na chain errada), validacao do `:id` de rota,
  tela de "contrato nao configurado", `frontend/.env.example`, fonte unica de enums (`lib/dispute.ts`).
- **Cobertura:** 65 -> 69 testes (high-s, enderecos identicos, tolerancia, deadline, `withArgs`).

### Segunda passagem de revisao adversarial

- **Guards mortos removidos** (3 inalcancaveis sob `validState`) + erros orfaos (`ProofAlreadySubmitted`,
  `DisputeNotFunded`); **packing `uint64`** dos amounts (struct 9 -> 7 slots, ~40k gas/createDispute).
- **`BitcoinVerifier` virou `library` inlinada** (sem contrato/deploy separado nem CALL externa por
  `submitProof`); harness de teste para os casos de posse.
- **Nits:** `state=RESOLVED` centralizado em `_resolveDispute` (DRY), erro `NotWithdrawable`, NatSpec
  na superficie externa, `txError` percorre a cadeia `cause` (+ code 4001), pre-check de contestacao
  no frontend, e `compile` encadeia a regeneracao de ABI (anti-regressao).
- **Cobertura:** 69 -> **83 testes** (conservacao de fundos, `WithdrawFailed` com divida persistente,
  pause bloqueia/​nao prende fundos, negativos de `createDispute`, P2PKH e2e, bech32 mixed-case).

### Correcoes pos-auditoria (2026-06-10)

Nova passagem local encontrou e corrigiu quatro lacunas relevantes:

- **H1 (ALTO) - assinatura Bitcoin replayavel/off-context:** `AddressProof.message` era livre; uma
  assinatura antiga de "I control..." poderia ser reaproveitada em outra disputa. Agora o contrato
  exige a mensagem canonica retornada por `ownershipMessage(disputeId, initial)`:
  `chainId`, `address(this)`, `disputeId`, `claimant`, `role` (`initial`/`final`) e `btcAddress`.
  Mensagens de outra disputa sao INVALIDAS.
- **H2 (ALTO) - pause/admin podia influenciar disputa ativa:** `submitProof` nao e mais bloqueado
  por `pause()`, evitando que o owner pause ate o prazo expirar e force `cancelDispute`. Mudancas
  de oraculo/quorum agora revertem com `ActiveDisputesExist()` enquanto houver stake em escrow
  (`activeDisputeCount > 0`).
- **M1 (MEDIO) - stake desigual:** o desafiante agora precisa depositar exatamente o stake do
  reclamante (`StakeMismatch(expected, provided)`), alinhando contrato e UI.
- **M2 (MEDIO) - P2PKH legado incompleto:** P2PKH (`1...`) passou a aceitar hash160 de pubkey
  comprimida **ou nao comprimida**. P2WPKH/P2SH-P2WPKH continuam usando pubkey comprimida.

Cobertura apos esta passagem: suite passando, incluindo replay de mensagem, stake desigual,
admin bloqueado com disputa ativa e P2PKH nao comprimido.

Verificacao local desta passagem:
- `npm run compile` OK
- `npm test` OK
- `npm run lint` OK (Solhint sem warnings de codigo apos config/limpeza)
- `npm --prefix frontend run lint` OK
- `npm run frontend:build` OK
- `npm test -- test/integration/DisputeFlow.e2e.test.js` OK
- `npm run test:coverage` OK (total ~88.8% line / ~89.8% statement coverage)

### Migracao de dependencias e tooling (2026-06-10)

- Hardhat 2/toolbox legado removido; config migrada para Hardhat 3 ESM com plugins minimos
  (`hardhat-ethers`, chai matchers, mocha e network helpers).
- Scripts Hardhat ajustados para o runtime ESM e para as mensagens Bitcoin canonicas.
- Frontend removido de RainbowKit/WalletConnect; conexao de carteira agora usa wagmi v3 com
  conector injetado simples (`WalletButton.tsx`).
- Vite, wagmi, viem e typescript-eslint atualizados; `lucide-react` declarado como dependencia
  direta.
- Rotas do frontend carregadas por `React.lazy`, removendo o warning de chunk >500 kB no build.
- Artefatos TypeChain obsoletos (`types/`) removidos apos a retirada do TypeChain.
- Auditoria npm runtime limpa: `npm audit --omit=dev --audit-level=moderate` OK
  (**0 vulnerabilidades**) e `npm --prefix frontend audit --omit=dev --audit-level=moderate`
  OK (**0 vulnerabilidades**) apos override conservador de `ws` para `8.21.0` no frontend.
- Audits completos root/frontend tambem zerados em 2026-06-19 com `npm audit fix` normal
  (sem `--force`, sem downgrade/breaking de `wagmi`/`viem`).

### Rodada orquestrada de hardening (2026-06-19)

- **Frescor de atestacao on-chain:** `MAX_ATTESTATION_AGE = 1 days`; atestacoes futuras
  ou com mais de 24h deixam de contar para quorum em `submitProof` e `challengeProof`.
  O risco residual e operacional: uma atestacao dentro da janela de 24h ainda pode ser
  anterior ao funding, entao os oraculos continuam precisando de politica/SLA off-chain.
- **UI alinhada ao trust model:** a home deixou de vender "sem arbitros / validacao
  automatica" e passou a comunicar "posse Bitcoin verificada on-chain + valor final
  atestado por quorum de oraculos".
- **Audits npm completos zerados:** root e frontend passam com `npm audit --audit-level=moderate`,
  alem dos audits runtime com `--omit=dev`.
- **Cobertura funcional:** suite atual em **93 testes**, incluindo atestacao expirada na submissao
  e contra-atestacao expirada na contestacao.

### Fechamento operacional (2026-06-19)

- **CI GitHub Actions:** cobre install root/frontend, compile, test, coverage, snapshot de gas,
  lint dos contratos, audits npm, lint/build do frontend e smoke visual desktop/mobile.
- **CLIs operacionais:** `oracle:attest`, `oracle:admin` e `monitor` usam variaveis de ambiente
  para funcionar bem com Hardhat 3 e PowerShell.
- **Frontend smoke:** `npm run frontend:smoke` sobe Vite em porta local aleatoria, valida home em
  desktop/mobile via Playwright e salva screenshots em `artifacts/frontend-smoke`; as copias
  versionadas usadas pelo README ficam em `docs/assets/frontend-smoke`.
- **Gas snapshot:** `npm run gas:snapshot` grava `docs/gas-snapshot.json`; na ultima rodada,
  `DisputeResolver` teve deploy em **3,585,838 gas**, bytecode **15,797 bytes**,
  `createDispute` mediana **957,340 gas**, `submitProof` mediana **695,064 gas**,
  `challengeProof` mediana **100,037 gas** e `withdraw` **35,464 gas**.
- **UX de prova:** a mensagem canonica pode ser copiada na tela e o JSON de atestacoes adicionais
  agora passa por validacao estrutural antes do envio.

### Hardening de portfolio final (2026-06-19)

- **Funding deadline fechado:** `depositChallengerStake` agora reverte com `FundingPeriodExpired`
  quando o `SETUP_PERIOD` da disputa criada expira. Depois desse ponto, o caminho correto e
  `refundIfUnfunded`, evitando ativacao tardia de disputas antigas.
- **Admin travado desde `CREATED`:** `activeDisputeCount` passa a contar disputas com stake em
  escrow desde a criacao, nao apenas depois do funding. Assim, oraculos/quorum nao mudam enquanto
  o reclamante ja tem capital preso.
- **Atestacao amarrada aos termos:** o digest assinado pelo oraculo agora inclui um hash dos termos
  on-chain da disputa (`claimant`, `challenger`, enderecos e valores), alem de `chainId`, contrato,
  `disputeId`, `subject`, `finalAmount` observado e `observedAt`.
- **Vitrine GitHub:** screenshots do README foram copiadas para `docs/assets/frontend-smoke` (path
  versionavel), e o gerador de ABI do frontend agora falha com exit code nao-zero se o artifact
  estiver ausente/invalido e grava apenas `abi` + `contractName`.

---

## O QUE FOI VERIFICADO E ESTA CORRETO

- `withdraw` segue Check-Effects-Interactions + ReentrancyGuard + pull pattern.
- Guardas de overflow `uint256 -> uint128`.
- `receive()` rejeita depositos diretos.
- Contabilidade por-disputa nao permite drenagem cruzada via `withdraw`.
- Suite de testes (93 testes) passa, incluindo casos adversariais: prova forjada sem oraculo
  rejeitada (C2), posse nao-vinculada ao endereco -> INVALID (C1), contestacao por quorum mais
  recente (C3), frescor de atestacoes, quorum 2-de-N, replay de dominio, replay de mensagem
  Bitcoin, forfeit e os edge cases de admin/timing.

---

## CONCLUSAO

As correcoes desta passagem eliminaram o vetor de drenagem pelo owner (C4), destravaram e
sanearam o frontend (A1-A4, M4, M5), alinharam a documentacao (M2, B1, M1) e **redesenharam a
verificacao de provas** (C1/C2/C3) para um modelo P2P + oraculos M-de-N, provado por testes
adversariais.

**Limitacoes que permanecem (por design):**
- O sistema **confia no quorum de oraculos** para os fatos Bitcoin (o valor final no endereco).
  Isso nao e verificavel de forma trustless on-chain sem um relay SPV completo de headers. Em
  uso real: rede operacional de oraculos com independencia, monitoramento, SLAs e protecao das
  chaves.
- O repositorio nao inclui servico hosted de oraculo; inclui apenas contratos, frontend e CLIs
  operacionais para demonstracao/testnet.
- A posse on-chain cobre **P2WPKH (`bc1q...`), P2PKH (`1...`, comprimido ou nao comprimido) e
  P2SH-P2WPKH (`3...`)** — todos single-key/ECDSA. **P2TR (`bc1p...`, Schnorr) NAO e suportado**
  (fora do alcance do `ecrecover`), assim como assinaturas com recovery id 2/3 (raras).

**Recomendacao**: tratar como prototipo ate auditoria profissional independente; nao usar com
valor real sem endurecer o modelo de oraculos.
