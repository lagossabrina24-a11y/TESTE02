# Resultados dos testes (tests/smoke.mjs)

Executados em 2026-12-10T01:30:53.108Z

```
PASS A health 
PASS B health 
PASS A cliente na raiz status=200
PASS A código do cliente sem painel app.js do cliente não contém painel nem rotas do dono
PASS A painel por rota com noindex status=200 robots=noindex, nofollow
PASS A rota /loja/teste-01 status=200
PASS A config publicTest {"cardapio":"/loja/{slug}","painel":"/painel","admin":"/admin","api":"/api"}
PASS A seed lojas brasa.id=1 teste.id=2
PASS A cardápio Brasa carrega Smash Clássico=2490
PASS A pedido recalculado no servidor (adulteração ignorada) status=201 subtotal=4190 fee=500 total=4690
PASS A código de acompanhamento gerado code=VKQQ-5PEM
PASS A stub sem chave: Pix sem QR falso paymentStatus=aguardando_pagamento pixPayload="" pixQrImage=""
PASS A acompanhamento exige código sem=400 errado=404 certo=200
PASS A PUBLIC_TEST bloqueia definir senha sem SETUP_TOKEN semToken=403 tokenErrado=403 code=setup_token_required
PASS A PUBLIC_TEST bloqueia criar loja sem token status=403
PASS A senha errada recusada / senha de teste entra errada=401 certa=200
PASS A dono lista pedidos (seed + novo) qtd=2
PASS A financeiro do dono hoje=4690 7d=9380 30d=9380 ticket=4690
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
PASS A transições recebida→preparo→saiu→entregue (pulo recusado) pulo=409 cadeia=200/200/200/200 posTerminal=409
PASS A avaliação só com código, após entrega, uma única vez cedo=409 codigoErrado=404 estrelas=400 ok=201 repetida=409 media=5/1
PASS A super-admin exige token da plataforma (dono não entra) sem=401 dono=401 loginErrado=401 login=200 pedidosTeste=3 fat=11370
PASS A loja suspensa bloqueada (cardápio, pedido e painel) menu=403 pedido=403 login=403 sessaoAntiga=401
PASS A reativar + redefinir senha pelo super-admin reativar=200 menu=200 reset=200 antiga=401 nova=200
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
PASS B cardapio.* só cliente home=200 /painel=404 /admin=404
PASS B admin.* só super-admin + noindex admin=200 painel/admin=404
PASS B painel.* só dono + noindex home=200 robots=noindex, nofollow
PASS B api.* só API status=200
Resultado: 60 passaram, 0 falharam.
```
