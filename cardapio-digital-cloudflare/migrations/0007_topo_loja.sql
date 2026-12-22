-- Topo padrão da loja (22/12/2026): imagem de capa, horário de
-- funcionamento (texto livre) e chamada do topo ("Peça já a sua!").
-- O slogan usa a coluna tagline que já existia. Defaults seguros: lojas
-- atuais ficam sem capa/horário/chamada e o cliente mostra o padrão
-- bonito (foto do segmento + textos padrão).
-- As colunas ficam SÓ aqui (não na 0001) para a sequência de migrations
-- funcionar em banco novo. Em banco já existente (produção), o bootstrap
-- do Worker (src/seed.js, ensureSchemaUpgrades via PRAGMA table_info)
-- adiciona as colunas que faltarem na primeira chamada à API; nesse caso
-- esta migration NÃO deve ser aplicada depois pelo wrangler (o SQLite não
-- tem ADD COLUMN IF NOT EXISTS e ela falharia por coluna duplicada).
-- Aplique-a apenas em banco onde o bootstrap ainda não rodou.

ALTER TABLE establishments ADD COLUMN cover_upload_id INTEGER;
ALTER TABLE establishments ADD COLUMN opening_hours TEXT NOT NULL DEFAULT '';
ALTER TABLE establishments ADD COLUMN hero_call TEXT NOT NULL DEFAULT '';
