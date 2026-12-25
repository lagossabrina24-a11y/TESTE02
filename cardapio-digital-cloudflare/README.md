# Cardápio Digital — Cloudflare Workers + D1

Porte da versão externa (Node) para **Cloudflare Workers + D1**, plano
gratuito e **sem cartão**. Mesmo comportamento da versão Node: modelo de
3 links (cliente, painel do dono, controle da plataforma), pedido com
formulário completo para o WhatsApp da loja, Pix real via Asaas (quando
configurado), avaliação pós-entrega, salão (mesas e comandas no painel),
upload de fotos pelo painel e montagem do lanche com adicionais empilhando em
tempo real.

## Montagem do lanche e importação por foto (25/12/2026)

- **Montagem** (`public/cliente/montagem.js` + `montagem/*.webp`): cada
  ingrediente é uma imagem realista com fundo transparente, todas no mesmo
  ângulo e luz. Cai, empilha, faz sombra e sai na hora. Hoje cobre pão,
  carne, cheddar, queijo prato, mussarela, bacon, ovo e alface. Molhos e
  cremes aparecem num potinho ao lado, com a cor de cada um. O que
  ainda não tem imagem aparece com nome e preço; lanche de outro recheio
  (frango, peixe, calabresa...), pizza, açaí e pratos usam a foto do produto.
- **Ingrediente novo:** salve `<nome>.webp` e `mini-<nome>.webp` em
  `montagem/`, meça em `MEDIDAS` e ensine o nome em `RECONHECER`.
- **Leitor de foto** (`public/painel/menu-ocr.js` + `ocr/`): roda no
  navegador, sem CDN. Corrige foto torta, sombra e fundo escuro, e junta
  nome e preço pela posição na foto. Preço com alinhamento duvidoso não
  sobe: o item volta como "falta de preço".
- **Leitura avançada:** tenta `gemma-4-26b-a4b-it` e, de reserva, o Llama
  3.2 Vision. Só dá para testar com a conta Cloudflare publicada.

Os itens abaixo que citam fotos em camadas descrevem a versão anterior.

Nova versão (22/12/2026):

- **Portal** na raiz (`/` e `/portal/` no endereço workers.dev): criar
  conta (senha mínima de 8 caracteres), entrar, demonstração e recursos.
  É uma superfície separada — o cardápio do cliente nunca aponta para
  portal, painel ou admin. Com domínio próprio, `cardapio.*` continua
  sendo só o cliente (e `/portal` responde 404 nesse host).
- **Taxa de serviço fixa de R$ 0,99** em todo pedido finalizado pelo
  cardápio (entrega e retirada), recalculada no servidor e mostrada no
  fechamento, no acompanhamento, no WhatsApp da loja e no painel.
  Pedido manual do dono nasce com a taxa, mas ele pode desmarcar.
  Comanda do salão **não** recebe taxa de serviço.
- **Pedidos estilo delivery**: quadro por status (Novos / Confirmados e
  preparando / Prontos e saiu / Entregues e cancelados), tempo de espera
  ao vivo, destaque de atraso e lançamento manual (telefone, balcão ou
  WhatsApp) com preço calculado no servidor, sem cobrança automática.
- **Financeiro mensal**: lançamentos de despesas/receitas com categoria,
  resumo do mês, comparativo com outro mês e despesas por categoria.
- **Pergunte ao financeiro**: análise automática e determinística dos
  dados da própria loja (sem chave externa e sem fingir um LLM):
  comparativo de gastos entre meses, maior gasto, faturamento, lucro,
  ticket médio, pedidos, taxas de serviço, produto mais vendido, resumo
  do mês e estoque baixo.
- **Lista de mercado com preços**: estimado e pago; ao comprar, gera a
  despesa no financeiro e a entrada no estoque (com custo unitário),
  sem duplicar em recompra. Estoque com custo unitário e alerta de falta.
- **Salão com tempos**: tempo da mesa no local, último pedido, alerta de
  mesa sem pedido há mais de 15 min e comanda aberta há mais de 2h.
  Cada mesa tem **botão alternável ocupada/desocupada** persistido no
  servidor (`PUT /api/owner/tables/:id/occupied`): abrir comanda marca
  ocupada e encerrar a última libera; desocupar com comanda aberta com
  itens é recusado (409, nada se perde — feche ou cancele antes) e com
  comanda vazia cancela a comanda e libera. **Acessar mesa** leva à
  comanda aberta, onde o dono vê tudo que a mesa pediu e altera
  (adicionar/remover item, mudar quantidade via
  `PUT /api/owner/tabs/:id/items/:itemId`, fechar comanda); preço sempre
  recalculado no servidor e comanda sem taxa de R$ 0,99.
- **Painel com menu lateral** (sidebar no computador, drawer no celular):
  Pedidos, Financeiro, Mesas e Comandas, Produtos, Categorias, Adicionais,
  Estoque, Lista de Mercado, Avaliações, Personalização,
  Importar Cardápio e Configurações. Toggle **abrir/fechar a loja** no
  topo, imposto no servidor: fechada, o cliente vê o aviso e o pedido dele
  é recusado (409); o lançamento manual do dono continua permitido.
- **Personalização por loja**: "Tema do cardápio" (temas de cores `atual`,
  `padrao-azul`, `acai-roxo`, `hamburguer-laranja`, `hotdog-vermelho`
  aplicados ao cardápio do cliente) e "Tema da dashboard" (escuro/claro +
  cor de destaque da paleta ou seletor de cor, só no painel do dono,
  `dashboardTheme`/`dashboardAccent` nas settings, fora do payload
  público), layout lista/grade, logo (upload do painel), **topo da loja**
  (capa com foto de comida borrada, logo/nome em destaque, slogan,
  barra de informações com funcionamento/entrega/chamada "Peça já a
  sua!" e divisor "Nosso Cardápio" — padrão de toda loja, com foto e
  textos padrão do segmento quando o dono não personaliza; capa, slogan,
  horário e chamada editáveis a qualquer momento na aba Personalização,
  valendo na hora no cardápio) e
  **QR Code** do link público (baixar PNG, compartilhar no WhatsApp,
  copiar link, logo no centro opcional, cor do tema; biblioteca via CDN
  sob demanda, com o link como fallback). Endpoints do contrato:
  `GET/PUT /api/owner/store/settings` (e `/api/owner/:id/store/settings`).
- **Importar cardápio por foto (automático, leitura avançada primeiro)**:
  anexou a foto → a **leitura avançada** (Workers AI visão, modelo
  `@cf/meta/llama-3.2-11b-vision-instruct`, binding `[ai]` no
  `wrangler.toml`) lê respeitando colunas/seções — o OCR simples misturava
  as duas colunas de cardápio de pizzaria e gerava lixo e preço absurdo
  ("Presunto R$ 500,00"). Endpoint do dono
  `POST /api/owner/menu/import-photo` (e `/api/owner/:id/menu/import-photo`),
  mesma autenticação do import, foto reduzida no painel (~3 MB máx. em
  base64): devolve só `{categories, model, source:"vision"}` e o painel
  importa pelo fluxo existente, respeitando a revisão opcional. Se a
  leitura avançada estiver indisponível (503 `vision_unavailable`,
  `vision_limit` ou `vision_license_needed`), o painel avisa o MOTIVO na
  tela em português claro (licença pendente pedindo o aceite único da
  dona da plataforma, limite gratuito do dia, foto não aceita, demora ou
  indisponível genérico) e cai para o OCR no navegador (Tesseract.js via
  CDN, português); colar o texto segue o mesmo fluxo automático.
  - **Qualidade mínima para o automático** (painel + servidor, mesmos
    limiares em `assessImportQuality`): leitura de foto só publica
    sozinha com pelo menos 3 produtos válidos com preço, no máximo 40%
    de itens sem preço/barrados e no máximo 25% de nomes
    quebrados/ilegíveis (e sem quase tudo numa categoria genérica com
    mais de 25% de itens ruins). Abaixo disso, NADA é publicado: tela
    "A leitura dessa foto não ficou confiável, nada foi publicado" com
    os números/motivos e opções de tentar outra foto, revisar/editar
    antes de subir ou colar o texto. O servidor impõe a mesma trava
    quando o painel manda `autoPublish:true` (422
    `import_low_quality`); revisão manual e texto colado não passam
    pela trava. Várias fotos
  têm as categorias mescladas. Tempo estimado, contagem regressiva e
  progresso por etapas ("lendo a foto (leitura avançada)"); tela final
  "Cardápio digital pronto" com resumo e botão de ver o cardápio.
  - **Regra de tamanhos**: tabela de tamanhos/preços por categoria (ex.:
    Tradicionais Pequena R$ 35, Média R$ 45, Grande R$ 55) vira UM
    produto por sabor com o preço do MENOR tamanho e adicionais de
    tamanho com a diferença ("Tamanho Média" +R$ 10,00, "Tamanho Grande"
    +R$ 20,00, máx. 1) — o preço no servidor continua exato. Seção de
    adicionais é anexada às categorias principais (pizzas/lanches), não a
    bebidas/doces; sem categoria principal clara, a todos exceto bebidas.
  - **Proteção anti-bugado no servidor** (vale para visão, OCR e texto):
    item sem preço legível não sobe com preço inventado
    (`skippedNoPrice`); preço acima de R$ 300,00 e nome com lixo evidente
    (R$/RS + dígitos, preço embutido tipo 22.80, excesso de símbolos)
    também não sobem automático (`skippedSuspect`, com motivo, na
    resposta, na auditoria e no resumo "não subiu: preço
    suspeito/confirmar"); descrição com R$/outro preço é limpa cortando a
    partir do preço. Reimportar não duplica: categoria existente é
    reaproveitada e produto de mesmo nome na mesma categoria é pulado e
    listado (`skippedDuplicates`). Conferência editável opcional
    ("revisar antes de subir", desligada por padrão). Publica em
    `POST /api/owner/menu/import` (e `/api/owner/:id/menu/import`); preço
    presente mas inválido (negativo/quebrado) recusa tudo sem criar
    parcial.
  - **Custo/limite da visão**: Workers AI no plano gratuito tem 10.000
    neurons/dia na conta, sem cartão; estourou o limite do dia, o
    endpoint responde 503 `vision_limit` e o painel usa a leitura simples
    até virar o dia. A Meta exige aceitar a licença do modelo UMA vez por
    conta antes do primeiro uso: isso **não** é feito automaticamente no
    código. Se cair em `vision_license_needed`, a Sabrina (dona da conta
    Cloudflare) aceita uma vez — pelo painel da Cloudflare (Workers AI →
    modelo `@cf/meta/llama-3.2-11b-vision-instruct`) ou pela chamada de
    aceite da API da Cloudflare — e a leitura avançada passa a funcionar
    nas próximas fotos. Enquanto isso, nada quebra: vale o fallback OCR.
- **Financeiro**: informações em cima e, embaixo, o chat "Pergunte ao
  financeiro" num cartão bem delimitado (borda na cor de destaque, fundo
  próprio, histórico e campo dentro do cartão).
- **WhatsApp da loja**: número editável em Configurações; o pedido vai
  pelo botão wa.me com o formulário completo. A preferência de IA do
  WhatsApp (`whatsapp_ai_enabled`) continua guardada no servidor, sem
  aba própria no painel; nada responde sozinho até a API oficial
  conectar.
- **Migrations 0005/0006** (`theme`, `product_layout`, `logo_upload_id`,
  `whatsapp_ai_enabled`, `dashboard_theme`, `dashboard_accent`): em banco
  já existente o bootstrap do Worker cria as colunas que faltarem (PRAGMA
  table_info, sem apagar dados) — nesse caso não aplicar a 0005/0006
  depois pelo wrangler.
- **Conta de demonstração para sócios**: a loja `teste.01` nasce com a
  senha de teste **`teste00`** (só ela; hash PBKDF2 no seed) e dados
  `[demo]` de financeiro/pedidos dos últimos 3 meses, para abrir o
  painel e testar tudo. A Brasa Burger continua **sem senha** (primeiro
  acesso com `SETUP_TOKEN`). Antes de uso real, troque a senha da
  teste.01 ou suspenda a loja pelo `/admin`.

A versão Node continua em `../cardapio-digital-externo/` e não foi alterada.

## Como publicar

Roteiro completo, pensado para fazer pelo painel (sem comandos):
`workspace/proactivity/cloudflare-2026-12-09/publicar-no-cloudflare.md`

Resumo técnico:

1. Criar a conta Cloudflare (sem cartão; o plano Workers Free é o padrão).
2. Criar o banco D1 `cardapio-digital` e colar o ID em `wrangler.toml`
   (`database_id`).
3. Conectar o repositório GitHub no Workers Builds:
   - **Root directory:** esta pasta (`cardapio-digital-cloudflare`)
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy`
4. Definir os segredos (Settings → Variables and Secrets):
   `SETUP_TOKEN` e `PLATFORM_ADMIN_TOKEN` (obrigatórios para o primeiro
   acesso e para o `/admin`).
5. Abrir o endereço `*.workers.dev`: a raiz mostra o **portal** (criar
   conta / entrar / demonstração). Na primeira chamada à API o Worker
   cria as tabelas e as lojas de exemplo sozinho (Brasa Burger sem
   senha — primeiro acesso com o `SETUP_TOKEN` — e teste.01 de
   demonstração, senha `teste00`, com dados `[demo]`).

Banco D1 já existente (publicado antes desta versão): o Worker aplica o
upgrade sozinho na primeira chamada à API (colunas novas, tabela
`finance_entries`, senha e dados de demonstração, tudo idempotente).
Quem usa o wrangler pode aplicar `npm run db:migrate:remote`, que roda
as migrations `0001`–`0004` em ordem (a `0004` é o upgrade desta
versão, com as datas dos dados `[demo]` relativas ao dia da migration).
Nenhum passo pede cartão: conta, Workers Free, D1 Free e workers.dev
são gratuitos sem cartão.

Com domínio próprio depois: defina `SERVICE_MODE=auto` e
`BASE_DOMAIN=seudominio.com.br` nas variáveis e crie as rotas/domínios
personalizados `cardapio.`, `painel.`, `admin.` e `api.` apontando para
este Worker. A separação por host já está no código (host de cliente
responde 404 para `/painel` e `/admin`).

## Arquitetura

- `src/worker.js` — entrada: separação por host/rotas, cabeçalhos de
  segurança, arquivos estáticos via Workers Assets.
- `src/api.js` — todas as rotas da API com validação no servidor (preço
  sempre recalculado, isolamento entre lojas, lockout de login).
- `src/db.js` — D1 com prepared statements; consultas com JOINs e
  `batch()` para respeitar o limite de 50 consultas por invocação.
- `src/auth.js` — senhas com PBKDF2-SHA256 (WebCrypto), sessões com hash
  no banco, bloqueio por tentativas.
- `src/payments.js` — Asaas Pix (stub honesto sem chave).
- `src/whatsapp.js` — formulário do pedido, botões de status e modelos
  da Meta (wa.me manual sem credenciais).
- `src/finance-ai.js` — IA financeira determinística (função pura, sem
  serviço externo) por trás do "Pergunte ao financeiro".
- `src/menu-vision.js` — prompt e normalização da leitura avançada de
  cardápio por foto (Workers AI visão; função pura, testável em Node),
  com a regra de tamanhos documentada no topo do arquivo.
- `src/seed.js` + `src/schema.js` — bootstrap: cria tabelas, aplica o
  upgrade de colunas em banco antigo, popula as lojas de exemplo e
  garante a demonstração (senha + dados `[demo]`) na primeira abertura.
- `public/portal|cliente|painel|admin` — frontends separados por pasta.
  Os arquivos do cliente não contêm nenhuma referência a
  portal/painel/admin.
- `migrations/` — schema + seed para quem prefere aplicar pelo wrangler
  (`npm run db:migrate:remote`).
- `scripts/build-assets.mjs` — extrai as fotos de `assets-data.js`
  (texto base64; o repositório não carrega binários).

## Variáveis e segredos

Não secretas (já em `wrangler.toml`): `PUBLIC_TEST`, `SERVICE_MODE`,
`TZ_NAME`, `SESSION_TTL_HOURS`, `ADMIN_SESSION_TTL_HOURS`,
`LOGIN_MAX_FAILED`, `LOGIN_WINDOW_MINUTES`, `PBKDF2_ITERATIONS`,
`ASAAS_SANDBOX`. Com domínio: `BASE_DOMAIN`, `PUBLIC_BASE_URL`.

Segredos (painel da Cloudflare ou `wrangler secret put`; nunca no Git):

| Segredo | Para quê |
|---|---|
| `SETUP_TOKEN` | Definir a primeira senha de lojas sem senha (Brasa) |
| `PLATFORM_ADMIN_TOKEN` | Entrar no `/admin` (controle da plataforma) |
| `PASSWORD_PEPPER` | Opcional: mistura extra nas senhas |
| `ASAAS_API_KEY` | Liga o Pix real (sandbox primeiro) |
| `ASAAS_WEBHOOK_TOKEN` | Valida o webhook do Asaas |
| `ASAAS_BASE_URL` | Opcional: sobrescreve a API do Asaas (testes) |
| `WHATSAPP_API_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp Business (piloto com um número) |
| `WHATSAPP_TOKEN_<SLUG>` / `WHATSAPP_PHONE_NUMBER_ID_<SLUG>` | WhatsApp Business por loja (Tech Provider) |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Verificação do webhook da Meta |
| `WHATSAPP_APP_SECRET` | Assinatura do webhook da Meta |
| `WHATSAPP_API_BASE_URL` | Opcional: sobrescreve a Graph API (testes) |

## Limites do plano gratuito que importam aqui

Fontes oficiais conferidas em 09/12/2026 (links no roteiro de publicação):

- **Workers Free:** 100.000 requisições/dia (arquivos estáticos são
  gratuitos e não contam), **10 ms de CPU por requisição** (com
  flexibilidade para estouros raros), 50 subrequisições, script de até
  64 MiB (este Worker tem ~101 KiB; fotos vão como arquivos
  estáticos, não dentro do script).
- **D1 Free:** 5 milhões de linhas lidas/dia, 100 mil escritas/dia,
  5 GB no total (500 MB por banco), 50 consultas por invocação,
  **linha/BLOB de no máximo 2 MB** — por isso cada foto do dono é
  limitada a 1,5 MB (o painel reduz para 1200 px antes).
- **Workers Assets:** 20.000 arquivos por versão, 25 MiB por arquivo.
- **Workers Builds:** 3.000 minutos de build/mês, 1 build por vez.
- **Workers AI (visão do cardápio):** 10.000 neurons/dia no plano
  gratuito, sem cartão. Limite estourado ou licença da Meta ainda não
  aceita na conta → 503 honesto e o painel usa a leitura simples (OCR).
- **Cartão:** nenhum passo (conta, Workers, D1, Builds, workers.dev)
  exige cartão no plano gratuito.

Consequência prática do limite de CPU: as senhas usam PBKDF2 com
20.000 iterações (~5 ms), em vez das 600 mil recomendadas para
servidores comuns, compensado pelo bloqueio de tentativas. No plano
pago (US$ 5/mês, CPU de 30 s), suba `PBKDF2_ITERATIONS` para 600000 —
senhas novas já nascem com o valor novo.

A loja teste.01 é a demonstração pública: nasce com a senha de teste
`teste00` (hash PBKDF2 de 20.000 iterações no seed, só dela) para os
sócios abrirem o painel. Se `PASSWORD_PEPPER` for definido, o Worker
regrava o hash da demonstração com o pepper na primeira abertura.
Troque a senha ou suspenda a loja antes de uso real.

## Testes

`npm test` sobe o Worker localmente (`wrangler dev --local`, D1 local),
um Asaas falso e uma Meta falsa, e roda 127 verificações: taxa de
serviço de R$ 0,99 (entrega, retirada, WhatsApp e manual com/sem taxa),
preço recalculado mesmo com adulteração, portal na raiz, login de
demonstração, financeiro mensal e lançamentos com isolamento, IA
financeira conferindo os números do seed `[demo]`, compra na lista
gerando despesa e estoque sem duplicar, tempos do salão, Pix com QR e
webhook, botões de status do WhatsApp, lockout, cadastro de loja
(senha mínima de 8), super-admin (suspender/reativar/redefinir senha),
avaliação por código, upload de foto, foto estática servida, leitura
avançada por foto (normalização da visão, anti-bugado com
`skippedSuspect`, `import-photo` sem login e 503 honesto sem AI local),
separação
das superfícies e o bootstrap completo a partir de um banco zerado
(incluindo demonstração e financeiro `[demo]` sem migrations).

O que os testes locais **não** provam: o limite real de CPU de 10 ms
em produção (o ambiente local não o aplica), o comportamento visual
no celular, a leitura real do modelo de visão (exige a conta Cloudflare
com a licença da Meta aceita) e as integrações reais com Asaas/Meta.

## Desenvolvimento local

```bash
npm install
npm run build        # extrai fotos + gera seed/schema
npm run dev          # wrangler dev em http://127.0.0.1:8799
npm test             # suíte completa
```

Para testar com segredos locais, crie um `.dev.vars` (fora do Git) com
`SETUP_TOKEN` e `PLATFORM_ADMIN_TOKEN` de teste.
