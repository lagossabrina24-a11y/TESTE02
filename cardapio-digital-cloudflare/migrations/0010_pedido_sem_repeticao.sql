-- Chave gerada no aparelho do cliente: reenviar o mesmo pedido (internet caiu)
-- devolve o pedido já criado em vez de criar outro.
ALTER TABLE orders ADD COLUMN client_key TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_key ON orders(establishment_id, client_key) WHERE client_key <> '';
