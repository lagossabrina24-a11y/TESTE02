-- Tema da dashboard do dono (22/12/2026): escuro/claro + cor de destaque
-- (#rrggbb), por loja. Defaults seguros: lojas atuais ficam com o visual
-- de sempre (escuro + laranja #ff7a1a). Só vale para o painel do dono;
-- não vai no payload público do cardápio do cliente.
-- As colunas ficam SÓ aqui (não na 0001) para a sequência de migrations
-- funcionar em banco novo. Em banco já existente (produção), o bootstrap do
-- Worker (src/seed.js, ensureSchemaUpgrades via PRAGMA table_info) adiciona
-- as colunas que faltarem na primeira chamada à API, então o deploy
-- automático (push sem rodar migrations) não quebra nem apaga dados;
-- nesse caso esta migration NÃO deve ser aplicada depois pelo wrangler
-- (o SQLite não tem ADD COLUMN IF NOT EXISTS e ela falharia por coluna
-- duplicada). Aplique-a apenas em banco onde o bootstrap ainda não rodou.

ALTER TABLE establishments ADD COLUMN dashboard_theme TEXT NOT NULL DEFAULT 'escuro';
ALTER TABLE establishments ADD COLUMN dashboard_accent TEXT NOT NULL DEFAULT '#ff7a1a';
