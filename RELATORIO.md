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
  foto borrada evidente e limpo, modal com foto real + prévia em camadas
  que empilha ovo/bacon/queijo conforme a quantidade.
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
tempo constante; sem token configurado, bloqueado — fail-closed). Criar
lojas também exige token. O Render gera os tokens; só a Sabrina os lê no
painel do Render. A teste.01 segue acessível com a senha de teste, com
rate-limit/lockout ativo.

## Testes executados (evidência)

`npm test` — **25 passaram, 0 falharam** (detalhes em `tests/RESULTADOS.md`).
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

- 3D realista completo não portado (prévia em camadas sob a foto real).
- Fotos de refrigerante e brownie são placeholders rotulados; upload de
  fotos pelo painel ainda não existe.
- Estoque/pedidos da Brasa não exportados (exigem a senha da Sabrina, não
  usada); a senha dela no externo nasce no primeiro acesso com token.
- Pagamento real (Asaas) e WhatsApp automático (Meta) são stubs até as
  contas existirem.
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
