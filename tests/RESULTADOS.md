# Resultados dos testes (tests/smoke.mjs)

Executados em 2026-12-22T19:47:06.773Z

```
PASS A health 
PASS B health 
PASS A portal na raiz (criar conta/entrar/demonstração) status=200 portalJs=3078b
PASS A código do cliente sem painel app.js do cliente não contém painel nem rotas do dono
PASS A painel por rota com noindex status=200 robots=noindex, nofollow
PASS A rota /loja/teste-01 status=200
PASS A CSP do painel libera WASM do OCR e a do cliente segue estrita painelCsp=default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net https://tessdata.projectnaptha.com clienteCsp=default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'
PASS A config publicTest {"cardapio":"/loja/{slug}","painel":"/painel","admin":"/admin","api":"/api"}
PASS A seed lojas brasa.id=1 teste.id=2
PASS A cardápio Brasa carrega Smash Clássico=2490
PASS A pedido recalculado no servidor + taxa R$ 0,99 (adulteração ignorada) status=201 subtotal=4190 entrega=500 taxa=99 total=4789
PASS A código de acompanhamento gerado code=W22C-CMHZ
PASS A stub sem chave: Pix sem QR falso paymentStatus=aguardando_pagamento pixPayload="" pixQrImage=""
PASS A acompanhamento exige código sem=400 errado=404 certo=200
PASS A PUBLIC_TEST bloqueia definir senha sem SETUP_TOKEN semToken=403 tokenErrado=403 code=setup_token_required
PASS A PUBLIC_TEST bloqueia criar loja sem token status=403
PASS A senha errada recusada / senha de teste entra errada=401 certa=200
PASS A dono lista pedidos (seed + novo) qtd=40
PASS A financeiro do dono hoje=4789 7d=4789 30d=50289 ticket=4191
PASS A isolamento multi-tenant teste.01 lendo Brasa -> 403
PASS A upload de foto do dono (auth + validação + entrega) semAuth=401 invalida=400 upload=201 get=200 tipo=image/png
PASS A produto com foto enviada aparece no cardápio criacao=201 image=upload:1
PASS A foto de outra loja/inexistente recusada status=400
PASS A status + mensagem WhatsApp com wa.me patch=200 msgs=3
PASS A estoque baixo -> lista de mercado added=1
PASS A primeiro acesso com SETUP_TOKEN funciona firstAccess=200 login=200 pedidos=0
PASS A lockout após tentativas erradas 6a tentativa=429 senha certa bloqueada=429
PASS A formulário WhatsApp completo p/ a loja (wa.me sem API) channel=manual_wa_me link=https://wa.me/5511999990000?text=%F0%9F%9B...
PASS A cliente: botão WhatsApp + avaliação, sem painel/admin app.js/index do cliente com WhatsApp e avaliação, sem referências internas
PASS A página do super-admin com noindex status=200
PASS A cadastro de loja nova (pizzaria) com categorias iniciais status=201 cats=Pizzas,Bebidas,Sobremesas
PASS A cadastro não invade loja existente nem define senha da Brasa dup=409 brasa=409 kind=400 senhaCurta=400 brasaComSenha=true
PASS A dono novo isolado (só a loja dele) propria=200 alheia=403 escritaAlheia=403
PASS A salão exige dono e setup cria mesas 1 a 8 (loja nova já nasce com mesas) semAuth=401 outraLoja=403 criadas=8 deNovo=0 mesasPizza=8
PASS A comanda: item com adicionais recalculado no servidor (adulteração ignorada) e remoção burger+adicionais=3590 comRefri=4790 aposRemover=3590
PASS A mesa ocupada com 2 comandas, transferência e exclusão só de mesa livre ocupada=true comandas=2 aberto=4190 transferiu=Mesa 2 excluirOcupada=409 excluirLivre=200
PASS A salão isolado: produto/mesa de outra loja e fechamento por outro dono recusados produtoAlheio=400 mesaAlheia=404 fecharAlheio=403
PASS A fechar comanda entra no financeiro; cancelada não; encerrada não aceita item hojeAntes=4789 hojeDepois=8379 vendas=1->2 salaoHoje=3590
PASS A transições recebida→preparo→saiu→entregue (pulo recusado) pulo=409 cadeia=200/200/200/200 posTerminal=409
PASS A avaliação só com código, após entrega, uma única vez cedo=409 codigoErrado=404 estrelas=400 ok=201 repetida=409 media=5/1
PASS A super-admin exige token da plataforma (dono não entra) sem=401 dono=401 loginErrado=401 login=200 pedidosTeste=41 fat=164260
PASS A loja suspensa bloqueada (cardápio, pedido e painel) menu=403 pedido=403 login=403 sessaoAntiga=401
PASS A reativar + redefinir senha pelo super-admin reativar=200 menu=200 reset=200 antiga=401 nova=200
PASS A taxa R$ 0,99 também na retirada (preço falso ignorado) subtotal=1990 entrega=0 taxa=99 total=2089
PASS A financeiro mensal + seed demo (resumo, anterior, comparativo, legados) mes=2026-12 despesas=695000 anterior=662000 taxas=1287 demo=6
PASS A IA comparativo de gastos confere com o financeiro (seed) atual=695000 anterior=662000 delta=33000
PASS A IA maior categoria/taxas/estoque/mês nomeado/desconhecida/isolamento nomeado=2026-11 maior=Ingredientes/Mercado taxas=1287 estoque=estoque_baixo outraLoja=403
PASS A despesas CRUD + validação + isolamento (404 outra loja) criar=201 kind=400 valor=400 data=400 outraLoja=404 editar=200 excluir=200
PASS A mesa tempos: sem pedido -> com item (openedAt/lastOrderAt/hasOrdered) semPedido=false/null comItem=true/2
PASS A pedido manual com taxa (padrão) e sem taxa (desmarcada), preço do servidor comTaxa=2889 semTaxa=600 outraLoja=403
PASS A lista comprar -> despesa + estoque sem duplicar (409 na repetição) comprar=200 repetir=409 despesas=1 estoque=2/6000
PASS A settings salva e reflete no payload público (isolamento) tema=acai-roxo layout=grade logo=/api/uploads/1 outraLoja=atual/null
PASS A tema/layout inválidos recusados sem alterar tema=400 layout=400 mantido=acai-roxo/grade
PASS A logo de outra loja recusada status=403 logoPizza=null
PASS A loja fechada recusa pedido do cliente (409) mas aceita manual fechar=200 cliente=409 manual=201
PASS A reabrir loja volta a aceitar pedido do cliente reabrir=200 pedido=201
PASS A toggle IA do WhatsApp persiste (sem fingir conexão) ligado=true conectado=false outraLoja=false
PASS A importação cria categorias/produtos/adicionais com isolamento status=201 criados={"categories":1,"products":2,"addons":2} produto=2490 adicionais=2
PASS A importação rejeita preço inválido sem criar nada parcialmente negativo=400 quebrado=400
PASS A parser estrutura categorias/produtos/preços/adicionais cats=LANCHES,BEBIDAS smash=2490 adicionais=[{"name":"Ovo frito","priceCents":300,"maxQty":3,"needsConfirm":false},{"name":"Bacon crocante","priceCents":500,"maxQty":1,"needsConfirm":false}]
PASS A parser marca item sem preço como confirmar xSalada={"name":"X-Salada","priceCents":null,"description":"","addons":[],"needsConfirm":true,"confirm":true} pending=[{"category":"LANCHES","product":"X-Salada"}]
PASS A tema da dashboard salva por loja, normaliza cor e não vaza p/ o público teste=escuro/#2563eb pizza=claro/#ea580c publico=false
PASS A tema/cor da dashboard inválidos recusados sem alterar tema=400 cores=400,400,400,400,400 mantido=escuro/#2563eb
PASS A tema da dashboard também pela rota com id (volta ao padrão atual) status=200 tema=claro/#ea580c
PASS A importação automática: sem preço fica fora e é reportado (sem inventar) status=201 criados={"categories":1,"products":1,"addons":1} fora=[{"category":"Auto Sem Preco","product":"Com Preço Auto","addon":"Extra Sem Preço","reason":"sem_preco"},{"category":"Auto Sem Preco","product":"Sem Preço Auto","reason":"sem_preco"},{"category":"Só Sem Preço","product":"Nunca Sobe","reason":"sem_preco"}]
PASS A importar de novo não duplica nem muda preço (deduplicação reportada) criados={"categories":0,"products":0,"addons":0} duplicados=3 reaproveitada=1 smash=1x2490
PASS A deduplicação é por loja: outra loja importa o mesmo nome sem afetar a primeira pizza=201/1
PASS A painel menu lateral + personalização/QR/importação/WhatsApp honesto abas=12/12 parser=200
PASS A painel tema da dashboard + importação automática c/ progresso + chat do financeiro embaixo cssEscuro=true chatDepoisDasInfos=true
PASS A cliente aplica tema/layout/logo e aviso de fechado, sem referências internas app.js do cliente com tema/layout/logo/fechado; index limpo
PASS C health 
PASS C config gateway ativo pede CPF {"asaasConfigured":true,"asaasSandbox":true,"pixRequiresCpf":true}
PASS C Pix sem CPF / CPF inválido recusado semCpf=400/cpf_required invalido=400
PASS C Pix cria customer+cobrança+QR status=201 payload=00020126MOCKPIX-pay_mock_1-copia-e-cola customers=1 payments=1 qr=pay_mock_1
PASS C acompanhamento expõe QR e status status=200 paymentStatus=aguardando_pagamento
PASS C customer reutilizado no 2º pedido customers=1 payments=2
PASS C dinheiro não exige CPF status=201 paymentStatus=pagar_na_entrega
PASS C webhook com token errado recusado webhook=401 paymentStatus=aguardando_pagamento
PASS C webhook marca pago webhook=200 paymentStatus=pago
PASS C webhook vencido/cancelado (sem despagar) pago=pago vencido=vencido cancelado=pagamento_cancelado
PASS C tela do cliente tem QR, copia-e-cola e CPF app.js com pixPayload/copiar/aguardando; index com campo CPF
PASS D health 
PASS D pedido cai no WhatsApp da loja com botões de status status=201 canal=whatsapp_api botoes=3
PASS D cliente avisado pelo modelo pedido_recebido template=pedido_recebido
PASS D verificação do webhook da Meta ok=200 errado=403
PASS D botão da loja avança status e avisa cliente (modelo preparo) hook=200 aplicados=1 status=preparando template=pedido_em_preparo
PASS D botão de número estranho ignorado aplicados=0 status=preparando
PASS D saiu/entregue pelos modelos + pedido de avaliação saiu=true entregue=true avaliacao=true
PASS D avaliação pelo link do WhatsApp reflete no cardápio review=201 media=4/1
PASS B cardapio.* só cliente (sem portal) home=200 /painel=404 /admin=404 /portal=404
PASS B admin.* só super-admin + noindex admin=200 painel/admin=404
PASS B painel.* só dono + noindex home=200 robots=noindex, nofollow
PASS B api.* só API status=200
Resultado: 93 passaram, 0 falharam.
```
