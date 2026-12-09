// M-Z27/M-Z28 (Carlos 9-dic-2026): marca «⚑ Revisar» en el listado para facturas con respuesta dudosa de Digifact y «Marcar como revisada», que la quita y deja un registro permanente.
// PostgreSQL en memoria con las propuestas y el emulador de PostgREST (JWT firmado): todo pasa por la Data API como en producción.
import assert from "node:assert/strict";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { activarEstablecimientosLocal } from "../src/demo_establecimientos.ts";
import { PERSONAS } from "../src/mundo_practico.ts";
import type { ContextoPeticion } from "../src/identidad_sesion.ts";
import { conDataApi } from "../src/puerto_datos.ts";
import { emularPostgrest, firmarJwt } from "../src/emulador_postgrest.ts";

const SECRETO = "secreto-de-prueba-0123456789-abcdef", APIKEY = "llave-publica-de-prueba", URL = "http://127.0.0.1:54321";
const o = { sanitizeOps: false, sanitizeResources: false };

Deno.test({ name: "Revisar: la factura dudosa se marca en el listado; «Marcar como revisada» la quita y el registro queda para siempre", ...o, fn: async () => {
  const bd = await crearBd(); await prepararBase(bd, { sembrar: true }); await activarEstablecimientosLocal(bd);
  const emu = emularPostgrest(bd.db!, { secreto: SECRETO, apikey: APIKEY });
  let ctx: ContextoPeticion | undefined; const api = conDataApi(bd, { url: URL, apikey: APIKEY, fetch: emu.fetch }, () => ctx);
  let n = 0;
  const como = async (clave: string) => {
    const p = PERSONAS[clave]; const sid = `93000000-0000-0000-0000-${String(++n).padStart(12, "0")}`;
    await bd.ejecutar("insert into auth.sessions (id, user_id, aal) values ($1, $2, 'aal1')", [sid, p.id]);
    const jwt = await firmarJwt({ sub: p.id, role: "authenticated", session_id: sid, aal: "aal1", exp: Math.floor(Date.now() / 1000) + 600 }, SECRETO);
    ctx = { token: null, actor: p.id, empresa: (p as { empresa?: string }).empresa ?? null, jwt };
  };
  const E = PERSONAS.ana.empresa!, A = PERSONAS.ana.id;
  // dos facturas: una confirmada consultando a Digifact (conciliada) y otra todavía sin confirmar
  const doc = async (num: number) => (await bd.filas<{ id: string }>("insert into public.documentos (empresa_id, numero_borrador) values ($1, $2) returning id", [E, num]))[0].id;
  const op = async (d: string, final: "certificada" | "desconocida") => {
    const id = crypto.randomUUID(), t = Date.now();
    await bd.ejecutar(`insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, proveedor, ambiente)
      values ($1, $2, $3, $4, 'hash-de-prueba', '0123456789abcdef', '2026-12-09', 1, '250.00', 'preparada', $5, $5, $6, 0, 'digifact', 'test')`, [id, E, d, crypto.randomUUID(), t, A]);
    await bd.ejecutar("update public.digifact_operaciones set estado = 'enviando', actualizada_ms = $2 where id = $1", [id, t + 1]);
    await bd.ejecutar("update public.digifact_operaciones set estado = 'desconocida', actualizada_ms = $2, resultado = '{\"motivoDesconocido\":\"timeout\"}' where id = $1", [id, t + 2]);
    if (final === "certificada") await bd.ejecutar(`update public.digifact_operaciones set estado = 'certificada', actualizada_ms = $2, resultado = jsonb_build_object('autorizacion', $3::text, 'serie', 'A1', 'numero', '7', 'conciliada', true, 'motivoPrevio', 'timeout') where id = $1`, [id, t + 3, crypto.randomUUID().toUpperCase()]);
    return id;
  };
  const dC = await doc(9001), dD = await doc(9002); await op(dC, "certificada"); await op(dD, "desconocida");
  const marcadas = async () => ((await api.lecturaApi!("documentos_listar", { p_filtros: { tam: 100 } })) as { items: { id: string; revisar?: boolean }[] }).items.filter((x) => x.revisar).map((x) => x.id).sort();

  await como("ana");
  assert.deepEqual(await marcadas(), [dC, dD].sort(), "las dos dudosas salen con «revisar»");
  await assert.rejects(api.lecturaApi!("documento_revisado", { p_documento: dD, p_nota: null }), /sin confirmar/, "una sin confirmar no se marca: primero se consulta a Digifact");
  assert.equal(await api.lecturaApi!("documento_revision", { p_documento: dC }), null);
  const r = await api.lecturaApi!("documento_revisado", { p_documento: dC, p_nota: "Coincide con el portal de Digifact" }) as { nueva: boolean; revisada_por: string };
  assert.equal(r.nueva, true); assert.equal(r.revisada_por, A);
  assert.deepEqual(await marcadas(), [dD], "la revisada ya no sale marcada; la otra sí");
  const v = await api.lecturaApi!("documento_revision", { p_documento: dC }) as { revisada_en: string; revisada_por_nombre: string; nota: string };
  assert.ok(v.revisada_en && v.revisada_por_nombre); assert.equal(v.nota, "Coincide con el portal de Digifact");
  assert.equal((await api.lecturaApi!("documento_revisado", { p_documento: dC, p_nota: "otra" }) as { nueva: boolean }).nueva, false, "repetir no crea otro registro");
  // el registro no se cambia ni se borra, ni siquiera con el rol de la base
  await assert.rejects(bd.ejecutar("update public.revisiones_dudosas set nota = 'cambiada'"));
  await assert.rejects(bd.ejecutar("delete from public.revisiones_dudosas"));
  assert.equal((await bd.filas<{ n: number }>("select count(*)::int n from public.revisiones_dudosas where empresa_id = $1", [E]))[0].n, 1);
  assert.ok((await bd.filas("select 1 from public.auditoria where accion = 'fiscal.dudosa_revisada' and entidad_id = $1", [dC])).length === 1, "queda en la auditoría");
  // otra empresa: ni ve la marca ni puede marcarla
  await como("sofia");
  await assert.rejects(api.lecturaApi!("documento_revisado", { p_documento: dD, p_nota: null }));
  assert.equal(await api.lecturaApi!("documento_revision", { p_documento: dC }), null);
}});
