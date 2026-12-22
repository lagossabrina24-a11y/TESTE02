-- Mesa ocupada/desocupada (22/12/2026): estado manual alternável pelo
-- dono no painel, persistido por mesa. Comanda aberta também marca a
-- mesa como ocupada; fechar/cancelar a última comanda libera.
-- Em banco já existente (produção), o bootstrap do Worker
-- (src/seed.js, ensureSchemaUpgrades) adiciona a coluna na primeira
-- chamada à API; nesse caso esta migration NÃO deve ser aplicada depois
-- pelo wrangler (coluna duplicada). Aplique só em banco onde o bootstrap
-- ainda não rodou.

ALTER TABLE dining_tables ADD COLUMN occupied INTEGER NOT NULL DEFAULT 0;
