# Resultados dos testes (tests/smoke.mjs)

Executados em 2026-12-08T05:49:34.501Z

```
PASS A health 
PASS B health 
PASS A cliente na raiz status=200
PASS A código do cliente sem painel app.js do cliente não contém painel nem rotas do dono
PASS A painel por rota com noindex status=200 robots=noindex, nofollow
PASS A rota /loja/teste-01 status=200
PASS A config publicTest {"cardapio":"/loja/{slug}","painel":"/painel","api":"/api"}
PASS A seed lojas brasa.id=1 teste.id=2
PASS A cardápio Brasa carrega Smash Clássico=2490
PASS A pedido recalculado no servidor (adulteração ignorada) status=201 subtotal=4190 fee=500 total=4690
PASS A código de acompanhamento gerado code=MC24-QYKS
PASS A acompanhamento exige código sem=400 errado=404 certo=200
PASS A PUBLIC_TEST bloqueia definir senha sem SETUP_TOKEN semToken=403 tokenErrado=403 code=setup_token_required
PASS A PUBLIC_TEST bloqueia criar loja sem token status=403
PASS A senha errada recusada / senha de teste entra errada=401 certa=200
PASS A dono lista pedidos (seed + novo) qtd=2
PASS A financeiro do dono hoje=9380 7d=9380 30d=9380 ticket=4690
PASS A isolamento multi-tenant teste.01 lendo Brasa -> 403
PASS A status + mensagem WhatsApp com wa.me patch=200 msgs=2
PASS A estoque baixo -> lista de mercado added=1
PASS A primeiro acesso com SETUP_TOKEN funciona firstAccess=200 login=200 pedidos=0
PASS A lockout após tentativas erradas 6a tentativa=429 senha certa bloqueada=429
PASS B cardapio.* só cliente home=200 /painel=404
PASS B painel.* só dono + noindex home=200 robots=noindex, nofollow
PASS B api.* só API status=200
Resultado: 25 passaram, 0 falharam.
```
