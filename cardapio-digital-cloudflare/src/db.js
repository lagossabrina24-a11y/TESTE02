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
/** Executa várias escritas em um único batch; devolve os resultados. */
export async function batch(db, statements) {
  if (!statements.length) return [];
  return db.batch(statements.map(([sql, ...params]) => db.prepare(sql).bind(...params)));
}
export function lastId(result) {
  return Number(result?.meta?.last_row_id || 0);
}
