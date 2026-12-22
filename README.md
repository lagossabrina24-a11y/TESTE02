# Cardápio Digital — versão externa implantável

Plataforma multi-tenant de cardápio digital para hamburguerias, pizzarias e
restaurantes: cardápio do cliente com adicionais em quantidade, checkout e
acompanhamento; painel do dono separado com pedidos, salão (mesas e comandas),
financeiro, estoque e lista de mercado; API que recalcula todo preço no servidor.

Esta versão foi construída para publicar **sem depender do Muse**, primeiro
em endereço temporário de hospedagem (teste público sem domínio) e depois nos
2 links públicos com domínio próprio. Nada aqui registra domínio, contrata
hospedagem ou gasta dinheiro por si só.

## Para os sócios testarem (nova versão, 22/12/2026)

Quando o link público estiver publicado (Cloudflare Workers + D1, gratuito
e sem cartão — roteiro em `cardapio-digital-cloudflare/README.md`), é só
abrir o link: a **página inicial** da plataforma tem **Criar conta** e
**Entrar** para donos de estabelecimento, além da demonstração.

- **Criar conta:** cadastra a loja (nome, endereço do cardápio, tipo,
  WhatsApp e senha de 8+ caracteres) e cai direto no painel da própria
  loja. É multitenante de verdade: cada dono só vê os dados da sua loja,
  guardados no banco (D1 na Cloudflare, SQLite na versão Node).
- **Loja de demonstração:** cardápio em `/loja/brasa-burger` e
  `/loja/teste-01`; painel de teste em `/painel/` com loja `teste.01` e
  senha `teste00` (conta pública de teste, com dados financeiros de
  demonstração marcados `[demo]` — trocar/suspender antes de uso real).
- **Cliente** pede em `/loja/<endereço-da-loja>` — nessa tela não existe
  nenhum caminho para painel ou administração.
- **Taxa de serviço de R$ 0,99** em toda finalização de pedido pelo
  cliente (entrega e retirada), calculada no servidor e mostrada no
  checkout, no total, no WhatsApp da loja e separada no financeiro.
  Comanda de salão não recebe essa taxa. Pedido lançado manualmente pelo
  dono nasce com a taxa, e ele pode desmarcar (ex.: balcão).
- **Financeiro completo:** lançamentos de despesas/receitas, resumo por
  mês, comparativo com o mês anterior ou mês escolhido e, embaixo das
  informações, o chat **"Pergunte ao financeiro"** num cartão próprio
  delimitado (histórico + campo dentro da caixa) — análise automática e
  determinística dos dados reais da loja (sem custo externo), que responde
  por exemplo "o que eu gastei a mais neste mês em comparação ao mês passado?".
- **Operação:** quadro de pedidos estilo iFood com tempo de espera e
  lançamento manual (telefone/balcão/WhatsApp); mesas e comandas com
  tempo no local, "sem pedido ainda" e tempo desde o último pedido;
  estoque com custo e alerta de baixo; lista de mercado com preço
  estimado/pago que pode gerar despesa e entrada no estoque.
- **Correções e sugestões:** abrir uma issue neste repositório usando os
  modelos "Correção" ou "Sugestão de melhoria" (`.github/ISSUE_TEMPLATE/`).
  Não colocar senhas reais nem dados de clientes nas issues.

Limites honestos: Pix real depende da conta Asaas e WhatsApp automático
depende da API oficial do WhatsApp Business — nenhum dos dois está ligado
ainda; hoje o pedido vai pelo botão que abre o WhatsApp da loja com o
formulário completo preenchido.

## Painel com menu lateral, personalização e importação (22/12/2026)

- **Menu lateral** no painel (fixo no desktop, drawer no celular): Pedidos,
  Financeiro, Mesas e Comandas, Produtos, Categorias, Adicionais, Estoque,
  Lista de Mercado, WhatsApp, Personalização, Importar Cardápio e
  Configurações — só abas reais, sem funções falsas.
- **Abrir/fechar loja** no topo do painel, persistido por loja e imposto no
  servidor: loja fechada mostra aviso no cardápio e recusa pedido do cliente
  (HTTP 409); pedido manual do dono continua permitido.
- **Personalização por loja**: **Tema do cardápio** (`atual`, `padrao-azul`,
  `acai-roxo`, `hamburguer-laranja`, `hotdog-vermelho`; variáveis CSS no
  cardápio do cliente), layout de produtos `lista`/`grade`, logo via upload
  da própria loja e QR Code do cardápio (baixar PNG, compartilhar no
  WhatsApp, copiar link, logo no centro, cor do tema; biblioteca via CDN
  sob demanda, com fallback mostrando o link). Botão "Ver cardápio público".
- **Tema da dashboard** (seção separada na Personalização): claro/escuro +
  cor de destaque (paleta pronta ou seletor de cor `#rrggbb` validado no
  servidor), persistido por loja (`dashboard_theme`/`dashboard_accent`,
  padrão claro + `#ea580c` = visual atual) e aplicado via variáveis CSS ao
  painel inteiro, com texto legível nos dois temas. Só nas settings do
  dono — não vai no payload público nem muda o cardápio do cliente.
- **Importar cardápio por foto — automático com progresso**: anexou a foto,
  o OCR no navegador (Tesseract.js via CDN, português, sem chave/custo) lê,
  organiza e **sobe sozinho**, com barra de progresso, etapas (lendo a foto
  → organizando categorias e preços → subindo para o cardápio → pronto),
  tempo estimado em segundos com contagem regressiva e tela final
  "Cardápio digital pronto" (resumo + botão "Ver cardápio"). Texto colado
  sobe pelo mesmo fluxo; erro de OCR mostra mensagem honesta e oferece o
  texto colado. A conferência editável virou opção ("revisar antes de
  subir", desligada por padrão). Segurança: item/adicional **sem preço
  legível não sobe com preço inventado** — fica fora e aparece no resumo
  final ("não subiu por falta de preço") para completar em Produtos.
  **Deduplicação**: categoria com o mesmo nome é reaproveitada e produto com
  o mesmo nome na mesma categoria (sem acento/caixa) não entra de novo nem
  atualiza o preço do existente — volta em `duplicates` no resumo; importar
  a mesma foto duas vezes não duplica (preço se muda em Produtos).
- **IA do WhatsApp**: toggle por loja que guarda a preferência. Honestidade:
  **não conectado — depende da API oficial do WhatsApp Business**; enquanto
  não conectar, nada responde automaticamente pelo número da loja.
- API: `GET/PUT /api/owner/store/settings` e `POST /api/owner/menu/import`
  (sessão do dono define a loja; aliases com id da loja também funcionam).
  Payload público do cardápio inclui `theme`, `productLayout`, `logoUrl` e
  `isOpen` (na loja e no topo); `dashboardTheme`/`dashboardAccent` ficam só
  nas settings do dono. A importação responde `created` + `skipped`
  (sem preço, fora) + `duplicates` (já existia) + `categoriesReused`.
  Migração compatível adiciona `theme`, `product_layout`, `logo_upload_id`,
  `is_open`, `whatsapp_ai_enabled`, `dashboard_theme`, `dashboard_accent`.

## Arquitetura — dois modos, mesmo código

**Modo serviço único (teste público sem domínio)** — `SERVICE_MODE=single`
Um endereço só (ex.: `cardapio-digital-teste.onrender.com`) serve tudo:

| Endereço | Quem usa |
|---|---|
| `/loja/<slug>` | Cliente da loja (só cardápio, pedido e acompanhamento) |
| `/painel/` | Dono (login obrigatório, fora dos buscadores — `noindex`) |
| `/api/*` | API que valida tudo |

O app do cliente (`public/cliente/`) é um conjunto de arquivos separado e
não contém código, rota nem referência ao painel. O painel
(`public/painel/`) é outro app, servido só na rota dele.

**Modo subdomínios (depois do domínio)** — `SERVICE_MODE=auto` + `BASE_DOMAIN=seudominio.com.br`

| Endereço | Quem usa |
|---|---|
| `cardapio.seudominio.com.br/loja/<slug>` | Cliente |
| `painel.seudominio.com.br` | Dono (`noindex`, `robots.txt` bloqueado) |
| `api.seudominio.com.br` | API |

Nesse modo o servidor separa pelo Host: quem chega pelo endereço do cliente
recebe 404 em qualquer caminho do painel.

## Segurança

- **Preço sempre no servidor:** o navegador manda só produto, adicional e
  quantidade. Qualquer preço enviado pelo cliente é ignorado (testado).
- **Senha do dono com hash forte:** scrypt (`node:crypto`), nunca em texto puro.
- **Sessão com expiração** (12 h por padrão), cookie `HttpOnly`, token com
  hash guardado no banco.
- **Bloqueio por tentativas:** 5 senhas erradas em 15 min bloqueiam o login
  daquela loja naquele IP (HTTP 429), inclusive para a senha certa.
- **Isolamento multi-tenant:** a sessão de uma loja recebe 403 ao tentar ler
  ou alterar dados de outra loja, em todas as rotas do dono.
- **Acompanhamento com código:** o cliente acompanha com código aleatório
  (`XXXX-XXXX`), nunca só pelo número do pedido.
- **Auditoria:** mudanças de preço, status e dados da loja ficam registradas.

### Modo PUBLIC_TEST (teste público)

Com `PUBLIC_TEST=true` (já definido no `render.yaml`):

- A loja **teste.01** entra no seed com a senha de teste em hash, pronta
  para qualquer pessoa testar o painel: loja `teste.01`, senha `teste00`
  (senha só de teste — trocar antes de qualquer uso real).
- A **Brasa Burger (exemplo)** entra no seed só com o cardápio público e
  **sem senha definida — e a definição inicial fica bloqueada para
  estranhos**: o primeiro acesso exige o `SETUP_TOKEN` (comparação em tempo
  constante). Sem token, ou com token errado, o servidor responde 403 e
  conta a tentativa no bloqueio. Sem `SETUP_TOKEN` configurado, a definição
  fica totalmente bloqueada (fail-closed).
- Criar lojas novas também exige token (`PLATFORM_ADMIN_TOKEN` ou o
  `SETUP_TOKEN`).

**Escolha documentada:** a Brasa foi incluída no seed público (é a vitrine
do cardápio) com a definição de senha protegida por `SETUP_TOKEN`, em vez de
ficar fora do seed. O Render gera o `SETUP_TOKEN` automaticamente
(`generateValue`); a Sabrina lê o valor no painel do Render
(serviço → Environment) e usa uma única vez, no campo "Token de
configuração" do primeiro acesso da Brasa, para definir a senha dela.
Nenhum token passa pelo código nem pelo chat.

## Rodar localmente

Requer Node.js 22.5+ (usa o SQLite embutido `node:sqlite`; zero dependências).

```bash
cp .env.example .env   # opcional; os padrões já funcionam
npm start              # http://localhost:3000  (cliente) · /painel/ (dono)
npm test               # testes HTTP automatizados (sobe servidores temporários)
npm run seed:reset     # apaga o banco local e reaplica o seed
```

Na primeira execução o seed cria as lojas **Brasa Burger (exemplo)**
(cardápio público; primeiro acesso define a senha) e **teste.01**
(senha de teste `teste00`), com o Pedido de teste já no painel
(código de acompanhamento `TEST-0010`).

## Teste público sem domínio (Render)

Caminho para outras pessoas acessarem o original com painel, sem registrar
domínio. A Sabrina autorizou publicar esse teste; os passos abaixo são os
que faltam executar com a conta dela.

### Gratuito (para testar)

1. Enviar este projeto ao repositório **lagossabrina24-a11y/TESTE02**
   (criado pela Sabrina em 08/12/2026, público e vazio; envio autorizado
   por ela no mesmo dia). O envio vai como snapshot de arquivos de texto:
   as fotos `.jpg` viajam embutidas em base64 em `src/assets-data.js` e o
   servidor as entrega em `/assets/<nome>` — o repositório não recebe
   arquivos binários, mas o site publicado mostra as fotos normalmente.
2. No Render: **New → Blueprint**, conectar o repositório. O `render.yaml`
   cria o serviço web gratuito e o Postgres gratuito, com health check em
   `/api/health` e as variáveis já definidas (`PUBLIC_TEST=true`,
   `SETUP_TOKEN` e `PLATFORM_ADMIN_TOKEN` gerados).
3. Aguardar o deploy e abrir o endereço temporário
   `https://cardapio-digital-teste.onrender.com`:
   - cliente: `/loja/teste-01` e `/loja/brasa-burger`;
   - painel: `/painel/` com `teste.01` / `teste00`.
4. Ler o `SETUP_TOKEN` em Environment e definir a senha da Brasa no
   primeiro acesso dela.

**Limites honestos do gratuito:** o serviço dorme após ~15 min sem uso
(o primeiro acesso depois disso demora); o Postgres gratuito expira em
30 dias; o banco do teste roda em SQLite no disco efêmero (`/tmp`), então
**os dados de teste resetam a cada reinício** (o seed reaplica as lojas e o
pedido de teste). É um ambiente de demonstração, não de venda.

### Northflank (tentado em 08/12/2026 — também exigiu cartão)

O Render exigiu cartão de verificação mesmo no plano Free; a Sabrina
escolheu publicar sem cartão no **Northflank Sandbox**, mas ao criar o
serviço ele também exigiu cartão de verificação (conta criada, serviço
não criado, nada cobrado). A rota sem cartão seguinte é o **Railway
Free** (documentação oficial: US$ 5/mês de uso sem cartão; deploy pelo
`railway.json`/`Dockerfile` deste repositório, variáveis iguais às
abaixo, domínio público `*.up.railway.app` gerado no painel). O roteiro
Northflank fica registrado como referência:

1. Conta gratuita no Northflank com o GitHub; projeto + serviço de deploy
   a partir de `lagossabrina24-a11y/TESTE02`, branch `main`, build pelo
   Dockerfile, porta pública **3000**, health check `GET /api/health`.
2. Variáveis: `SERVICE_MODE=single`, `PUBLIC_TEST=true`, `PORT=3000`,
   `DB_PATH=/tmp/cardapio.db`, `TZ_NAME=America/Sao_Paulo`,
   `COOKIE_SECURE=true`; `SETUP_TOKEN` como variável comum (a Sabrina lê
   no painel para o primeiro acesso da Brasa) e `PLATFORM_ADMIN_TOKEN`
   como variável secreta — valores gerados no painel, fora do código.
3. URL pública: a gerada pelo Northflank para o serviço (registrar aqui
   após o deploy). Cliente em `/loja/teste-01` e `/loja/brasa-burger`;
   painel em `/painel/` com `teste.01` / `teste00`.
4. Limites do gratuito: banco SQLite em `/tmp` (dados de teste resetam a
   cada reinício do serviço; o seed reaplica lojas e pedido de teste).
   Conferir no painel se o Sandbox mantém o serviço sempre ligado.

### Pago sempre ligado (para vender)

- Serviço web **Starter** (US$ 7/mês, sempre ligado) + **disco persistente**
  montado em `/data` com `DB_PATH=/data/cardapio.db`: o SQLite fica durável
  sem mudar código. Preço do disco é por GB — conferir no painel do Render.
- Alternativa: Postgres pago (a partir de US$ 6/mês + armazenamento) depois
  que o adaptador Postgres for implementado e testado (ver "Banco de dados").
- Custo de referência do plano já aprovado: Render fixo em torno de
  US$ 13,30/mês ≈ R$ 75,58 (cotação de 08/12/2026).

### Railway (alternativa)

O `railway.json` já aponta para o `Dockerfile`. No Railway: New Project →
Deploy from GitHub repo; adicionar um **Volume** em `/data` e definir
`DB_PATH=/data/cardapio.db`, `SERVICE_MODE=single`, `PUBLIC_TEST=true`,
`SETUP_TOKEN` e `PLATFORM_ADMIN_TOKEN` (valores gerados por você, guardados
só no painel do Railway). Health check: `/api/health`.

## Depois: os 2 links públicos com domínio

1. Registrar o domínio (decisão pendente da Sabrina) e apontar o DNS:
   - `cardapio` → CNAME para o serviço (Render/Railway);
   - `painel` → CNAME para o mesmo serviço;
   - `api` → CNAME para o mesmo serviço.
   (Nos dois provedores, adicionar os 3 domínios personalizados no serviço;
   o HTTPS é emitido automaticamente.)
2. Definir `BASE_DOMAIN=seudominio.com.br` e `SERVICE_MODE=auto`.
3. Testar: cliente em `cardapio.../loja/<slug>`, dono em `painel...`,
   `cardapio.../painel` respondendo 404.
4. Entregar a cada dono só o link do cardápio da loja dele para divulgar;
   o link do painel e a senha vão só para ele.

## Banco de dados

- **Hoje:** SQLite via `node:sqlite` (embutido, sem instalar nada), arquivo
  em `DB_PATH`. Todo o SQL está em `src/db.js` e `src/api.js`.
- **Postgres:** o blueprint do Render já provisiona o Postgres gratuito,
  mas o adaptador ainda **não** está implementado — por isso `DATABASE_URL`
  não é ligada ao serviço (o servidor avisa com erro claro se ela apontar
  para Postgres). A migração é trocar a camada em `src/db.js` por um
  adaptador `pg` com a mesma interface e adaptar o DDL
  (`INTEGER PRIMARY KEY` → `BIGSERIAL`, timestamps → `TIMESTAMPTZ`).
  Enquanto isso, produção durável = SQLite em disco persistente/volume.
- **Backup:** com SQLite, copiar o arquivo do banco (e `-wal`) com o serviço
  parado ou via snapshot do disco/volume; guardar cópia fora do provedor.
  Com Postgres (futuro): backups automáticos do provedor + `pg_dump` periódico.

## Pagamento e WhatsApp (stubs honestos)

- **Asaas:** sem `ASAAS_API_KEY`, Pix/cartão ficam registrados como
  `aguardando_pagamento` com referência `stub-sem-gateway` — **nenhuma
  cobrança real acontece**. Com a chave e `ASAAS_SANDBOX=true`, o código
  cria a cobrança no sandbox; o webhook `POST /api/payments/asaas/webhook`
  marca o pedido como pago. Taxas de referência (conferir na conta):
  Pix em torno de R$ 1,99–2,15 por transação após período promocional.
- **WhatsApp:** cada mudança de status registra a mensagem e gera o link
  `wa.me` de envio manual (botão no painel). O envio automático pela API
  Business só tenta enviar se `WHATSAPP_API_TOKEN` e
  `WHATSAPP_PHONE_NUMBER_ID` existirem — até lá, nada de automação prometida.

## Estrutura

```
server.js            Servidor HTTP: separa cliente/painel/API por Host ou rota
src/api.js           API completa (validação, preço no servidor, dono, financeiro)
src/db.js            SQLite (node:sqlite) + schema
src/auth.js          scrypt, sessões, bloqueio por tentativas, auditoria
src/payments.js      Asaas (stub sem chave)
src/whatsapp.js      Mensagens registradas + wa.me (API Business como stub)
src/seed.js          Seed idempotente a partir de seed.json
src/assets-data.js   Fotos dos produtos embutidas em base64 (repo só de texto)
seed.json            Dados exportados do Muse (Brasa pública + teste.01)
public/portal/       Página inicial da plataforma (criar conta / entrar / demonstração)
public/cliente/      App do cliente (sem nenhum código do painel)
src/finance-ai.js    IA financeira determinística (análise dos dados da loja)
cardapio-digital-cloudflare/  Versão Cloudflare Workers + D1 (mesmo comportamento)
.github/ISSUE_TEMPLATE/       Modelos de correção/sugestão para os sócios
public/painel/       App do painel do dono (noindex)
tests/smoke.mjs      Testes HTTP automatizados (73 verificações; Cloudflare: 95)
render.yaml          Blueprint Render (web + Postgres gratuitos, PUBLIC_TEST)
railway.json         Deploy Railway via Dockerfile
Dockerfile           Imagem Node 24
.env.example         Todas as variáveis documentadas
```

## Testes

`npm test` sobe dois servidores temporários (serviço único com
`PUBLIC_TEST=true` e modo subdomínios) e verifica, entre outros: cardápio
carrega; pedido com preço adulterado é recalculado (total R$ 46,90);
acompanhamento exige código; visitante sem `SETUP_TOKEN` não define senha
da Brasa (403); senha errada recusada e senha de teste entra; isolamento
entre lojas (403); lockout após tentativas (429); estoque baixo vai para a
lista de mercado; `cardapio.*` não serve o painel (404) e `painel.*` é
`noindex`. Resultados da última execução em `tests/RESULTADOS.md`.

## Lacunas em relação à versão do Muse

- **3D realista completo:** aqui a prévia do produto é em **camadas**
  (ovo/bacon/queijo empilham conforme a quantidade) sob a foto real. O 3D
  com texturas realistas da versão Muse não foi portado.
- **Fotos:** reaproveitadas as fotos reais do projeto; em 08/12/2026 os
  placeholders de refrigerante e brownie foram substituídos por fotos
  realistas (`refrigerante.jpg`, `brownie.jpg`) — nenhum produto das duas
  lojas resta sem foto. Upload de fotos pelo painel ainda não existe. As
  fotos `.jpg` ficam em `public/cliente/assets/` no projeto local e
  viajam embutidas em base64 em `src/assets-data.js` para o repositório
  de teste (que só recebe texto); trocar uma foto = substituir o `.jpg`
  e regenerar esse arquivo.
- **Brasa Burger:** só o cardápio público foi exportado (estoque, lista e
  pedidos dela exigem a senha da Sabrina, que não foi usada). A senha dela
  no externo é definida no primeiro acesso com `SETUP_TOKEN`.
- **Pagamento real e WhatsApp automático:** stubs estruturados, dependem
  das contas Asaas e Meta (ver acima).
- **Postgres:** adaptador pendente (ver "Banco de dados").
- **Um login por loja:** só a senha do dono (sem usuários/funcionários
  separados) — igual à versão atual do Muse.

## Próximos passos para publicar o teste

1. Enviar este projeto ao repositório `lagossabrina24-a11y/TESTE02`
   (autorizado pela Sabrina em 08/12/2026, incluindo publicar com o
   repositório público).
2. Criar a conta no Render (gratuita) e aplicar o Blueprint (`render.yaml`).
3. Conferir o endereço temporário: `/loja/teste-01`, `/loja/brasa-burger`
   e `/painel/` com o login de teste.
4. Ler o `SETUP_TOKEN` no Render e definir a senha da Brasa.
5. Compartilhar o link do teste com quem vai testar (cliente + painel de
   teste), avisando dos limites do gratuito (sono de 15 min, dados resetam).
6. Depois do teste: decidir domínio e plano pago, ligar os subdomínios e
   trocar a senha de teste antes do primeiro cliente real.
