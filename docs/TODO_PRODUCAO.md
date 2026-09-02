# Pendencias Reais - Bitcoin Proof Dispute

Este arquivo lista apenas o que ainda faz sentido depois das rodadas de hardening.
O projeto foi validado localmente; Amoy e configuravel, mas nao foi exercitada nesta rodada. O
sistema nao esta aprovado para mainnet ou valor real.

## Concluido

- Contratos reescritos e testados com verificacao real de posse Bitcoin.
- Escrow com pull pattern, CEI, `ReentrancyGuard` e sem saque emergencial do owner.
- Quorum M-de-N de oraculos com dominio por chain/contrato e janela de contestacao.
- Frescor on-chain basico para atestacoes (`MAX_ATTESTATION_AGE = 1 days`).
- Mensagem Bitcoin canonica por disputa, anti-replay.
- Suporte P2WPKH, P2PKH comprimido/nao comprimido e P2SH-P2WPKH.
- Frontend React/Vite funcional com wagmi v3, viem e carteira injetada.
- Build, lint, coverage, snapshot de gas e audits npm completos funcionando.
- CI GitHub Actions cobrindo install, compile, test, coverage, gas, lint, build, smoke visual e audits completos.
- CLIs operacionais para gerar atestacoes de oraculo, administrar oraculos/quorum e monitorar deadlines.
- UX de prova com copia da mensagem canonica e validacao estrutural do JSON de atestacoes adicionais.
- Smoke visual automatizado do frontend em desktop/mobile, gerado sob
  `artifacts/frontend-smoke` a cada execucao.
- Snapshot de gas versionado em `docs/gas-snapshot.json`.

## P0 - Antes de Qualquer Uso com Valor Real

- Auditoria profissional independente dos contratos.
- Desenho operacional dos oraculos:
  - quem assina;
  - como observa saldos Bitcoin;
  - SLA de freshness alem do teto on-chain de 24h;
  - rotacao/recuperacao de chaves;
  - monitoramento de divergencia entre oraculos.
- Servico off-chain hospedado para os oraculos, com observacao Bitcoin, assinatura, logs,
  alertas e processo de emergencia.
- Politica formal para adicionar/remover oraculos fora de disputas ativas.
- Plano de resposta a incidentes para chave de owner/oraculo comprometida.
- Definir explicitamente que P2TR/Schnorr nao e suportado ou implementar outro verificador.

## P1 - Qualidade de Engenharia

- Testes com fixtures de assinaturas Bitcoin exportadas de carteiras reais, alem das assinaturas geradas localmente.
- Documentar um fluxo manual completo em Amoy com enderecos/txs de exemplo.

## P2 - Produto e Operacao

- Servico off-chain completo de oraculos (API/worker hospedado) alem do CLI local `oracle:attest`.
- Pagina/admin UI para gerenciar oraculos e quorum; o script `oracle:admin` ja cobre a operacao CLI.
- Monitor hospedado/alertas para deadlines; o script `monitor` ja lista disputas em `CREATED`,
  `FUNDED` e `PROOF_SUBMITTED`.
- Melhorar UX de carteira:
  - estado sem carteira injetada;
  - instrucao de rede errada;
  - opcionalmente WalletConnect, se o custo de dependencia voltar a valer.
- Melhorar UX de prova Bitcoin:
  - exemplo guiado de assinatura em Bitcoin Core/Electrum.

## Validacao Atual

- `npm run compile`: OK
- `npm test`: OK, 93 testes
- `npm run test:coverage`: OK, cobertura total ~89.75% linhas / ~90.35% statements
- `npm run gas:snapshot`: OK, artefato em `docs/gas-snapshot.json`
- `npm run lint`: OK
- `npm audit --omit=dev --audit-level=moderate`: OK, 0 vulnerabilidades
- `npm audit --audit-level=moderate`: OK, 0 vulnerabilidades
- `npm --prefix frontend run lint`: OK
- `npm --prefix frontend run build`: OK, sem warning de chunk >500 kB apos lazy-load de rotas
- `npm run frontend:smoke`: OK, screenshots desktop/mobile descartaveis em
  `artifacts/frontend-smoke`
- `npm --prefix frontend audit --omit=dev --audit-level=moderate`: OK, 0 vulnerabilidades
- `npm --prefix frontend audit --audit-level=moderate`: OK, 0 vulnerabilidades
- `npm test -- test/integration/DisputeFlow.e2e.test.js`: OK
- `npm run deploy:localhost`: OK com node persistente em chain ID 31337

## Limitacoes Documentadas

- O valor final em BTC depende de oraculos off-chain; nao ha relay SPV trustless.
- P2TR (`bc1p...`) nao e suportado.
- Nao ha servico hosted de oraculo no repositorio; apenas CLIs para uso local e configuracao
  opcional de testnet.
- O pacote base nao inclui plugin de verificacao no explorer.
- Sem auditoria profissional independente.
