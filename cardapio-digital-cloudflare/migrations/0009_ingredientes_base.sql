-- Ingredientes base do produto (23/12/2026): o dono cadastra o que ja
-- vem no produto (ex.: pizza de calabresa = molho de tomate, massa,
-- mussarela, calabresa e cebola); o cliente ve montado, pode excluir
-- ingredientes e o pedido registra as remocoes.
-- Em banco ja existente, o bootstrap (src/seed.js) adiciona as colunas
-- na primeira chamada; nao aplicar depois pelo wrangler.

ALTER TABLE products ADD COLUMN base_ingredients TEXT NOT NULL DEFAULT '[]';
ALTER TABLE order_items ADD COLUMN removed_ingredients TEXT NOT NULL DEFAULT '[]';
