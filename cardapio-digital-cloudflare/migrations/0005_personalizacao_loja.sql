-- Personalização por loja (22/12/2026): tema de cores, layout de produtos,
-- logo, abrir/fechar (is_open já existia) e preferência da IA do WhatsApp.
-- Defaults seguros: lojas atuais ficam com o tema 'atual', layout 'lista',
-- sem logo e IA do WhatsApp desligada.
-- As colunas ficam SÓ aqui (não na 0001) para a sequência de migrations
-- funcionar em banco novo. Em banco já existente (produção), o bootstrap do
-- Worker (src/seed.js, ensureSchemaUpgrades via PRAGMA table_info) adiciona
-- as colunas que faltarem na primeira chamada à API, então o deploy
-- automático (push sem rodar migrations) não quebra nem apaga dados;
-- nesse caso esta migration NÃO deve ser aplicada depois pelo wrangler
-- (o SQLite não tem ADD COLUMN IF NOT EXISTS e ela falharia por coluna
-- duplicada). Aplique-a apenas em banco onde o bootstrap ainda não rodou.

ALTER TABLE establishments ADD COLUMN theme TEXT NOT NULL DEFAULT 'atual';
ALTER TABLE establishments ADD COLUMN product_layout TEXT NOT NULL DEFAULT 'lista';
ALTER TABLE establishments ADD COLUMN logo_upload_id INTEGER;
ALTER TABLE establishments ADD COLUMN whatsapp_ai_enabled INTEGER NOT NULL DEFAULT 0;
