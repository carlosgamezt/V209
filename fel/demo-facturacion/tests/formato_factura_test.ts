// M-Z29 (Carlos 11-dic-2026): formato de factura por empresa (Ajustes › Formato de factura). PostgreSQL en memoria con las propuestas y el emulador de PostgREST: todo por la Data API.
import assert from "node:assert/strict";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { activarEstablecimientosLocal } from "../src/demo_establecimientos.ts";
import { PERSONAS } from "../src/mundo_practico.ts";
import type { ContextoPeticion } from "../src/identidad_sesion.ts";
import { conDataApi } from "../src/puerto_datos.ts";
import { emularPostgrest, firmarJwt } from "../src/emulador_postgrest.ts";
import { normalizarFormato, pdfDemo, ESTILOS_CARTA, ESTILOS_TICKET, infoJpeg } from "../src/pdf_demo.ts";

const SECRETO = "secreto-de-prueba-0123456789-abcdef", APIKEY = "llave-publica-de-prueba", URL = "http://127.0.0.1:54321";
const o = { sanitizeOps: false, sanitizeResources: false };

Deno.test({ name: "Formato de factura: por defecto H; el propietario lo guarda; el emisor lo lee pero no lo cambia; valores inválidos se rechazan", ...o, fn: async () => {
  const bd = await crearBd(); await prepararBase(bd, { sembrar: true }); await activarEstablecimientosLocal(bd);
  const emu = emularPostgrest(bd.db!, { secreto: SECRETO, apikey: APIKEY });
  let ctx: ContextoPeticion | undefined; const api = conDataApi(bd, { url: URL, apikey: APIKEY, fetch: emu.fetch }, () => ctx);
  let n = 0;
  const como = async (clave: string) => {
    const p = PERSONAS[clave]; const sid = `94000000-0000-0000-0000-${String(++n).padStart(12, "0")}`;
    await bd.ejecutar("insert into auth.sessions (id, user_id, aal) values ($1, $2, 'aal1')", [sid, p.id]);
    const jwt = await firmarJwt({ sub: p.id, role: "authenticated", session_id: sid, aal: "aal1", exp: Math.floor(Date.now() / 1000) + 600 }, SECRETO);
    ctx = { token: null, actor: p.id, empresa: (p as { empresa?: string }).empresa ?? null, jwt };
  };
  await como("ana");
  const f0 = await api.lecturaApi!("formato_factura") as Record<string, unknown>;
  assert.equal(f0.carta, "H"); assert.equal(f0.ticket, "1"); assert.equal(f0.guardado, false); assert.equal(f0.puede_administrar, true);
  const g = await api.lecturaApi!("formato_factura_guardar", { p_datos: { carta: "C", ticket: "3", color: "#1e7f4f", bn: false, sinLogo: true, papel: "mediacarta", envio: "ticket" } }) as Record<string, unknown>;
  assert.equal(g.carta, "C"); assert.equal(g.ticket, "3"); assert.equal(g.color, "#1E7F4F"); assert.equal(g.sinLogo, true); assert.equal(g.papel, "mediacarta"); assert.equal(g.envio, "ticket"); assert.equal(g.guardado, true);
  await assert.rejects(api.lecturaApi!("formato_factura_guardar", { p_datos: { carta: "Z" } }), /estilo de carta/);
  await assert.rejects(api.lecturaApi!("formato_factura_guardar", { p_datos: { color: "rojo" } }), /color/);
  const [au] = await bd.filas<{ n: number }>("select count(*)::int as n from public.auditoria where accion = 'empresa.formato_factura'");
  assert.equal(au.n, 1, "queda en la auditoría");
  await como("marta");   // emisor: lo lee (para imprimir) pero no lo cambia
  const fm = await api.lecturaApi!("formato_factura") as Record<string, unknown>;
  assert.equal(fm.carta, "C"); assert.equal(fm.puede_administrar, false);
  await assert.rejects(api.lecturaApi!("formato_factura_guardar", { p_datos: { carta: "A" } }), /propietario o el administrador/);
  await como("sofia");   // otra empresa: su propio formato (por defecto)
  assert.equal((await api.lecturaApi!("formato_factura") as Record<string, unknown>).carta, "H");
} });

Deno.test("Formato de factura: normalizar y dibujar todos los estilos (carta, media carta, ticket 80 y 58) sin errores", () => {
  assert.deepEqual(normalizarFormato({ carta: "x", ticket: 9, color: "#zzz", papel: "a3", envio: "fax" }), normalizarFormato(null));
  const base = { empresa: "EMPRESA, S.A.", nit: "1234567", receptor: "CONSUMIDOR FINAL", receptorId: "NIT CF", fecha: "11/12/2026", numeroBorrador: "BR-0001", estado: "Certificado", modo: "oficial" as const,
    serie: "ABC12345", numero: "123456789", autorizacion: "ABC12345-1111-2222-3333-444455556666", subtotal: "100.00", descuento: "0", base: "89.29",
    lineas: [{ descripcion: "Producto", cantidad: "1", precio: "100.00", neto: "100.00", bs: "B" }],
    fiscal: { impuestos: [{ nombre: "IVA", monto: "10.71" }], total: "100.00", frases: ["Sujeto a pagos trimestrales ISR"] }, qr: "https://felpub.c.sat.gob.gt/verificador-web/publico/vistas/verificacionDte.jsf",
    certificador: { nombre: "DIGIFACT SERVICIOS, S.A.", nit: "77454820", fecha: "2026-12-11T10:00:00-06:00" } };
  const txt = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
  for (const carta of ESTILOS_CARTA) for (const formato of ["carta", "mediacarta"] as const) {
    const t = txt(pdfDemo({ ...base, formato, estilo: { carta } }));
    assert.match(t, /^%PDF-1\.4/); assert.match(t, /Certificador: DIGIFACT SERVICIOS/); assert.match(t, /Tel\. 4226 5795/); if (carta !== "D") assert.match(t, /ABC12345-1111-2222-3333-444455556666/); else assert.match(t, /ABC12345-1111/);   // D: la autorización va partida en la columna lateral
  }
  for (const ticket of ESTILOS_TICKET) for (const formato of ["ticket", "ticket58"] as const) assert.match(txt(pdfDemo({ ...base, formato, estilo: { ticket } })), /TOTAL/);
  assert.equal(infoJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null, "un PNG no se inserta como JPEG");
});
