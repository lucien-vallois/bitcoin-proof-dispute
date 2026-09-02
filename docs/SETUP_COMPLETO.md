# Guia de Setup Completo

Este guia cobre instalação, validação e execução local do Bitcoin Proof Dispute. Polygon Amoy é
opcional; nenhuma rede blockchain pública é necessária para testar ou usar a interface localmente.
Um primeiro install/compile ainda pode baixar pacotes e o compilador.

> O código não recebeu auditoria profissional independente. Não use fundos reais. Consulte
> [TODO_PRODUCAO.md](./TODO_PRODUCAO.md) antes de avaliar qualquer ambiente operacional.

## Pré-requisitos

- Git
- Node.js `22.13+` (o repositório fixa Node `22.20.0` em `.nvmrc`)
- npm `10.x` (versão fixada no repositório: `10.9.8`)
- Chromium instalado pelo Playwright apenas para o smoke visual
- Carteira injetada no navegador apenas para interagir com a interface

## 1. Instalação reproduzível

```bash
git clone https://github.com/lucien-vallois/bitcoin-proof-dispute.git
cd bitcoin-proof-dispute
npm ci
npm --prefix frontend ci
```

Use `npm ci` para respeitar os dois lockfiles versionados.

## 2. Validação do código

```bash
npm run check
```

Esse comando:

1. compila os contratos;
2. atualiza `frontend/src/abis/DisputeResolver.json`;
3. executa os testes Hardhat;
4. aplica lint nos contratos e no frontend;
5. gera o build do frontend.

Para exercitar somente o ciclo contratual completo em uma rede isolada:

```bash
npm test -- test/integration/DisputeFlow.e2e.test.js
```

O teste cria e financia uma disputa, gera as provas Bitcoin, assina a atestação, abre e encerra a
janela de contestação, resolve e saca. Toda a rede é efêmera e termina com o processo.

## 3. Stack local persistente

Abra três terminais na raiz do repositório.

### Terminal 1 — rede Hardhat

```bash
npm run node
```

O RPC fica em `http://127.0.0.1:8545`, chain ID `31337`. As contas e chaves exibidas são públicas
e servem apenas para desenvolvimento local.

### Terminal 2 — contrato local

```bash
npm run compile
npm run deploy:localhost
```

O comando grava:

- `deployments/localhost.json`: endereço e metadados do contrato local;
- `frontend/.env.local`: endereço do contrato e chain ID usados pela interface.

Os dois arquivos são ignorados pelo Git. O contrato existe enquanto o processo do Terminal 1
continuar ativo.

### Terminal 3 — interface

```bash
npm run frontend:dev
```

Abra [http://localhost:3000](http://localhost:3000).

Configure a carteira:

- Network name: `Hardhat Local`
- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency symbol: `ETH`

Importe as contas distintas `claimant` e `challenger` indicadas pelo helper e impressas pelo
Hardhat, alternando a carteira entre os dois papéis. Use-as somente nessa rede local e nunca envie
fundos reais para essas chaves.

## 4. Provas e oráculos locais

Com a rede e o contrato local ativos, o helper abaixo cria identidades Bitcoin descartáveis e um
bundle para o próximo ID de disputa:

```bash
npm run proof:generate
```

Ele grava `proofs.json`. Ao criar a disputa pela interface, use exatamente:

- a carteira `claimant` e o endereço `challenger` indicados;
- endereços Bitcoin gerados;
- os valores decimais `initialAmountBtc`, `finalAmountBtc` e `minFinalAmountBtc`;
- próximo `disputeId` indicado.

Os campos de amount sem o sufixo `Btc` estão em satoshis e servem para chamadas diretas ao
contrato, não para os inputs decimais da interface.

O contrato local autoriza inicialmente a conta que fez o lançamento como oráculo 1-de-1. Para
consultar o estado:

```powershell
$env:ORACLE_ACTION="list"
npm run oracle:admin
Remove-Item Env:ORACLE_ACTION
```

Para gerar somente uma atestação de uma disputa já existente:

```powershell
$env:DISPUTE_ID="1"
$env:FINAL_BTC="200"
$env:OUTPUT_PATH="artifacts/attestations/dispute-1.json"
npm run oracle:attest
Remove-Item Env:DISPUTE_ID, Env:FINAL_BTC, Env:OUTPUT_PATH
```

O arquivo do CLI contém `attestation`, `uiInput`, `domain` e `checks`. Preencha a primeira
atestação da interface com `uiInput.finalAmountBtc`, `uiInput.observedAt` e `uiInput.signature`;
o campo principal usa BTC decimal. Para quórum maior que um, cole somente os objetos
`attestation` adicionais no array JSON, mantendo `finalAmount` como inteiro em satoshis. O mesmo
mapeamento vale para uma contestação.

## 5. Smoke do frontend

```bash
npx playwright install chromium
npm run frontend:smoke
```

O smoke valida desktop e mobile em porta local aleatória e grava imagens em
`artifacts/frontend-smoke`. Ele verifica renderização e roteamento RPC; o fluxo de contrato é
coberto pela suíte de integração.

## 6. Polygon Amoy opcional

Amoy não faz parte do setup local. Se um operador decidir usar a testnet:

Os comandos operacionais sem sufixo usam somente `localhost`. Para Amoy, as variantes explícitas
são `proof:generate:amoy`, `oracle:attest:amoy`, `oracle:admin:amoy` e `monitor:amoy`.

1. copie `.env.example` para `.env`;
2. use uma chave exclusiva de testnet em `PRIVATE_KEY`;
3. configure `POLYGON_AMOY_RPC`;
4. execute `npm run deploy:amoy`;
5. configure explicitamente o conjunto de oráculos e o quórum;
6. defina `frontend/.env.local` com o endereço resultante, `VITE_CHAIN_ID=80002` e
   `VITE_POLYGON_AMOY_RPC=https://polygon-amoy.drpc.org`;
7. para `proof:generate:amoy`, defina `CHALLENGER` com um endereço não nulo e diferente da
   conta representada por `PRIVATE_KEY`.

Não há configuração de mainnet neste projeto.

## 7. Comandos de verificação

```bash
npm run compile
npm test
npm run test:coverage
npm run gas:snapshot
npm run lint
npm --prefix frontend run lint
npm run frontend:build
npm run frontend:smoke
npm audit --omit=dev --audit-level=moderate
npm --prefix frontend audit --omit=dev --audit-level=moderate
```

## Solução de problemas

### Contrato não configurado

Execute `npm run deploy:localhost` com `npm run node` ainda ativo. Confirme que
`frontend/.env.local` contém um endereço não nulo e reinicie o Vite.

### Rede errada

O chain ID da carteira deve ser igual ao `VITE_CHAIN_ID`: `31337` local ou `80002` em Amoy.

### `Deployment file not found`

Os CLIs procuram `deployments/<network>.json`. Execute o comando de lançamento correspondente ou
forneça `CONTRACT_ADDRESS` explicitamente.

### Atestação rejeitada

Confirme que:

- o signer ainda é um oráculo autorizado;
- `observedAt` não está no futuro e tem no máximo 24 horas;
- chain ID, contrato, disputa, claimant e termos são os mesmos usados na assinatura;
- o array não contém oráculos duplicados e satisfaz o quórum.

## Limites

- O valor final em Bitcoin depende de oráculos off-chain.
- Não existe relay SPV nem verificação de proof-of-work.
- P2TR/Schnorr não é suportado.
- O repositório não inclui serviço hospedado de oráculos, gestão de chaves ou alertas.
- As transições por prazo exigem uma chamada on-chain; não ocorrem automaticamente.
