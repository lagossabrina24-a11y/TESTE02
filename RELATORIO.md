# Relatório — versão externa implantável do Cardápio Digital

Construída em 08/12/2026, sem registrar domínio, sem contratar hospedagem e
sem gastar nada. Pronta para publicar o **teste público sem domínio**
(autorizado pela Sabrina) em endereço temporário, e depois os 2 links
públicos com domínio.

## O que foi construído

- **App Node.js com zero dependências** (Node 24, SQLite embutido
  `node:sqlite`): `npm start` sobe tudo; `npm test` roda a suíte HTTP.
- **Dois frontends separados de verdade:** `public/cliente/` (cardápio,
  sacola, checkout, acompanhamento — sem nenhuma ocorrência de "painel" no
  código, conferido por grep e por teste) e `public/painel/` (login +
  dashboard, `noindex`).
- **Dois modos de endereço:** serviço único (`SERVICE_MODE=single`:
  `/loja/<slug>`, `/painel/`, `/api`) para o teste sem domínio, e
  subdomínios (`cardapio./painel./api.` via `BASE_DOMAIN`) para depois.
- **API completa:** preço recalculado no servidor (cliente manda só ids e
  quantidades), senha do dono com scrypt, sessão com expiração de 12 h,
  bloqueio após 5 tentativas erradas (429), isolamento multi-tenant (403
  entre lojas), acompanhamento só com código aleatório, auditoria de
  mudanças de preço/status.
- **Funcionalidades:** lojas (criar/editar/excluir), categorias, produtos e
  adicionais com quantidade, carrinho + checkout (Pix/cartão/dinheiro
  registrados; Asaas estruturado como stub sem chave), status do pedido com
  mensagem de WhatsApp registrada + link `wa.me` (API Business como stub),
  financeiro hoje/7d/30d com ticket médio e top produtos, estoque com
  alerta de mínimo → lista de mercado, lista de mercado com CRUD.
- **Visual:** fotos reais reaproveitadas do projeto, fundo translúcido com
  foto borrada evidente e limpo, modal com foto real acima da visualização
  3D realista do burger (Three.js portado da versão do Muse em 09/12/2026:
  pão tostado com gergelim, carne com marcas de grelha, queijo derretido,
  alface ondulada, bacon, ovo com gema, sombras de estúdio; arrastar gira,
  giro automático suave, e cada adicional empilha uma camada visível por
  unidade — 3 ovos aparecem como 3 ovos). O Three.js (~865 KB) e o
  construtor 3D só são baixados na primeira abertura de um burger, para a
  primeira tela seguir leve no celular; sem WebGL, o modal cai
  automaticamente para a prévia em camadas. Itens que não são burger
  (fritas, bebidas, sobremesas) mantêm a prévia em camadas.
- **Seed real exportado do Muse** (`seed.json`): Brasa Burger só com dados
  públicos do cardápio (8 produtos, 19 adicionais) e senha **não definida**;
  teste.01 completa (cardápio, estoque, Pedido de teste R$ 46,90, código
  `TEST-0010`) com a senha de teste em hash scrypt. Nenhuma senha real em
  texto puro no código.
- **Deploy pronto:** `package.json`, `Dockerfile`, `railway.json`,
  `render.yaml` (web + Postgres gratuitos, health check, `PUBLIC_TEST`),
  `.env.example` completo e README com Render/Railway, DNS futuro, backup
  e HTTPS.

## Segurança do teste público (PUBLIC_TEST)

Escolha implementada e documentada: a Brasa fica no seed público como
vitrine, mas **definir a senha dela exige o `SETUP_TOKEN`** (comparação em
tempo constante; sem token configurado, bloqueado — fail-closed). A
criação direta pela API (`POST /api/stores`) exige o token da plataforma;
o cadastro público "Criar minha loja" (modelo de 3 links, abaixo) cria
só lojas novas com slug livre — nunca define senha da Brasa nem de loja
existente. O Render gera os tokens; só a Sabrina os lê no
painel do Render. A teste.01 segue acessível com a senha de teste, com
rate-limit/lockout ativo.

## Testes executados (evidência)

`npm test` — **60 passaram, 0 falharam** em 09/12/2026 à noite, após o
modelo de 3 links (antes: 40/40 após o Pix real do Asaas; 28/28 após o
upload de fotos; detalhes em `tests/RESULTADOS.md`).
Destaques: pedido Burger de Teste com 3 ovos + bacon + refrigerante com
preço adulterado no corpo (`priceCents: 1`) retornou **201 com total
recalculado R$ 46,90** (subtotal 4190 + entrega 500); acompanhamento sem
código 400, código errado 404, código certo 200; primeiro acesso da Brasa
sem token **403** e com token 200; senha errada 401, senha de teste 200;
isolamento 403; 6ª tentativa errada **429** e senha certa bloqueada no
lockout; financeiro hoje/7d/30d = 9380 (seed + pedido do teste), ticket
médio 4690; `cardapio.*` responde 404 para o painel e `painel.*` é
`noindex`. Dois bugs reais foram encontrados e corrigidos pela suíte
(limite padrão de pedidos e rota de ajuste de estoque).

Limite da verificação: testes são HTTP automatizados contra o servidor
local; não houve inspeção visual em navegador real nesta entrega.

## Lacunas em relação à versão do Muse

- ~~3D realista completo não portado~~ — **feito em 09/12/2026** (ver
  "Visual" acima): burger 3D realista com adicionais empilhando por
  quantidade, carregamento preguiçoso e reserva em camadas sem WebGL.
- ~~Fotos de refrigerante e brownie são placeholders rotulados; upload de
  fotos pelo painel ainda não existe.~~ — **feito**: fotos reais em
  08/12/2026 e, em 09/12/2026, upload de foto pelo painel do dono
  (JPG/PNG/WebP validado por assinatura do arquivo, até 2 MB, reduzido no
  navegador para até 1200 px, guardado no banco por loja e servido em
  `/api/uploads/<id>`; produto só aceita foto da própria loja; trocar ou
  excluir o produto apaga a foto antiga). Suíte: **28/28**.
- Estoque/pedidos da Brasa não exportados (exigem a senha da Sabrina, não
  usada); a senha dela no externo nasce no primeiro acesso com token.
- ~~Pagamento real (Asaas) é stub até a conta existir.~~ — **Pix real
  implementado em 09/12/2026 à noite** (falta só ligar com a conta da
  Sabrina; ver seção abaixo). ~~WhatsApp automático (Meta) segue stub até a
  conta existir.~~ — **fluxo completo implementado em 09/12/2026** (modelo
  de 3 links, abaixo): sem credenciais da Meta, o pedido vai por wa.me
  preenchido; com credenciais, envio automático com botões + webhook.
  Falta só a conta WhatsApp Business para ligar o automático.
- Adaptador Postgres pendente: o blueprint provisiona o Postgres gratuito,
  mas o runtime do teste é SQLite efêmero (dados resetam); produção durável
  hoje = SQLite em disco persistente/volume.

## O que falta para publicar o teste (conta da Sabrina)

1. Aprovar o envio do repositório Git local (commit inicial pronto, sem
   remoto) para um repositório GitHub dela.
2. Criar a conta gratuita no Render e aplicar o Blueprint (`render.yaml`).
3. Abrir o endereço temporário e conferir `/loja/teste-01`,
   `/loja/brasa-burger` e `/painel/` (login `teste.01` / `teste00`).
4. Ler o `SETUP_TOKEN` no Render e definir a senha da Brasa.
5. Compartilhar o link do teste avisando dos limites do gratuito
   (dorme após 15 min, dados de teste resetam, Postgres gratuito expira
   em 30 dias).
6. Depois: domínio + plano pago + subdomínios, e trocar a senha de teste
   antes do primeiro cliente real.

## Pix real (Asaas) — implementado em 09/12/2026 à noite

Fluxo completo, conferido contra a documentação oficial do Asaas
(docs.asaas.com) em 09/12/2026:

- **Customer obrigatório:** o Asaas exige `name` + `cpfCnpj` para criar o
  pagador antes de cobrar. Com o gateway ativo, o checkout pede CPF/CNPJ
  (validado no navegador e no servidor, com dígitos verificadores); o
  documento é usado só na chamada ao Asaas e **não fica salvo** — o banco
  guarda apenas um hash SHA-256 para reutilizar o customer por loja
  (tabela `asaas_customers`). Sem gateway, o campo nem aparece.
- **Cobrança + QR:** `POST /payments` (billingType PIX, valor recalculado
  no servidor, externalReference = código do pedido) e
  `GET /payments/{id}/pixQrCode`; payload (copia-e-cola), imagem base64 e
  expiração ficam no pedido (colunas novas via migração compatível em
  `src/db.js`, testada contra banco antigo sem as colunas). Se o QR falhar
  na criação, o acompanhamento tenta de novo ao ser consultado.
- **Cliente:** após o pedido, QR Code + botão "Copiar código Pix" +
  "Aguardando pagamento", com atualização automática a cada 4 s até
  "Pagamento confirmado"; vencido/cancelado/erro mostram o caminho (novo
  pedido ou WhatsApp da loja). Sem chave, o aviso honesto de pagamento
  ainda não ativo permanece — nenhum QR falso.
- **Webhook:** `POST /api/payments/asaas/webhook` com token
  (`asaas-access-token`, comparação em tempo constante). RECEIVED/CONFIRMED
  → `pago`; OVERDUE → `vencido`; DELETED → `pagamento_cancelado`; estorno →
  `estornado`. Evento de vencimento/cancelamento nunca "despaga" um pedido
  já pago.
- **Prova:** a suíte sobe um Asaas falso local (mock HTTP em
  `tests/smoke.mjs`) e cobre customer+cobrança+QR, reuso de customer, CPF
  ausente/inválido recusado, dinheiro sem CPF, QR exposto no
  acompanhamento, webhook pago/vencido/cancelado, token errado 401 e stub
  sem chave sem QR. **40 passaram, 0 falharam.**

**Para ligar (conta da Sabrina, nada foi criado nem cobrado):** criar a
conta Asaas e cadastrar uma chave Pix nela (sem chave Pix cadastrada, o QR
dinâmico vale só até 23:59 do dia e o Asaas avisa que esse atalho será
descontinuado); gerar a chave de API do sandbox, colocar em
`ASAAS_API_KEY` com `ASAAS_SANDBOX=true`; cadastrar o webhook no Asaas
para `https://<dominio>/api/payments/asaas/webhook` com um token em
`ASAAS_WEBHOOK_TOKEN`; testar um pedido Pix no sandbox; depois trocar
para a chave de produção (`ASAAS_SANDBOX=false`). Custo: sem mensalidade;
taxa por Pix recebido — a página oficial de preços estava em teste A/B
(R$ 1,59–R$ 2,15; leitura de 05/12/2026: R$ 2,15, ou R$ 1,08 nos 3
primeiros meses) — confirmar o valor na conta e planejar pelo pior caso.
Evolução futura: subconta Asaas por loja (cada loja recebe na própria
conta, com split), em vez da chave única da plataforma.

## Modelo de 3 links — implementado em 09/12/2026

Especificação da Sabrina (09/12/2026 22:23): um link de controle total
dela sobre o multitenant, um link para o dono se cadastrar e cuidar da
loja dele, um link para o cliente pedir — com o pedido caindo no
WhatsApp da loja. Implementado na versão externa, sem publicar nada:

1. **Super-admin (`/admin`; `admin.<domínio>` no modo subdomínios)** —
   login com `PLATFORM_ADMIN_TOKEN` (sessão própria com hash no banco,
   lockout por IP; em PUBLIC_TEST o `SETUP_TOKEN` também abre). Lista
   todas as lojas com status ativa/suspensa, pedidos, faturamento e
   avaliação por loja; totais da plataforma; suspender/reativar (loja
   suspensa: cardápio público responde 403 com aviso de indisponível,
   pedidos recusados, login e sessões do dono bloqueados, loja fora da
   lista pública); redefinir a senha do dono (encerra as sessões dele).
   Token de dono de loja não entra no admin (401 testado).
2. **Cadastro + painel do dono (`/painel/`)** — botão "Criar minha loja":
   nome, endereço (slug único validado, com sugestão automática), tipo
   (hamburgueria/pizzaria/restaurante/outro), WhatsApp e senha criada
   pelo dono. A loja nasce isolada, com as categorias iniciais do tipo, e
   o dono cai direto no painel dela (cardápio, fotos, preços, estoque,
   financeiro, avaliações). Slug de loja existente — inclusive
   `brasa-burger` — retorna 409: o cadastro nunca define senha da Brasa
   nem de outra loja, e a trava do `SETUP_TOKEN` segue valendo.
   Isolamento testado: dono novo lê só a loja dele (403 na alheia).
3. **Cliente (`/loja/<slug>`)** — como antes (cardápio, 3D, adicionais
   com quantidade, checkout, Pix Asaas/cartão/dinheiro), agora com a
   nota média da loja no topo e aviso claro se a loja estiver suspensa.
   Nenhuma referência a painel/admin no código do cliente (grep na
   suíte); `cardapio.*` responde 404 para `/painel` e `/admin`.

**Pedido no WhatsApp da loja.** Ao confirmar, o servidor salva o pedido
(preço recalculado no servidor, como sempre) e monta o formulário
completo: loja, número e código do pedido, itens com adicionais e
quantidades, observações, subtotal, taxa de entrega, total, método de
pagamento, nome/telefone/endereço do cliente.

- **Sem API da Meta (hoje):** o checkout mostra o botão "Enviar pedido
  para o WhatsApp da loja", que abre o wa.me da loja com o formulário
  preenchido. Status: o painel gera o wa.me do cliente com a mensagem
  pronta. Nada é fingido como envio automático.
- **Com API do WhatsApp Business (credenciais por loja via variáveis
  `WHATSAPP_TOKEN_<SLUG>`/`WHATSAPP_PHONE_NUMBER_ID_<SLUG>`, desenho
  Tech Provider do pacote de 08/12):** o servidor envia o formulário
  para a loja + mensagem com os botões "Confirmar recebido", "Em
  preparação" e "Saiu para entrega". Os botões voltam pelo webhook
  (`/api/whatsapp/webhook`, verificação da Meta + assinatura opcional
  com `WHATSAPP_APP_SECRET`); só avança status se o remetente for o
  número da loja e só para a frente. Cada status avisa o cliente pelos
  modelos do pacote: `pedido_recebido`, `pedido_em_preparo`,
  `pedido_saiu_entrega`, `pedido_entregue` (e `pedido_cancelado`).
  Transições do painel também ficaram estritas (pular de "novo" para
  "saiu" retorna 409).
- **Avaliação:** após "entregue", o cliente recebe "Avalie a loja" com o
  link `/loja/<slug>/avaliar/<código>` (1–5 estrelas + comentário
  opcional; só quem comprou, uma única vez; antes da entrega retorna
  409). A média aparece no cardápio e na aba Loja do painel, com as
  últimas avaliações; o pedido avaliado mostra as estrelas no painel.

**Testes novos (suíte 60/60):** formulário WhatsApp campo a campo com
total recalculado; cadastro de pizzaria + categorias + isolamento +
slug duplicado/Brasa recusados; admin sem token e com token de dono
recusados; suspensão bloqueando cardápio/pedido/login/sessão e
reativação; redefinição de senha; cadeia de status com pulo recusado;
avaliação só após entrega, uma vez, refletindo no cardápio e no painel;
servidor D com uma Meta falsa local provando envio do formulário +
botões, verificação do webhook, botão avançando o status, número
estranho ignorado, modelos de status e link de avaliação; subdomínio
`admin.*` servindo só o super-admin com noindex.

**O que continua dependendo de contas externas:** WhatsApp 100%
automático exige a conta WhatsApp Business/Tech Provider da Meta
(pacote de 08/12) com os modelos aprovados; Pix real exige a conta
Asaas. Sem elas, o fluxo funciona com wa.me manual e Pix stub honesto.
Nada foi publicado nem enviado ao GitHub nesta entrega; as novidades
entram no TESTE02 junto da retomada da publicação.
