import assert from "node:assert/strict";
import { crearConsultorNitDesdeEntorno } from "../src/digifact_nit_entorno.ts";
import { crearConsultorCuiDesdeEntorno } from "../src/digifact_cui_entorno.ts";
import { consultarReceptorNit } from "../src/receptor_nit.ts";

// Consulta de NIT/CUI por Digifact PRODUCCIÓN (9/12/2026): interruptor propio, exige el de producción, nunca junto con TEST, misma empresa y usuario que certifica.
const EMP = "20000000-0000-0000-0000-00000000000a";
const PROD: Record<string, string> = { FEL_DIGIFACT_PRODUCCION: "habilitado", FEL_DIGIFACT_NIT_PRODUCCION: "habilitado", FEL_DIGIFACT_CUI_PRODUCCION: "habilitado", FEL_DIGIFACT_PROD_EMPRESA: EMP,
  DIGIFACT_PROD_USERNAME: "USUARIO_PROD", DIGIFACT_PROD_PASSWORD: "CLAVE-INVENTADA-PROD", DIGIFACT_PROD_NIT: "117461059" };
const env = (o: Record<string, string>) => (k: string) => o[k];
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600 })}.firma`;

Deno.test("consulta de NIT en PRODUCCIÓN: usa la URL de producción y el usuario de producción, solo para la empresa de producción", async () => {
  const urls: string[] = [];
  const fetchImpl = (async (u: string | URL | Request) => { const s = String(u); urls.push(s); return new Response(JSON.stringify(s.includes("get_token") ? { Token: TOKEN, token: TOKEN } : { RESPONSE: [{ NIT: "10000011", NOMBRE: "CONTRIBUYENTE REAL, S.A." }] }), { status: 200 }); }) as typeof fetch;
  const r = crearConsultorNitDesdeEntorno(env(PROD), { fetchImpl });
  assert.ok(r.consultor, r.motivo); assert.equal(r.consultor!.ambiente, "produccion"); assert.equal(r.consultor!.empresaId, EMP);
  const aud: Record<string, unknown>[] = [];
  const res = await consultarReceptorNit({ empresaId: EMP, actorId: "u", permisos: ["clientes.ver"] }, "10000011", { consultor: r.consultor, limitador: () => true, auditar: (_e, _a, _b, d) => { aud.push(d); } });
  assert.deepEqual(res, { origen: "digifact", simulado: false, encontrado: true, nit: "10000011", nombre: "CONTRIBUYENTE REAL, S.A." });
  assert.ok(urls.length && urls.every((u) => u.startsWith("https://nucgt.digifact.com/")), "solo producción"); assert.ok(!urls.some((u) => u.includes("testnucgt")));
  assert.ok(!JSON.stringify(aud).includes("10000011") && !JSON.stringify(aud).includes("CONTRIBUYENTE"), "la auditoría no lleva NIT ni nombre");
  const otra = await consultarReceptorNit({ empresaId: "20000000-0000-0000-0000-00000000000b", actorId: "u", permisos: ["clientes.ver"] }, "10000011", { consultor: r.consultor, limitador: () => true, auditar: () => {} });
  assert.equal(otra.simulado, true, "otra empresa no usa las credenciales de producción");
});

Deno.test("consulta de NIT/CUI en PRODUCCIÓN: falla cerrado sin el interruptor de producción, sin empresa, sin credenciales o junto con TEST", () => {
  for (const f of [crearConsultorNitDesdeEntorno, crearConsultorCuiDesdeEntorno]) {
    assert.ok(f(env(PROD)).consultor);
    assert.equal(f(env({ ...PROD, FEL_DIGIFACT_PRODUCCION: "" })).consultor, undefined);
    assert.equal(f(env({ ...PROD, FEL_DIGIFACT_PROD_EMPRESA: "x" })).consultor, undefined);
    assert.equal(f(env({ ...PROD, DIGIFACT_PROD_PASSWORD: "" })).consultor, undefined);
    assert.equal(f(env({ ...PROD, FEL_DIGIFACT_NIT: "habilitado", FEL_DIGIFACT_CUI: "habilitado" })).consultor, undefined);
    const m = f(env({ ...PROD, DIGIFACT_PROD_PASSWORD: "" })).motivo; assert.ok(!m.includes("USUARIO_PROD") && !m.includes("117461059"), "sin valores en el motivo");
  }
  assert.equal(crearConsultorNitDesdeEntorno(env({ ...PROD, FEL_DIGIFACT_NIT_PRODUCCION: "" })).consultor, undefined, "sin su interruptor no hay consulta real");
});
