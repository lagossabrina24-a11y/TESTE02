/**
 * Camada de acesso ao D1 — prepared statements assíncronos.
 * Plano gratuito: 50 consultas por invocação do Worker; um batch() conta
 * como uma. As consultas da API foram desenhadas com JOINs e batch para
 * ficar bem abaixo disso.
 */

export async function one(db, sql, ...params) {
  return db.prepare(sql).bind(...params).first();
}
export async function all(db, sql, ...params) {
  const res = await db.prepare(sql).bind(...params).all();
  return res.results || [];
}
export async function run(db, sql, ...params) {
  return db.prepare(sql).bind(...params).run();
}
/**
 * Executa várias escritas em batches; devolve os resultados na ordem.
 * O D1 em produção recusa batch grande demais (D1_BATCH_TOO_LARGE, teto
 * de ~100 statements por batch): a importação da foto da pizzaria gera
 * ~270 inserts de adicionais (13 adicionais × 20 pizzas) e a gravação
 * inteira falhava depois da leitura — "lê mas não envia". Por isso
 * fatiamos em lotes de 50 statements por db.batch(). Cada lote continua
 * transacional; entre lotes, quem chama já tolera reexecução (ex.: a
 * importação deduplica e completa adicionais faltantes ao reimportar).
 */
const BATCH_CHUNK = 50;
export async function batch(db, statements) {
  const results = [];
  for (let i = 0; i < statements.length; i += BATCH_CHUNK) {
    const chunk = statements.slice(i, i + BATCH_CHUNK);
    results.push(...await db.batch(chunk.map(([sql, ...params]) => db.prepare(sql).bind(...params))));
  }
  return results;
}
export function lastId(result) {
  return Number(result?.meta?.last_row_id || 0);
}
/** Várias leituras numa única ida ao banco. Devolve a lista de linhas de
 *  cada uma, na ordem. Cada ida custa a distância até o banco, então a
 *  tela que lê 7 coisas deve fazer 1 viagem, não 7. */
export async function readMany(db, statements) {
  const res = await db.batch(statements.map(([sql, ...params]) => db.prepare(sql).bind(...params)));
  return res.map((r) => r.results || []);
}
