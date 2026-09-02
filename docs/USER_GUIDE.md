# Guia do Usuário

Este guia descreve a interface e o fluxo contratual do Bitcoin Proof Dispute. Para instalar e abrir
a stack local, siga primeiro o [guia de setup](./SETUP_COMPLETO.md).

> O projeto não recebeu auditoria profissional independente. Não use fundos reais.

## Papéis

- **Reclamante:** cria a disputa, deposita a primeira garantia e apresenta as provas.
- **Desafiante:** deposita a garantia correspondente e pode contestar a prova.
- **Oráculos:** observam o valor Bitcoin off-chain e assinam atestações.
- **Owner:** administra o conjunto/quórum de oráculos somente quando não há disputas não terminais.

O owner não possui caminho para sacar as garantias dos participantes.

## Redes e moeda nativa

A interface suporta uma rede por execução:

- Hardhat local: chain ID `31337`, moeda `ETH`;
- Polygon Amoy: chain ID `80002`, moeda `POL`.

O cabeçalho e os formulários exibem a moeda da rede configurada. Mainnet não é suportada.

## Criar uma disputa

1. Conecte a carteira do reclamante.
2. Informe o endereço EVM do desafiante.
3. Informe dois endereços Bitcoin distintos e suportados:
   - P2WPKH (`bc1q...`);
   - P2PKH (`1...`);
   - P2SH-P2WPKH (`3...`).
4. Informe os valores inicial, final alegado e mínimo aceito em BTC.
5. Informe e deposite a garantia na moeda nativa.
6. Confirme a transação.

O contrato armazena os valores Bitcoin em satoshis (`uint64`). A interface faz a conversão de oito
casas decimais. O valor final deve ser maior que o inicial, e a diferença entre o valor final e o
mínimo aceito não pode superar 10% do valor final.

O desafiante precisa depositar exatamente a mesma garantia antes de três dias contados da criação.
Se não fizer isso, um participante pode chamar `refundIfUnfunded` após o prazo; o reclamante então
saca sua garantia com `withdraw`.

## Financiar como desafiante

O repositório não inclui notificações. O ID ou link da disputa precisa ser compartilhado com o
desafiante por um canal externo.

1. Abra a disputa com a carteira do desafiante.
2. Revise endereços, valores, garantia e prazos.
3. Clique em **Depositar garantia**.
4. Confirme o valor exato mostrado pela interface.

Após o depósito, o prazo de prova é definido como o momento do depósito mais
`SETUP_PERIOD + PROOF_PERIOD`, atualmente 10 dias. Se o reclamante não enviar uma prova a tempo,
qualquer pessoa pode chamar `cancelDispute`; o desafiante recebe crédito para sacar as duas
garantias.

## Prova de posse Bitcoin

Para cada endereço, `submitProof` exige:

```solidity
struct AddressProof {
    string btcAddress;
    string message;
    bytes signature;  // 65 bytes: header || r || s
    bytes32 pubKeyX;
    bytes32 pubKeyY;
}
```

Obtenha as mensagens exatas no contrato ou na interface:

```javascript
const initialMessage = await disputeResolver.ownershipMessage(disputeId, true);
const finalMessage = await disputeResolver.ownershipMessage(disputeId, false);
```

Assine cada mensagem com a chave Bitcoin do endereço correspondente. O contrato exige a assinatura
compacta como hexadecimal `0x...` de 65 bytes e as coordenadas X/Y da chave pública secp256k1.

Bitcoin Core e Electrum normalmente devolvem uma assinatura compacta em Base64. Esse valor não deve
ser colado diretamente na interface: um adaptador de carteira precisa decodificá-lo para bytes
hexadecimais e obter/decompor a chave pública em `pubKeyX` e `pubKeyY`. O repositório não inclui
integração com carteiras Bitcoin externas.

### Fixture local

Para testar sem uma carteira Bitcoin externa, inicie o node e o contrato locais e execute, antes de
criar a próxima disputa:

```bash
npm run proof:generate
```

O helper:

- lê `deployments/localhost.json`;
- usa o próximo `disputeId`;
- usa a conta local 0 como reclamante e oráculo autorizado;
- cria duas identidades Bitcoin descartáveis;
- grava `proofs.json`.

Conecte a carteira `claimant` e crie a disputa com o `challenger`, os endereços e os campos
`initialAmountBtc`, `finalAmountBtc` e `minFinalAmountBtc` do arquivo. Os amounts sem o sufixo
`Btc` estão em satoshis para chamadas diretas ao contrato. O bundle foi assinado para esses termos;
alterar qualquer campo invalida a prova. Esse helper é somente uma fixture local, não uma fonte de
observação Bitcoin.

## Atestações de oráculo

Uma atestação possui:

```javascript
const attestation = {
  disputeId: 1,
  subject: "0xReclamante",
  finalAmount: "20000000000",
  observedAt: Math.floor(Date.now() / 1000),
  signature: "0x..."
};
```

`observedAt` deve:

- ser menor ou igual ao timestamp do bloco;
- ter no máximo 24 horas no momento da submissão.

Com uma disputa local existente:

```powershell
$env:DISPUTE_ID="1"
$env:FINAL_BTC="200"
$env:OUTPUT_PATH="artifacts/attestations/dispute-1.json"
npm run oracle:attest
Remove-Item Env:DISPUTE_ID, Env:FINAL_BTC, Env:OUTPUT_PATH
```

O arquivo contém:

```json
{
  "attestation": {},
  "uiInput": {},
  "domain": {},
  "checks": {}
}
```

Na primeira atestação, copie `uiInput.finalAmountBtc`, `uiInput.observedAt` e `uiInput.signature`
para os três campos principais da interface. O valor desse campo é BTC decimal. Para quórum maior
que um, cole somente os objetos `attestation` adicionais no array JSON; nesses objetos,
`finalAmount` permanece um inteiro em satoshis. Cada assinatura é vinculada a chain ID, contrato,
disputa, reclamante, termos, valor observado e timestamp. Use o mesmo mapeamento ao contestar.

## Submeter, contestar e resolver

1. Na página da disputa, copie as duas mensagens canônicas.
2. Preencha as duas `AddressProof`.
3. Informe o valor/timestamp/assinatura da primeira atestação.
4. Se necessário, cole as demais atestações como um array JSON.
5. Envie com a carteira do reclamante.

Uma prova válida abre uma janela de contestação de um dia. Ela não resolve a disputa imediatamente.

O desafiante pode enviar um quórum mais recente cujo valor final fique abaixo do mínimo aceito. Após
a janela, qualquer pessoa chama `resolve`. A função credita o vencedor; o vencedor chama
`withdraw` para receber.

As transições de prazo não são automáticas. `refundIfUnfunded`, `cancelDispute`, `resolve` e
`withdraw` exigem transações.

## Estados

| Estado | Significado | Próxima ação típica |
| --- | --- | --- |
| `CREATED` | Só o reclamante depositou | desafiante financia ou participante pede reembolso após 3 dias |
| `FUNDED` | Ambas as garantias estão no contrato | reclamante envia prova ou alguém cancela após o deadline |
| `PROOF_SUBMITTED` | Prova válida e janela de contestação aberta | desafiante contesta ou alguém resolve após o prazo |
| `RESOLVED` | Vencedor creditado | vencedor chama `withdraw` |
| `CANCELLED` | Disputa sem funding foi encerrada | reclamante chama `withdraw` |

## Solução de problemas

### Contrato não configurado

Execute `npm run deploy:localhost` com o node local ativo e reinicie o frontend. O endereço zero não
é aceito como configuração.

### Rede errada

Troque a carteira para o chain ID mostrado pela interface.

### Prova rejeitada

Confirme a mensagem byte a byte, o formato hexadecimal de 65 bytes, as coordenadas da chave, os
endereços e todos os termos da disputa.

### Atestação rejeitada

Confirme autorização do signer, quórum, ausência de duplicatas, domínio, valor em satoshis e
freshness de 24 horas.

### Nada para sacar

`resolve` ou o encerramento aplicável precisa ocorrer primeiro. Depois, use a carteira que recebeu
o crédito e chame `withdraw`.

## Suporte

Abra um relato reproduzível em
[GitHub Issues](https://github.com/lucien-vallois/bitcoin-proof-dispute/issues) sem incluir chaves,
segredos ou dados sensíveis.
