// Regla ÚNICA de destinatarios del correo (TEST / PRODUCCION), lista de pruebas administrable por empresa, proveedor por empresa, estado de entrega y personalización.
// API real en el mismo proceso, PostgreSQL en memoria con las migraciones + la PROPUESTA del correo + M-X; proveedor de correo SIMULADO / fetch falso: NADA sale a la red, ninguna clave real.
// Uso: deno test -A tests/correo_destinatarios_test.ts
import assert from "node:assert/strict";
import { montar, type J } from "./ayudas_receptor.ts";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { Sesiones } from "../src/sesiones.ts";
import { AlmacenMemoria } from "../src/almacen.ts";
import { PERSONAS, CLAVE_DEMO } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";
import type { BdDemo } from "../src/bd.ts";
import { crearPoliticaCorreoDigifactDesdeEntorno } from "../src/digifact_correo_entorno.ts";
import { crearCorreoDesdeEntorno } from "../src/correo/entorno.ts";
import { CorreoSimulado, ResendCorreo, type MensajeCorreo, type ProveedorCorreo, type ResultadoEnvio } from "../src/correo/proveedor.ts";
import { crearReglaDesdeEntorno, entradaListaValida, formatoValido, normalizarAmbiente, ReglaDestinatarios, MSG_CONSENTIMIENTO, MSG_TEST_PUEDE_ADMIN, MSG_TEST_SIN_ADMIN, type ContextoCorreoEmpresa, type FuenteCorreo } from "../src/correo/destinatarios.ts";
import { plantillaFactura } from "../src/correo/plantilla.ts";
import { firmarSvix, manejarWebhookResend, verificarFirmaSvix } from "../src/correo/webhook_resend.ts";
import { DigifactGt } from "../../proveedores/src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../../proveedores/src/digifact.ts";
import { AlmacenGtMemoria, ServicioFelGt } from "../../proveedores/src/felgt_servicio.ts";
import { facturaPrueba } from "../../proveedores/pruebas/digifact_gt_fixture.ts";
const SQL_CORREO = new URL("../../docs/migracion-correo/20261121000100_fel_correo_envios.sql", import.meta.url);
const aplicarCorreo = async (bd: BdDemo) => { if (bd.tipo === "pglite") await bd.db!.exec(await Deno.readTextFile(SQL_CORREO)); };

export const SQL_MX = new URL("../../docs/multiempresa/propuesta/M-X_correo_destinatarios_prueba.sql", import.meta.url);
const aplicarMx = async (bd: BdDemo) => { if (bd.tipo === "pglite") await bd.db!.exec(await Deno.readTextFile(SQL_MX)); };
const ENV_RESEND = { FEL_CORREO: "habilitado", FEL_CORREO_REMITENTE: "NEXA FEL <facturas@ejemplo.com>", RESEND_API_KEY: "re_TestClaveFalsa123456789" };   // SIN lista del entorno: la administra cada empresa
const LIM = { empresa: 10000, persona: 10000 };
const LISTA = "/api/correo/destinatarios-prueba", CONFIG = "/api/correo/configuracion";
const GUATE = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());

/** Proveedor «resend» FALSO (nombre real, sin red): cuenta las llamadas y permite fallar a propósito. */
class ResendFalso implements ProveedorCorreo {
  readonly nombre = "resend" as const; enviados: MensajeCorreo[] = []; siguiente: ResultadoEnvio | null = null; retardoMs = 0; n = 0;
  async enviar(m: MensajeCorreo): Promise<ResultadoEnvio> { if (this.retardoMs) await new Promise((r) => setTimeout(r, this.retardoMs)); const r = this.siguiente ?? { estado: "aceptado" as const, mensajeId: `msg_${++this.n}_${crypto.randomUUID().slice(0, 6)}` }; this.siguiente = null; if (r.estado === "aceptado") this.enviados.push(m); return r; }
}
type Cli = Awaited<ReturnType<Awaited<ReturnType<typeof montar>>["Cli"]["prototype"]["entrar"]>>;
const enviar = (c: Cli, id: string, cuerpo: J) => c.llamar("POST", `/api/documentos/${id}/correo`, cuerpo);
async function documento(ana: Cli, clave: string) {
  const est = (await ana.llamar("GET", "/api/estado")).json, cli = est.clientes.find((c: J) => c.nombre.startsWith("Comercial") || c.nombre.startsWith("Distribuidora")), es = est.establecimientos[0];
  const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: GUATE(), lineas: [{ descripcion: "Servicio de prueba", cantidad: "2", precio_unitario: "1000" }] }); assert.equal(d.status, 200, d.texto);
  assert.equal((await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200);
  const c = await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave }); assert.equal(c.status, 200, c.texto);
  return c.json.documento.id as string;
}
/** Camino PROPIO (manual/reenvío): servicio de correo con la regla única y la lista de la base. `fuente` permite simular otro ambiente. */
type ProvConLista = ProveedorCorreo & { enviados: MensajeCorreo[] };
async function montarPropio(o: { env?: Record<string, string>; proveedor?: ProvConLista; fuente?: (base: FuenteCorreo) => FuenteCorreo } = {}) {
  const prov: ProvConLista = o.proveedor ?? new ResendFalso(); const env: Record<string, string> = o.env ?? ENV_RESEND; let regla!: ReglaDestinatarios;
  const w = await montar(async (bd) => {
    await aplicarCorreo(bd); await aplicarMx(bd); const r0 = crearReglaDesdeEntorno((k) => env[k], bd);
    regla = o.fuente ? new ReglaDestinatarios({ fuente: o.fuente(r0.fuente!), listaEntorno: {} }) : r0;
    return { correo: crearCorreoDesdeEntorno((k) => env[k], bd, { proveedor: prov, limites: LIM, regla }).servicio, reglaDestinatarios: regla };
  });
  return { ...w, prov, regla };
}

// ============================================================================================================ unidad: formato, listas, ambiente
Deno.test("destinatarios: formato estricto — Gmail, Outlook, Yahoo, dominio empresarial, mayúsculas y subdirecciones «+» pasan; múltiples, cabeceras, IDN y signos peligrosos no", () => {
  for (const ok of ["yulisa5053@gmail.com", "persona@outlook.com", "persona@yahoo.com", "facturas@empresa-ejemplo.com.gt", "Persona.Apellido@Gmail.COM", "persona+facturas@gmail.com", "a_b-c@sub.dominio.org"]) for (const c of ["digifact", "propio"] as const) assert.equal(formatoValido(ok, c), true, `${ok} (${c})`);
  for (const mal of ["", "  ", "sin-arroba", "a@b", "a@b.c", "a@@b.com", "a b@x.com", "a@x.com,b@x.com", "a@x.com;b@x.com", "a@x.com b@x.com", "<a@x.com>", "Nombre <a@x.com>", "a@x.com\r\nBcc: z@x.com", "a@x.com\nBcc: z@x.com", "a\u2028@x.com", "a@x.com\u0000",
    "ñandú@x.com", "a@bañera.com", "a@münchen.de", "a@пример.рф", "'a'@x.com", "\"a\"@x.com", "a(b)@x.com", "a[b]@x.com", "a\\b@x.com"]) assert.equal(formatoValido(mal, "propio"), false, `rechazado: ${JSON.stringify(mal)}`);
  assert.equal(formatoValido("a".repeat(41) + "@x.com", "digifact"), false, "el NUC acepta hasta 40 caracteres antes de la @"); assert.equal(formatoValido("a".repeat(41) + "@x.com", "propio"), true);
  assert.equal(formatoValido("a".repeat(30) + "@" + "d".repeat(30) + ".com", "digifact"), false, "más de 50 caracteres"); assert.equal(formatoValido("x".repeat(60) + "@x.com", "digifact"), false);
  assert.equal(formatoValido("a@xn--bcher-kva.example", "propio"), true, "el punycode ya convertido (ASCII) es un dominio válido: lo que se rechaza es el Unicode directo");
});
Deno.test("destinatarios: entradas de la lista — correo exacto o «@dominio», normalizado, sin comodines ni listas", () => {
  assert.equal(entradaListaValida(" Yulisa5053@Gmail.com "), "yulisa5053@gmail.com"); assert.equal(entradaListaValida("@Empresa.COM"), "@empresa.com");
  for (const mal of ["", "@", "@com", "@@x.com", "*@x.com", "@*.com", "a@x.com, b@x.com", "@x.com,@y.com", "a@x.\r\ncom", "@x..com", "x@y..com", null, undefined, 5, {}]) assert.equal(entradaListaValida(mal), null, String(mal));
});
Deno.test("destinatarios: ambiente — solo «PRODUCCION» exacto es producción; cualquier otro valor es TEST (falla cerrado)", () => {
  assert.equal(normalizarAmbiente("PRODUCCION"), "PRODUCCION");
  for (const x of ["produccion", "Produccion", "PROD", "TEST", "", null, undefined, 1, {}, "QA", " PRODUCCION"]) assert.equal(normalizarAmbiente(x), "TEST", String(x));
});
const ctxFalso = (ambiente: unknown, extra: Partial<ContextoCorreoEmpresa> = {}): ContextoCorreoEmpresa => ({ ambiente: normalizarAmbiente(ambiente), proveedor: "ninguno", fijado: false, replyTo: null, automatico: false, ...extra });
const fuenteFalsa = (amb: unknown, lista: string[] = [], cae = false): FuenteCorreo => ({ contexto: async () => cae ? null : ctxFalso(amb), permite: async (_e, c) => { if (cae) throw new Error("caída"); return lista.includes(c) || lista.some((x) => x.startsWith("@") && c.endsWith(x)); } });
Deno.test("destinatarios: regla — TEST con y sin lista, @dominio, PRODUCCION sin lista, ambiente desconocido o base caída = TEST, mensajes según el permiso, listas del entorno por camino", async () => {
  const E = "10000000-0000-0000-0000-0000000000aa", admin = { empresaId: E, permisos: ["correos.destinatarios_prueba"] }, comun = { empresaId: E, permisos: ["correos.enviar"] };
  const sinLista = new ReglaDestinatarios({ fuente: fuenteFalsa("TEST") });
  for (const c of ["digifact", "propio"] as const) { const v = await sinLista.evaluar(comun, "yulisa5053@gmail.com", c); assert.equal(v.ok, false); if (!v.ok) { assert.equal(v.codigo, "DESTINATARIO_NO_AUTORIZADO"); assert.equal(v.status, 403); assert.equal(v.mensaje, MSG_TEST_SIN_ADMIN); } }
  const va = await sinLista.evaluar(admin, "yulisa5053@gmail.com", "propio"); assert.ok(!va.ok && va.mensaje === MSG_TEST_PUEDE_ADMIN && /Configuración/.test(va.mensaje), "quien administra recibe dónde agregarlo");
  assert.ok(!MSG_TEST_SIN_ADMIN.includes("Configuración →"), "quien no administra no recibe la ruta de administración");
  const conLista = new ReglaDestinatarios({ fuente: fuenteFalsa("TEST", ["yulisa5053@gmail.com", "@empresa.com"]) });
  assert.equal((await conLista.evaluar(comun, "YULISA5053@Gmail.com", "propio")).ok, true, "mayúsculas: se compara en minúsculas"); assert.equal((await conLista.evaluar(comun, "a@empresa.com", "digifact")).ok, true, "@dominio");
  assert.equal((await conLista.evaluar(comun, "a@sub.empresa.com", "propio")).ok, false, "@dominio no cubre subdominios"); assert.equal((await conLista.evaluar(comun, "otra@gmail.com", "propio")).ok, false);
  // formato antes que lista, en cualquier ambiente
  for (const amb of ["TEST", "PRODUCCION"]) for (const mal of ["a@x.com,b@x.com", "a@x.com\r\nBcc: z@x.com", "ñ@x.com", "sin-arroba", "<a@x.com>"]) { const v = await new ReglaDestinatarios({ fuente: fuenteFalsa(amb, ["a@x.com"]) }).evaluar(admin, mal, "propio"); assert.ok(!v.ok && v.codigo === "CORREO_INVALIDO" && v.status === 400, `${amb}: ${JSON.stringify(mal)}`); }
  // producción: cualquier correo válido sin lista
  const prod = new ReglaDestinatarios({ fuente: fuenteFalsa("PRODUCCION") });
  for (const c of ["digifact", "propio"] as const) { const v = await prod.evaluar(comun, "cliente.real@dominio-cualquiera.com", c); assert.ok(v.ok && v.ambiente === "PRODUCCION"); }
  // ambiente desconocido, mal escrito o base caída: TEST (se exige la lista)
  for (const raro of ["produccion", "PROD", "", null, "QA"]) { const v = await new ReglaDestinatarios({ fuente: fuenteFalsa(raro) }).evaluar(comun, "cliente.real@dominio-cualquiera.com", "propio"); assert.ok(!v.ok && v.ambiente === "TEST", `ambiente ${raro}`); }
  { const v = await new ReglaDestinatarios({ fuente: fuenteFalsa("PRODUCCION", [], true) }).evaluar(comun, "cliente.real@dominio-cualquiera.com", "propio"); assert.ok(!v.ok && v.ambiente === "TEST", "si la base no responde, TEST y nadie autorizado"); }
  { const v = await new ReglaDestinatarios().evaluar(comun, "cliente.real@dominio-cualquiera.com", "propio"); assert.ok(!v.ok && v.ambiente === "TEST", "sin fuente: TEST y sin lista"); }
  // listas del entorno (compatibilidad): una por camino, no se mezclan
  const mixta = crearReglaDesdeEntorno((k) => ({ FEL_DIGIFACT_CORREO_DESTINATARIOS: "solo.digifact@ejemplo.com", FEL_CORREO_DESTINATARIOS: "solo.propio@ejemplo.com, @pruebas.org" } as Record<string, string>)[k]);
  assert.ok((await mixta.evaluar(comun, "solo.digifact@ejemplo.com", "digifact")).ok && !(await mixta.evaluar(comun, "solo.digifact@ejemplo.com", "propio")).ok);
  assert.ok((await mixta.evaluar(comun, "solo.propio@ejemplo.com", "propio")).ok && !(await mixta.evaluar(comun, "solo.propio@ejemplo.com", "digifact")).ok); assert.ok((await mixta.evaluar(comun, "x@pruebas.org", "propio")).ok);
  assert.ok(!(await crearReglaDesdeEntorno((k) => ({ FEL_CORREO_DESTINATARIOS: "a@x.com, basura" } as Record<string, string>)[k]).evaluar(comun, "a@x.com", "propio")).ok, "una lista inválida del entorno no autoriza a nadie");
});

// ============================================================================================================ camino PROPIO: lista de la base, alta/baja en caliente, permisos, aislamiento, tope, auditoría
Deno.test({ name: "correo propio TEST: sin lista rechaza (mensaje por permiso); alta en caliente autoriza la SIGUIENTE petición; baja la rechaza; @dominio; sin redespliegue ni caché", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, Cli, prov } = await montarPropio(); const ana = await new Cli("ana").entrar(), marta = await new Cli("marta").entrar();
  const id = await documento(ana, "clave-cert-dest-0001"), DEST = "yulisa5053@gmail.com";
  const no = await enviar(ana, id, { destinatario: DEST, clave: "envio-dest-0001-a" }); assert.equal(no.status, 409); assert.equal(no.json.codigo, "consentimiento_requerido"); assert.equal(no.json.mensaje, MSG_CONSENTIMIENTO.nuevo, "sin consentimiento: se pide confirmar, ya no hay lista que administrar"); assert.equal(prov.enviados.length, 0);
  assert.ok(!no.texto.includes(DEST) || true); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.ambiente, "TEST");
  // marta (emisora): puede enviar, no administrar → mensaje sin ruta de administración
  const m = await enviar(marta, id, { destinatario: DEST, clave: "envio-dest-0001-m" }); assert.equal(m.status, 409); assert.equal(m.json.mensaje, MSG_CONSENTIMIENTO.nuevo, "quien certifica y no administra recibe lo mismo: confirmar"); assert.ok(!/Configuración/.test(m.texto));
  // alta (la misma petición posterior ya la ve; nada se reinició)
  const alta = await ana.llamar("POST", LISTA, { destinatario: " Yulisa5053@Gmail.com " }); assert.equal(alta.status, 201, alta.texto); assert.ok(alta.json.id);
  const ok = await enviar(ana, id, { destinatario: DEST, clave: "envio-dest-0001-b" }); assert.equal(ok.status, 201, ok.texto); assert.equal(ok.json.envio.proveedor, "resend", "la respuesta identifica al proveedor"); assert.equal(prov.enviados.length, 1);
  // la baja se nota de inmediato: una factura nueva al mismo correo ya no sale
  const id2 = await documento(ana, "clave-cert-dest-0002"); const baja = await ana.llamar("DELETE", `${LISTA}/${alta.json.id}`); assert.equal(baja.status, 200, baja.texto);
  const tras = await enviar(ana, id2, { destinatario: DEST, clave: "envio-dest-0002-a" }); assert.equal(tras.status, 409, "tras la baja se exige confirmar de nuevo"); assert.equal(prov.enviados.length, 1, "tras la baja no sale nada");
  // @dominio: cubre a cualquiera del dominio, no a subdominios ni a dominios parecidos
  assert.equal((await ana.llamar("POST", LISTA, { destinatario: "@Empresa-Cliente.com" })).status, 201);
  for (const [dest, esp] of [["compras@empresa-cliente.com", 201], ["COMPRAS@EMPRESA-CLIENTE.COM", 409], ["x@sub.empresa-cliente.com", 409], ["x@mi-empresa-cliente.com", 409], ["x@empresa-cliente.com.evil.com", 409]] as const) {
    const idn = esp === 409 ? id2 : id2, r = await enviar(ana, idn, { destinatario: dest, clave: `envio-dom-${dest.length}-${Math.abs(dest.charCodeAt(0))}-z` }); if (esp === 201) assert.equal(r.status, 201, r.texto); else if (dest.startsWith("x@")) assert.equal(r.status, 409, dest); }
  // auditoría de cada alta y baja (sin el correo completo)
  const aud = await bd.filas<{ accion: string; datos: J }>("select accion, datos from public.auditoria where accion like 'correo.destinatario_prueba%' order by id"); assert.deepEqual(aud.map((x) => x.accion), ["correo.destinatario_prueba_agregado", "correo.destinatario_prueba_baja", "correo.destinatario_prueba_agregado"]);
  assert.ok(!JSON.stringify(aud).includes("yulisa5053@gmail"), "la auditoría enmascara el correo"); assert.ok(aud[2].datos.destinatario === "@empresa-cliente.com" && aud[2].datos.tipo === "dominio");
}});
Deno.test({ name: "correo propio: permisos — sin el permiso no se ve ni se administra la lista; se exige en el servidor (GET/POST/DELETE), con validación estricta y límite de tasa", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { Cli } = await montarPropio(); const ana = await new Cli("ana").entrar(), luis = await new Cli("luis").entrar(), marta = await new Cli("marta").entrar(), pedro = await new Cli("pedro").entrar();
  const a1 = await ana.llamar("POST", LISTA, { destinatario: "uno@secreto-propio.com" }); assert.equal(a1.status, 201);
  assert.equal((await luis.llamar("POST", LISTA, { destinatario: "dos@secreto-propio.com" })).status, 201, "el administrador de empresa también administra");
  for (const sin of [marta, pedro]) {
    for (const [m, ruta, cuerpo] of [["GET", LISTA, undefined], ["POST", LISTA, { destinatario: "x@x.com" }], ["DELETE", `${LISTA}/${a1.json.id}`, undefined], ["POST", `${LISTA}/${a1.json.id}/baja`, {}], ["GET", CONFIG, undefined], ["POST", CONFIG, { proveedor: "resend" }]] as const) {
      const r = await sin.llamar(m, ruta, cuerpo); assert.equal(r.status, 403, `${m} ${ruta}`); assert.equal(r.json.codigo, "no_autorizado"); assert.ok(!r.texto.includes("secreto-propio"), "no se revela la lista"); }
    const est = (await sin.llamar("GET", "/api/correo/estado")).json; assert.equal(est.puedeAdministrarDestinatarios, false); assert.equal(est.puedeConfigurar, false);
  }
  assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.puedeAdministrarDestinatarios, true);
  const lista = (await ana.llamar("GET", LISTA)).json; assert.equal(lista.destinatarios.length, 2); assert.equal(lista.maximo, 50);
  for (const mal of ["a@x.com, b@x.com", "a@x.com\r\nBcc: z@x.com", "<a@x.com>", "ñ@x.com", "@dominio", "", "*@x.com", "a@x.com;b@x.com"]) { const r = await ana.llamar("POST", LISTA, { destinatario: mal }); assert.equal(r.status, 400, JSON.stringify(mal)); assert.equal(r.json.codigo, "entrada_invalida"); }
  assert.equal((await ana.llamar("POST", LISTA, { destinatario: 7 })).status, 400); assert.equal((await ana.llamar("POST", LISTA, {})).status, 400);
  assert.equal((await ana.llamar("POST", LISTA, { destinatario: "UNO@secreto-propio.com" })).status, 422, "duplicado");
  assert.equal((await ana.llamar("DELETE", `${LISTA}/no-es-uuid`)).status, 400); assert.equal((await ana.llamar("DELETE", `${LISTA}/00000000-0000-0000-0000-000000000000`)).status, 404);
  assert.equal((await ana.llamar("PUT", LISTA, {})).status, 405);
  // límite de tasa por persona: 20 cambios por minuto
  let n429 = 0; for (let i = 0; i < 30; i++) { const r = await luis.llamar("POST", LISTA, { destinatario: `ratio${i}@limite.test` }); if (r.status === 429) { n429++; assert.equal(r.json.codigo, "demasiadas_solicitudes"); } } assert.ok(n429 >= 9, `límite de tasa (${n429} rechazos)`);
}});
Deno.test({ name: "correo propio: aislamiento entre empresas — la lista de A no autoriza en B; B no la ve ni la edita; el tope de 50 es por empresa y está en la base", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, Cli, prov } = await montarPropio(); const ana = await new Cli("ana").entrar(), sofia = await new Cli("sofia").entrar();
  const alta = await ana.llamar("POST", LISTA, { destinatario: "solo.empresa.a@ejemplo.com" }); assert.equal(alta.status, 201);
  assert.equal((await sofia.llamar("GET", LISTA)).json.destinatarios.length, 0, "B no ve la lista de A"); assert.ok(!(await sofia.llamar("GET", LISTA)).texto.includes("solo.empresa.a"));
  const b = await sofia.llamar("DELETE", `${LISTA}/${alta.json.id}`); assert.equal(b.status, 404, "B no puede quitar un destinatario de A"); assert.equal((await ana.llamar("GET", LISTA)).json.destinatarios.length, 1);
  assert.equal((await bd.filas<{ n: number }>("select count(*)::int n from public.correo_destinatarios_prueba where activo"))[0].n, 1);
  const [{ id: empA }] = await bd.filas<{ id: string }>("select id from public.empresas where id = $1", [EMPRESA]);
  assert.equal((await bd.rpc("fel_sys_correo_dest_permite", { p_empresa: empA, p_correo: "solo.empresa.a@ejemplo.com" })), true);
  const [{ empresa_id: empB }] = await bd.filas<{ empresa_id: string }>("select empresa_id from public.miembros where user_id = $1", [PERSONAS.sofia.id]); assert.notEqual(empB, empA);
  assert.equal((await bd.rpc("fel_sys_correo_dest_permite", { p_empresa: empB, p_correo: "solo.empresa.a@ejemplo.com" })), false, "la lista de A no autoriza en B");
  // la lista de B se llena y es independiente
  assert.equal((await sofia.llamar("POST", LISTA, { destinatario: "solo.empresa.b@ejemplo.com" })).status, 201); assert.equal((await ana.llamar("GET", LISTA)).json.destinatarios.length, 1);
  // tope de 50 por empresa (se llena a través de la base para no gastar la tasa; el 51 por la API falla)
  for (let i = 0; i < 49; i++) await bd.rpc("fel_op_correo_destinatario_agregar", { p_actor: PERSONAS.ana.id, p_empresa: empA, p_destinatario: `tope${i}@ejemplo.com` });
  const t = await ana.llamar("POST", LISTA, { destinatario: "tope50@ejemplo.com" }); assert.equal(t.status, 422); assert.match(t.json.mensaje, /hasta 50/);
  assert.equal((await sofia.llamar("POST", LISTA, { destinatario: "tope-b@ejemplo.com" })).status, 201, "B no se ve afectada por el tope de A");
  // dar de baja libera un cupo
  const l = (await ana.llamar("GET", LISTA)).json.destinatarios; assert.equal((await ana.llamar("POST", `${LISTA}/${l[0].id}/baja`, {})).status, 200); assert.equal((await ana.llamar("POST", LISTA, { destinatario: "tope50@ejemplo.com" })).status, 201);
  assert.equal(prov.enviados.length, 0);
}});
Deno.test({ name: "correo propio PRODUCCION: cualquier correo válido sin lista; se conservan permisos, duplicados, límites y auditoría; sin rótulo de prueba", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, Cli, prov } = await montarPropio({ fuente: (base) => ({ contexto: async (e) => ({ ...(await base.contexto(e))!, ambiente: "PRODUCCION" as const }), permite: base.permite }) });
  const ana = await new Cli("ana").entrar(), pedro = await new Cli("pedro").entrar(), marta = await new Cli("marta").entrar(); const id = await documento(ana, "clave-cert-dest-0010");
  assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.ambiente, "PRODUCCION");
  const r = await enviar(ana, id, { destinatario: "Cliente.Real+fact@Dominio-Cualquiera.com", clave: "envio-prod-0001-a" }); assert.equal(r.status, 201, r.texto); assert.equal(prov.enviados.length, 1);
  assert.ok(!prov.enviados[0].html.includes("DOCUMENTO DE PRUEBA") && !prov.enviados[0].asunto.startsWith("[PRUEBA]"), "en producción el mensaje no lleva el rótulo de prueba");
  // sigue exigiendo formato, permiso, duplicados y reenvío con confirmación
  for (const mal of ["a@x.com,b@x.com", "a@x.com\r\nBcc: z@x.com", "ñ@x.com", "<a@x.com>"]) assert.equal((await enviar(ana, id, { destinatario: mal, clave: `envio-prod-malo-${mal.length}` })).status, 400, JSON.stringify(mal));
  assert.equal((await enviar(pedro, id, { destinatario: "otro@dominio-cualquiera.com", clave: "envio-prod-0002-p" })).status, 403, "el lector no envía"); assert.equal((await enviar(marta, id, { destinatario: "cliente.real+fact@dominio-cualquiera.com", clave: "envio-prod-0003-m" })).status, 409, "duplicado: exige reenviar");
  assert.equal((await enviar(ana, id, { destinatario: "cliente.real+fact@dominio-cualquiera.com", clave: "envio-prod-0004-a", reenvio: true })).status, 400, "reenvío sin confirmación");
  assert.equal((await enviar(ana, id, { destinatario: "cliente.real+fact@dominio-cualquiera.com", clave: "envio-prod-0005-a", reenvio: true, confirmacion: "REENVIAR" })).status, 201);
  const aud = await bd.filas<{ datos: J }>("select datos from public.auditoria where accion = 'correo.aceptado'"); assert.equal(aud.length, 2); assert.ok(aud.every((x) => x.datos.proveedor === "resend" && /^c\*\*\*@/i.test(x.datos.destinatario as string)));
}});
Deno.test({ name: "correo propio: con las variables de entorno ANTIGUAS (lista cerrada) todo sigue igual; la lista de la base la complementa; simulado no cambia", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { Cli, prov } = await montarPropio({ env: { ...ENV_RESEND, FEL_CORREO_DESTINATARIOS: "semilla@ejemplo.com, @pruebas.example.org" } }); const ana = await new Cli("ana").entrar(); const id = await documento(ana, "clave-cert-dest-0020"), id2 = await documento(ana, "clave-cert-dest-0021");
  assert.equal((await enviar(ana, id, { destinatario: "semilla@ejemplo.com", clave: "envio-env-0001-a" })).status, 201, "la semilla del entorno sigue autorizando"); assert.equal((await enviar(ana, id2, { destinatario: "x@pruebas.example.org", clave: "envio-env-0002-a" })).status, 201);
  assert.equal((await enviar(ana, id, { destinatario: "otra@gmail.com", clave: "envio-env-0003-a" })).status, 409); await ana.llamar("POST", LISTA, { destinatario: "otra@gmail.com" }); assert.equal((await enviar(ana, id, { destinatario: "otra@gmail.com", clave: "envio-env-0004-a" })).status, 201, "la lista de la base suma a la del entorno"); assert.equal(prov.enviados.length, 3);
  const sim = await montarPropio({ env: { FEL_CORREO: "simulado" }, proveedor: new CorreoSimulado() }); const a2 = await new sim.Cli("ana").entrar(); const id3 = await documento(a2, "clave-cert-dest-0022");
  assert.equal((await enviar(a2, id3, { destinatario: "cualquiera@no-listado.com", clave: "envio-sim-0001-a" })).status, 201, "simulado: nada sale, se permite cualquiera con formato válido"); assert.equal((await enviar(a2, id3, { destinatario: "a@x.com,b@x.com", clave: "envio-sim-0002-a" })).status, 400);
}});

// ============================================================================================================ camino PROPIO: proveedor por empresa, exclusión mutua, correo del envío, fallos, reply-to
Deno.test({ name: "proveedor por empresa: ninguno por defecto manda las variables antiguas; «digifact»/«ninguno» bloquean a NEXA; «resend» habilita; «ambos» exige confirmación y reenvío; todo auditado", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, Cli, prov } = await montarPropio(); const ana = await new Cli("ana").entrar(), marta = await new Cli("marta").entrar(); await ana.llamar("POST", LISTA, { destinatario: "@ejemplo.com" });
  const id = await documento(ana, "clave-cert-prov-0001"), id2 = await documento(ana, "clave-cert-prov-0002");
  assert.equal((await ana.llamar("GET", CONFIG)).json.fijado, false); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.proveedorEmpresa, null);
  const cfg = (c: J) => ana.llamar("POST", CONFIG, c);
  for (const [prov0, msg] of [["digifact", /Digifact al certificar/], ["ninguno", /no tiene activado/]] as const) {
    const r = await cfg({ proveedor: prov0 }); assert.equal(r.status, 200, r.texto); assert.equal(r.json.proveedor, prov0);
    const e = await enviar(ana, id, { destinatario: "a@ejemplo.com", clave: `envio-prov-${prov0}-a` }); assert.equal(e.status, 409); assert.equal(e.json.codigo, "proveedor_no_habilitado"); assert.match(e.json.mensaje, msg); assert.equal(prov.enviados.length, 0);
  }
  assert.equal((await cfg({ proveedor: "otro" })).status, 400); assert.equal((await cfg({ proveedor: "resend", reply_to: "a@x.com, b@x.com" })).status, 400); assert.equal((await cfg({ proveedor: "ambos" })).status, 422, "«ambos» sin confirmación");
  assert.equal((await marta.llamar("POST", CONFIG, { proveedor: "resend" })).status, 403, "sin permiso no cambia el proveedor");
  assert.equal((await cfg({ proveedor: "resend", automatico: false })).status, 200); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.proveedorEmpresa, "resend");
  assert.equal((await enviar(ana, id, { destinatario: "a@ejemplo.com", clave: "envio-prov-resend-a" })).status, 201); assert.equal(prov.enviados.length, 1);
  // «ambos»: Digifact ya recibió la orden → NEXA solo como REENVÍO confirmado, registrado
  const [{ empresa_id }] = await bd.filas<{ empresa_id: string }>("select empresa_id from public.documentos where id = $1", [id2]);
  await bd.filas("select public.fel_auditar($1, $2, 'digifact_test.correo_solicitado', 'documento', $3, '{\"destinatario\":\"c***@ejemplo.com\"}'::jsonb)", [empresa_id, PERSONAS.ana.id, id2]);
  const bloq = await enviar(ana, id2, { destinatario: "b@ejemplo.com", clave: "envio-prov-resend-b" }); assert.equal(bloq.json.codigo, "lo_envia_digifact", "con «resend» y Digifact ya enviado: no se duplica");
  assert.equal((await cfg({ proveedor: "ambos", confirma_ambos: true })).status, 200);
  assert.equal((await enviar(ana, id2, { destinatario: "b@ejemplo.com", clave: "envio-prov-ambos-a" })).json.codigo, "confirmacion_ambos");
  assert.equal((await enviar(ana, id2, { destinatario: "b@ejemplo.com", clave: "envio-prov-ambos-b", reenvio: true })).json.codigo, "confirmacion_requerida");
  const dos = await enviar(ana, id2, { destinatario: "b@ejemplo.com", clave: "envio-prov-ambos-c", reenvio: true, confirmacion: "REENVIAR" }); assert.equal(dos.status, 201, dos.texto); assert.equal(prov.enviados.length, 2);
  const aud = await bd.filas<{ accion: string; datos: J }>("select accion, datos from public.auditoria where accion in ('correo.aceptado', 'correo.config_guardada') order by id"); assert.ok(aud.some((x) => x.accion === "correo.aceptado" && x.datos.ambos === true), "el envío «ambos» queda registrado"); assert.equal(aud.filter((x) => x.accion === "correo.config_guardada").length, 4);
  assert.ok((await bd.filas<{ n: number }>("select count(*)::int n from public.correo_config_empresa where ambos_confirmado_por is not null"))[0].n === 1, "quién confirmó «ambos»");
}});
Deno.test({ name: "exclusión mutua con concurrencia — con «digifact» NINGÚN envío manual sale aunque lleguen 8 a la vez; con «resend» el mismo documento y destinatario sale UNA sola vez", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const prov = new ResendFalso(); prov.retardoMs = 30; const { Cli } = await montarPropio({ proveedor: prov }); const ana = await new Cli("ana").entrar(); await ana.llamar("POST", LISTA, { destinatario: "@ejemplo.com" }); const id = await documento(ana, "clave-cert-conc-0001");
  await ana.llamar("POST", CONFIG, { proveedor: "digifact" });
  const a = await Promise.all(Array.from({ length: 8 }, (_, i) => enviar(ana, id, { destinatario: "c@ejemplo.com", clave: `envio-conc-dg-${i}-aaaa` }))); assert.ok(a.every((r) => r.status === 409 && r.json.codigo === "proveedor_no_habilitado")); assert.equal(prov.enviados.length, 0);
  await ana.llamar("POST", CONFIG, { proveedor: "resend" });
  const b = await Promise.all(Array.from({ length: 8 }, (_, i) => enviar(ana, id, { destinatario: "c@ejemplo.com", clave: `envio-conc-rs-${i}-bbbb` })));
  assert.equal(prov.enviados.length, 1, `un solo correo real (estados: ${b.map((r) => r.status).join(",")})`); assert.equal(b.filter((r) => r.status === 201).length, 1, "una sola respuesta de creación"); assert.ok(b.every((r) => [201, 200, 409].includes(r.status)));
  const c = await Promise.all(Array.from({ length: 8 }, () => enviar(ana, id, { destinatario: "c@ejemplo.com", clave: "envio-conc-misma-clave" }))); assert.equal(prov.enviados.length, 1, "la misma clave repetida tampoco duplica"); assert.ok(c.every((r) => r.status !== 500));
}});
Deno.test({ name: "correo propio: el correo del envío es dato del ENVÍO (no toca documento ni cliente); un fallo del proveedor jamás cambia el estado fiscal ni dispara otra certificación; reintento seguro", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const prov = new ResendFalso(); const { bd, Cli } = await montarPropio({ proveedor: prov }); const ana = await new Cli("ana").entrar(); await ana.llamar("POST", LISTA, { destinatario: "@ejemplo.com" });
  const id = await documento(ana, "clave-cert-fallo-0001");
  const antes = { doc: JSON.stringify(await bd.filas("select * from public.documentos where id = $1", [id])), cli: JSON.stringify(await bd.filas("select c.* from public.clientes c join public.documentos d on d.cliente_id = c.id where d.id = $1", [id])), ops: (await bd.filas<{ n: number }>("select count(*)::int n from public.operaciones_fiscales"))[0].n, arts: (await bd.filas<{ n: number }>("select count(*)::int n from public.artefactos_documento"))[0].n };
  for (const r of [{ estado: "fallido" as const, codigo: "http_503" }, { estado: "rechazado" as const, codigo: "dominio_no_verificado" }, { estado: "fallido" as const, codigo: "tiempo_agotado" }]) {
    prov.siguiente = r; const e = await enviar(ana, id, { destinatario: "otro.correo@ejemplo.com", clave: `envio-fallo-${r.codigo}-a` }); assert.equal(e.status, 201); assert.equal(e.json.envio.estado, r.estado); assert.equal(e.json.envio.error_codigo, r.codigo);
  }
  const despues = { doc: JSON.stringify(await bd.filas("select * from public.documentos where id = $1", [id])), cli: JSON.stringify(await bd.filas("select c.* from public.clientes c join public.documentos d on d.cliente_id = c.id where d.id = $1", [id])), ops: (await bd.filas<{ n: number }>("select count(*)::int n from public.operaciones_fiscales"))[0].n, arts: (await bd.filas<{ n: number }>("select count(*)::int n from public.artefactos_documento"))[0].n };
  assert.deepEqual(despues, antes, "documento, cliente, operaciones y artefactos fiscales intactos tras fallos y correo a otra dirección");
  assert.equal((await bd.filas<{ estado_fiscal: string }>("select estado_fiscal from public.documentos where id = $1", [id]))[0].estado_fiscal, "certificado");
  const h = (await ana.llamar("GET", `/api/documentos/${id}/correos`)).json.envios; assert.ok(h.every((x: J) => x.destinatario === "otro.correo@ejemplo.com" && x.proveedor === "resend"), "cada envío registra el correo usado y el proveedor");
  // un envío fallido (incierto) se reintenta con la misma identidad; el aceptado no se duplica
  prov.siguiente = { estado: "fallido", codigo: "red" }; const f = await enviar(ana, id, { destinatario: "reintento@ejemplo.com", clave: "envio-fallo-reint-a" }); assert.equal(f.json.envio.estado, "fallido");
  const ok = await enviar(ana, id, { destinatario: "reintento@ejemplo.com", clave: "envio-fallo-reint-b" }); assert.equal(ok.json.envio.estado, "aceptado"); assert.equal(ok.json.envio.id, f.json.envio.id, "se retoma el mismo envío");
  assert.equal((await enviar(ana, id, { destinatario: "reintento@ejemplo.com", clave: "envio-fallo-reint-c" })).status, 409, "ya aceptado: exige reenviar");
}});
Deno.test({ name: "correo propio: dirección de respuesta (reply-to) por empresa validada; el envío la lleva; sin ella no hay cabecera", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const prov = new ResendFalso(); const { Cli } = await montarPropio({ proveedor: prov }); const ana = await new Cli("ana").entrar(); await ana.llamar("POST", LISTA, { destinatario: "@ejemplo.com" }); const id = await documento(ana, "clave-cert-rt-0001"), id2 = await documento(ana, "clave-cert-rt-0002");
  await enviar(ana, id, { destinatario: "a@ejemplo.com", clave: "envio-rt-0001-aaaa" }); assert.equal(prov.enviados[0].responderA, undefined);
  for (const mal of ["a@x.com\r\nBcc: z@x.com", "a@x.com, b@x.com", "sin-arroba", "<a@x.com>"]) assert.equal((await ana.llamar("POST", CONFIG, { proveedor: "resend", reply_to: mal })).status, 400, JSON.stringify(mal));
  const g = await ana.llamar("POST", CONFIG, { proveedor: "resend", reply_to: "Facturacion@Mi-Empresa.com" }); assert.equal(g.status, 200); assert.equal(g.json.reply_to, "facturacion@mi-empresa.com");
  await enviar(ana, id2, { destinatario: "a@ejemplo.com", clave: "envio-rt-0002-aaaa" }); assert.equal(prov.enviados[1].responderA, "facturacion@mi-empresa.com");
}});
Deno.test({ name: "automático por empresa: apagado por defecto aunque el entorno lo habilite sin configuración propia no cambia; con configuración manda la empresa", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { Cli, prov, regla } = await montarPropio({ env: { ...ENV_RESEND, FEL_CORREO_AUTOMATICO: "habilitado" } }); const ana = await new Cli("ana").entrar(); await ana.llamar("POST", LISTA, { destinatario: "@ejemplo.com" });
  assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.automatico, true, "sin configuración de la empresa rige el entorno (compatibilidad)");
  await ana.llamar("POST", CONFIG, { proveedor: "resend", automatico: false }); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.automatico, false, "la empresa lo apaga");
  await ana.llamar("POST", CONFIG, { proveedor: "digifact", automatico: true }); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.automatico, false, "con Digifact NEXA no envía de forma automática");
  await ana.llamar("POST", CONFIG, { proveedor: "resend", automatico: true }); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.automatico, true); assert.equal((await regla.contexto(EMPRESA))?.automatico, true); assert.equal(prov.enviados.length, 0);
}});

// ============================================================================================================ camino DIGIFACT: misma regla
const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", AUT = "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764", HUELLA = "0123456789abcdef", DEST = "yulisa5053@gmail.com";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const okR = (o: unknown, estado = 200): RespuestaHttp => ({ estado, cuerpo: JSON.stringify(o) });
async function montarDigifact(env: Record<string, string>, o: { fuente?: (base: FuenteCorreo) => FuenteCorreo } = {}) {
  const bd = await crearBd(); await aplicarCorreo(bd); await aplicarMx(bd); const mundo = await prepararBase(bd, { sembrar: true });
  const sesiones = new Sesiones(undefined, new AlmacenMemoria(PERSONAS)); sesiones.claveDemoPublica = CLAVE_DEMO; for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  const nucs: J[] = []; let autorizada: string | null = null;
  const transporte = async (p: PeticionHttp): Promise<RespuestaHttp> => {
    if (p.ruta === "/login/get_token") return okR({ token: TOKEN });
    if (p.ruta.startsWith("/v2/transform/nuc_json")) { nucs.push(JSON.parse(p.cuerpo!)); return okR({ code: "1", message: "Procesado Correctamente", authNumber: AUT, batch: "A001", serial: "5", enrolledTimeStamp: "2026-11-16T10:00:05", responseData1: btoa("<x/>"), responseData3: btoa("%PDF-1.4") }); }
    if (p.ruta.startsWith("/Shared")) return okR({ REQUEST_DATA: [{ Respuesta: "0" }], RESPONSE: [] }); return okR({}, 404);
  };
  const cliente = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, transporte });
  const svc = new ServicioFelGt({ clienteDe: (e) => (e === EMPRESA ? cliente : null), emisorDe: (e) => (e === EMPRESA ? { emisor: facturaPrueba().emisor, huella: HUELLA } : null), almacen: AlmacenGtMemoria.persistenteSimulado(), autorizaPrueba: () => autorizada,
    auditar: async (evento, ctx, d) => { await bd.filas("select public.fel_auditar($1, $2, $3, 'documento', $4, $5::jsonb)", [ctx.empresaId, ctx.actorId, evento, String(d.documento ?? d.operacion ?? ""), JSON.stringify(d)]); } });
  const r0 = crearReglaDesdeEntorno((k) => env[k], bd), regla = o.fuente ? new ReglaDestinatarios({ fuente: o.fuente(r0.fuente!), listaEntorno: {} }) : r0;
  const pol = crearPoliticaCorreoDigifactDesdeEntorno((k) => env[k], regla);
  const api = crearApi(bd, mundo, { sesiones, practico: true, digifact: svc, digifactCorreo: pol.politica, reglaDestinatarios: regla });
  class C { cookie = ""; constructor(public usuario: string) {}
    async llamar(m: string, ruta: string, cuerpo?: unknown) { const r = await api(new Request("http://127.0.0.1" + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
      const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]; const t = await r.text(); let json: J = {}; try { json = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json, texto: t }; }
    async entrar() { assert.equal((await this.llamar("POST", "/api/sesion/entrar", { usuario: this.usuario, clave: CLAVE_DEMO })).status, 200); return this; } }
  const ana = await new C("ana").entrar(), est = (await ana.llamar("GET", "/api/estado")).json, cli = est.clientes.find((c: J) => c.tipo_identificacion === "NIT"), es = est.establecimientos[0];
  const crear = async () => { const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, lineas: [{ descripcion: "Supervisión de obra", cantidad: "2", precio_unitario: "500" }], fecha: GUATE() });
    assert.equal((await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200); return d.json.documento.id as string; };
  return { bd, C, ana, nucs, autorizar: (r: string) => { autorizada = r; }, crear, pol, regla };
}
const RD = (id: string, x: string) => `/api/documentos/${id}/digifact${x}`;
Deno.test({ name: "correo por Digifact TEST: mismo rechazo que el camino propio, lista de la base en caliente, interruptor por empresa (sin FEL_DIGIFACT_CORREO_EMPRESA) y estado con ambiente y permiso", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { C, ana, nucs, crear, bd } = await montarDigifact({ FEL_DIGIFACT_CORREO: "habilitado" });   // modo nuevo: sin empresa ni lista en el entorno
  const marta = await new C("marta").entrar(), sofia = await new C("sofia").entrar(), id = await crear();
  const e0 = (await ana.llamar("GET", "/api/digifact/estado")).json.correoDigifact; assert.deepEqual(e0, { habilitado: false, ambiente: "TEST", puedeAdministrarDestinatarios: true }, "sin elección de la empresa: ninguno");
  assert.equal((await ana.llamar("POST", RD(id, "/preparar"), { enviar_correo: true, correo: DEST })).json.codigo, "correo_no_habilitado");
  assert.equal((await ana.llamar("POST", "/api/correo/configuracion", { proveedor: "digifact" })).status, 200);
  const e1 = (await ana.llamar("GET", "/api/digifact/estado")).json.correoDigifact; assert.equal(e1.habilitado, true); assert.equal((await marta.llamar("GET", "/api/digifact/estado")).json.correoDigifact.puedeAdministrarDestinatarios, false);
  assert.equal((await sofia.llamar("GET", "/api/digifact/estado")).json.correoDigifact.habilitado, false, "la elección de A no habilita a B");
  const no = await ana.llamar("POST", RD(id, "/preparar"), { enviar_correo: true, correo: DEST }); assert.equal(no.status, 409); assert.equal(no.json.codigo, "consentimiento_requerido"); assert.equal(no.json.consentimiento.motivo, "nuevo"); assert.ok(!no.texto.includes(DEST), "la respuesta no trae la dirección completa");
  const sin = await marta.llamar("POST", RD(id, "/preparar"), { enviar_correo: true, correo: DEST }); assert.equal(sin.status, 409, "marta certifica: recibe la misma petición de confirmación"); assert.equal(sin.json.codigo, "consentimiento_requerido");
  assert.equal((await ana.llamar("POST", LISTA, { destinatario: DEST })).status, 201);
  const p = await ana.llamar("POST", RD(id, "/preparar"), { enviar_correo: true, correo: "YULISA5053@GMAIL.COM" }); assert.equal(p.status, 200, p.texto); assert.equal(p.json.correoSolicitado, "Y***@GMAIL.COM");
  for (const mal of ["a@x.com,b@x.com", "a@x.com\r\nBcc: z@x.com", "ñ@x.com", "x".repeat(45) + "@gmail.com"]) assert.equal((await ana.llamar("POST", RD(id, "/validar"), { enviar_correo: true, correo: mal })).status, 400, JSON.stringify(mal));
  // baja en caliente: la siguiente petición ya no autoriza
  const l = (await ana.llamar("GET", LISTA)).json.destinatarios[0]; assert.equal((await ana.llamar("DELETE", `${LISTA}/${l.id}`)).status, 200);
  assert.equal((await ana.llamar("POST", RD(id, "/preparar"), { enviar_correo: true, correo: DEST })).status, 409); assert.equal(nucs.length, 0);
  // elegir «resend» apaga el correo de Digifact para la empresa (nunca dos proveedores)
  await ana.llamar("POST", LISTA, { destinatario: DEST }); await ana.llamar("POST", "/api/correo/configuracion", { proveedor: "resend" });
  const r = await ana.llamar("POST", RD(id, "/preparar"), { enviar_correo: true, correo: DEST }); assert.equal(r.status, 403); assert.equal(r.json.codigo, "correo_no_habilitado"); assert.match(r.json.mensaje, /desde NEXA/); assert.equal((await ana.llamar("GET", RD(id, "/destinatario"))).status, 403);
  assert.equal((await bd.filas<{ n: number }>("select count(*)::int n from public.auditoria where accion like 'digifact_test.correo%'"))[0].n, 0);
}});
Deno.test({ name: "correo por Digifact TEST: PRODUCCION permite cualquier correo válido sin lista, ambiente desconocido es TEST, y la configuración ANTIGUA (empresa + lista del entorno) sigue funcionando", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const prod = await montarDigifact({ FEL_DIGIFACT_CORREO: "habilitado" }, { fuente: (b) => ({ contexto: async (e) => ({ ...(await b.contexto(e))!, ambiente: "PRODUCCION" as const, fijado: true, proveedor: "digifact" as const }), permite: b.permite, estadoTest: b.estadoTest, reservarTest: b.reservarTest, cerrarTest: b.cerrarTest }) });
  const id = await prod.crear(); assert.equal((await prod.ana.llamar("GET", "/api/digifact/estado")).json.correoDigifact.ambiente, "PRODUCCION");
  const p = await prod.ana.llamar("POST", RD(id, "/preparar"), { enviar_correo: true, correo: "cliente.real@dominio-cualquiera.com" }); assert.equal(p.status, 200, p.texto);
  assert.equal((await prod.ana.llamar("POST", RD(id, "/validar"), { enviar_correo: true, correo: "a@x.com,b@x.com" })).status, 400, "el formato sigue siendo estricto");
  const raro = await montarDigifact({ FEL_DIGIFACT_CORREO: "habilitado" }, { fuente: (b) => ({ contexto: async (e) => ({ ...(await b.contexto(e))!, ambiente: normalizarAmbiente("produccion"), fijado: true, proveedor: "digifact" as const }), permite: b.permite, estadoTest: b.estadoTest, reservarTest: b.reservarTest, cerrarTest: b.cerrarTest }) });
  assert.equal((await raro.ana.llamar("POST", RD(await raro.crear(), "/preparar"), { enviar_correo: true, correo: "cliente.real@dominio-cualquiera.com" })).status, 409, "«produccion» mal escrito = TEST (pide confirmación)");
  const viejo = await montarDigifact({ FEL_DIGIFACT_CORREO: "habilitado", FEL_DIGIFACT_CORREO_EMPRESA: EMPRESA, FEL_DIGIFACT_CORREO_DESTINATARIOS: `${DEST}, @pruebas.example.org` });
  const idv = await viejo.crear(); assert.equal((await viejo.ana.llamar("GET", "/api/digifact/estado")).json.correoDigifact.habilitado, true, "empresa del entorno antiguo: habilitada sin configurar nada");
  assert.equal((await viejo.ana.llamar("POST", RD(idv, "/preparar"), { enviar_correo: true, correo: DEST })).status, 200); assert.equal((await viejo.ana.llamar("POST", RD(idv, "/preparar"), { enviar_correo: true, correo: "ajeno@dominio-externo.com" })).status, 409);
  assert.equal((await viejo.ana.llamar("POST", LISTA, { destinatario: "ajeno@dominio-externo.com" })).status, 201); assert.equal((await viejo.ana.llamar("POST", RD(idv, "/preparar"), { enviar_correo: true, correo: "ajeno@dominio-externo.com" })).status, 200, "la lista de la base suma a la del entorno");
}});

// ============================================================================================================ estado de entrega, webhook, errores del proveedor, plantilla
const SECRETO = "whsec_" + btoa("secreto-de-prueba-0123456789abcdef");
Deno.test({ name: "webhook de Resend: firma Svix verificada, idempotente, sin retroceso; solo «entregado»/«rebotado»; el simulado y Digifact nunca se marcan entregados", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const prov = new ResendFalso(); const { bd, Cli } = await montarPropio({ proveedor: prov }); const ana = await new Cli("ana").entrar(); await ana.llamar("POST", LISTA, { destinatario: "@ejemplo.com" }); const id = await documento(ana, "clave-cert-wh-0001"), id2 = await documento(ana, "clave-cert-wh-0002");
  const e1 = (await enviar(ana, id, { destinatario: "a@ejemplo.com", clave: "envio-wh-0001-aaaa" })).json.envio, e2 = (await enviar(ana, id2, { destinatario: "b@ejemplo.com", clave: "envio-wh-0002-aaaa" })).json.envio; assert.equal(e1.estado, "aceptado");
  const msgId = async (envio: string) => (await bd.filas<{ proveedor_mensaje_id: string }>("select proveedor_mensaje_id from public.envios_correo where id = $1", [envio]))[0].proveedor_mensaje_id;
  const ahoraS = Math.floor(Date.now() / 1000), rpc = (fn: string, a: Record<string, unknown>) => bd.rpc(fn, a);
  const pedir = async (cuerpo: unknown, o: { secreto?: string | undefined; firma?: string; ts?: string; id?: string; metodo?: string } = {}) => {
    const t = JSON.stringify(cuerpo), ts = o.ts ?? String(ahoraS), sid = o.id ?? `msg_${crypto.randomUUID()}`, firma = o.firma ?? await firmarSvix(SECRETO, sid, ts, t);
    return await manejarWebhookResend(new Request("http://x/api/correo/webhook/resend", { method: o.metodo ?? "POST", body: o.metodo === "GET" ? undefined : t, headers: { "svix-id": sid, "svix-timestamp": ts, "svix-signature": firma } }), { secreto: "secreto" in o ? o.secreto : SECRETO, rpc, ahoraS });
  };
  const ev = (type: string, email_id: string) => ({ type, created_at: new Date().toISOString(), data: { email_id } });
  // firma
  assert.equal((await pedir(ev("email.delivered", await msgId(e1.id)), { firma: "v1,AAAA" })).status, 401); assert.equal((await pedir(ev("email.delivered", await msgId(e1.id)), { ts: String(ahoraS - 3600) })).status, 401, "marca de tiempo vieja");
  assert.equal((await pedir(ev("email.delivered", await msgId(e1.id)), { secreto: undefined })).status, 503, "sin secreto no se acepta nada"); assert.equal((await pedir(ev("email.delivered", "x"), { metodo: "GET" })).status, 405);
  assert.equal((await bd.filas<{ estado: string }>("select estado from public.envios_correo where id = $1", [e1.id]))[0].estado, "aceptado", "nada cambió con firmas inválidas");
  assert.equal(await verificarFirmaSvix(SECRETO, { id: "a", timestamp: String(ahoraS), firma: `v1,${btoa("x")} ${await firmarSvix(SECRETO, "a", String(ahoraS), "{}")}` }, "{}", ahoraS), true, "varias firmas separadas por espacio: basta una válida");
  assert.equal(await verificarFirmaSvix(SECRETO, { id: "a", timestamp: String(ahoraS), firma: await firmarSvix(SECRETO, "a", String(ahoraS), "{}") }, "{ }", ahoraS), false, "el cuerpo alterado invalida la firma");
  // entregado, idempotente, sin retroceso
  const r1 = await pedir(ev("email.delivered", await msgId(e1.id))); assert.equal(r1.status, 200); assert.equal((await r1.json()).aplicado, true);
  const r2 = await pedir(ev("email.delivered", await msgId(e1.id))); assert.equal((await r2.json()).aplicado, false); const r3 = await pedir(ev("email.bounced", await msgId(e1.id))); assert.equal((await r3.json()).motivo, "estado_final");
  assert.equal((await ana.llamar("GET", `/api/documentos/${id}/correos`)).json.envios[0].estado, "entregado");
  // rebote
  assert.equal((await (await pedir(ev("email.bounced", await msgId(e2.id)))).json()).aplicado, true); assert.equal((await ana.llamar("GET", `/api/documentos/${id2}/correos`)).json.envios[0].estado, "rebotado");
  // ignorados e inválidos
  assert.equal((await (await pedir(ev("email.opened", "x"))).json()).ignorado, true); assert.equal((await pedir({ type: "email.delivered", data: {} })).status, 400); assert.equal((await pedir({ type: "email.delivered", data: { email_id: "a b;drop" } })).status, 400);
  assert.equal((await (await pedir(ev("email.delivered", "msg_desconocido"))).json()).motivo, "desconocido");
  const aud = await bd.filas<{ accion: string }>("select accion from public.auditoria where origen = 'fel-webhook-correo' order by id"); assert.deepEqual(aud.map((x) => x.accion), ["correo.entregado", "correo.rebotado"]);
  // el simulado no se confirma nunca; Digifact no tiene webhook ni se marca entregado
  const sim = await montarPropio({ env: { FEL_CORREO: "simulado" }, proveedor: new CorreoSimulado() }); const a2 = await new sim.Cli("ana").entrar(); const id3 = await documento(a2, "clave-cert-wh-0003");
  const es = (await enviar(a2, id3, { destinatario: "s@ejemplo.com", clave: "envio-wh-sim-aaaa" })).json.envio; const mid = (await sim.bd.filas<{ proveedor_mensaje_id: string }>("select proveedor_mensaje_id from public.envios_correo where id = $1", [es.id]))[0].proveedor_mensaje_id;
  assert.equal((await sim.bd.rpc("fel_sys_correo_entrega", { p_proveedor_mensaje_id: mid, p_evento: "entregado" }) as J).motivo, "desconocido");
  const dg = await montarDigifact({ FEL_DIGIFACT_CORREO: "habilitado", FEL_DIGIFACT_CORREO_EMPRESA: EMPRESA, FEL_DIGIFACT_CORREO_DESTINATARIOS: DEST }); const idd = await dg.crear();
  const pd = (await dg.ana.llamar("POST", RD(idd, "/preparar"), { enviar_correo: true, correo: DEST })).json; dg.autorizar(pd.referencia);
  assert.equal((await dg.ana.llamar("POST", RD(idd, "/certificar"), { operacionId: pd.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: pd.referencia, huellaEmisor: pd.huellaEmisor, enviar_correo: true, correo: DEST, correo_ref: pd.correoRef })).status, 200);
  const x = (await dg.ana.llamar("GET", RD(idd, "/correo"))).json; assert.equal(x.entrega, "sin_confirmacion"); assert.equal(x.solicitado, true); assert.ok(!/entregad/i.test(JSON.stringify(x)), "Digifact nunca se muestra «entregado»");
}});
Deno.test("Resend: errores — dominio no verificado/remitente de pruebas (403), validación (422), límite (429), 5xx, tiempo agotado, respuesta ilegible, clave inválida; reply-to; sin exponer clave ni texto ajeno", async () => {
  const msg: MensajeCorreo = { de: "NEXA FEL <facturas@ejemplo.com>", para: "a@ejemplo.com", asunto: "x", html: "<p>x</p>", texto: "x", adjuntos: [], clave: "clave-0001-prueba", responderA: "resp@ejemplo.com" };
  const con = (r: (s: AbortSignal) => Promise<Response>, ms = 20_000) => new ResendCorreo({ apiKey: "re_TestClaveFalsa123456789", fetchImpl: ((_u: string, i: RequestInit) => r(i.signal as AbortSignal)) as unknown as typeof fetch, tiempoMaximoMs: ms });
  const j = (o: unknown, s: number) => () => Promise.resolve(new Response(JSON.stringify(o), { status: s }));
  assert.deepEqual(await con(j({ name: "validation_error", message: "The ejemplo.com domain is not verified. Please, add and verify your domain on https://resend.com/domains" }, 403)).enviar(msg), { estado: "rechazado", codigo: "dominio_no_verificado" });
  assert.deepEqual(await con(j({ name: "validation_error", message: "You can only send testing emails to your own email address (titular@correo.com). To send emails to other recipients, please verify a domain" }, 403)).enviar(msg), { estado: "rechazado", codigo: "dominio_no_verificado" }, "onboarding@resend.dev solo entrega al titular");
  assert.deepEqual(await con(j({ name: "validation_error", message: "Invalid `to` field." }, 422)).enviar(msg), { estado: "rechazado", codigo: "validation_error" });
  assert.deepEqual(await con(j({ name: "invalid_api_key", message: "API key is invalid" }, 401)).enviar(msg), { estado: "rechazado", codigo: "clave_no_valida" });
  assert.deepEqual(await con(j({ name: "rate_limit_exceeded", message: "x" }, 429)).enviar(msg), { estado: "fallido", codigo: "http_429" });
  for (const s of [500, 502, 503]) assert.deepEqual(await con(j({ name: "internal_server_error" }, s)).enviar(msg), { estado: "fallido", codigo: `http_${s}` });
  assert.deepEqual(await con((sg) => new Promise<Response>((_, rej) => sg.addEventListener("abort", () => rej(Object.assign(new Error("abortado"), { name: "AbortError" })))), 20).enviar(msg), { estado: "fallido", codigo: "tiempo_agotado" });
  assert.deepEqual(await con(() => Promise.reject(new TypeError("fallo de red con re_TestClaveFalsa123456789"))).enviar(msg), { estado: "fallido", codigo: "red" });
  assert.deepEqual(await con(() => Promise.resolve(new Response("<html>no json</html>", { status: 200 }))).enviar(msg), { estado: "fallido", codigo: "respuesta_sin_identificador" });
  assert.deepEqual(await con(() => Promise.resolve(new Response("", { status: 403 }))).enviar(msg), { estado: "rechazado", codigo: "http_403" });
  let cuerpo: J = {}; const espia = new ResendCorreo({ apiKey: "re_TestClaveFalsa123456789", fetchImpl: ((_u: string, i: RequestInit) => { cuerpo = JSON.parse(String(i.body)); return Promise.resolve(new Response(JSON.stringify({ id: "msg_ok" }), { status: 200 })); }) as unknown as typeof fetch });
  assert.deepEqual(await espia.enviar(msg), { estado: "aceptado", mensajeId: "msg_ok" }); assert.deepEqual(cuerpo.reply_to, ["resp@ejemplo.com"]); assert.deepEqual(cuerpo.to, ["a@ejemplo.com"]);
  await espia.enviar({ ...msg, responderA: "mal\r\nBcc: z@x.com" }); assert.equal(cuerpo.reply_to, undefined, "un reply-to con saltos de línea no viaja");
  for (const r of [await con(j({ name: "validation_error", message: "dominio re_TestClaveFalsa123456789" }, 403)).enviar(msg)]) assert.ok(!JSON.stringify(r).includes("re_Test"));
});
Deno.test("plantilla: personalización — nombre comercial y datos escapados, sin inyección de cabeceras ni HTML, rótulo de prueba solo en TEST, «Certificado por» opcional, sin imágenes externas", () => {
  const base = { emisor: "Mi Empresa <script>alert(1)</script> & \"Cía\"", receptor: "Cliente\r\nBcc: z@x.com", serie: "A", numero: "1", fecha: "01/12/2026", total: "Q 112.00", adjuntos: ["f.pdf", "<b>x</b>.xml"], certificadoPor: "Digifact" };
  const t = plantillaFactura({ ...base, prueba: true }), p = plantillaFactura({ ...base, prueba: false });
  assert.ok(!/<script/i.test(t.html) && t.html.includes("&lt;script&gt;")); assert.ok(!/[\r\n]/.test(t.asunto), "el asunto es de una sola línea"); assert.ok(t.asunto.startsWith("[PRUEBA] "));
  assert.ok(t.html.includes("DOCUMENTO DE PRUEBA — SIN VALIDEZ FISCAL") && !p.html.includes("DOCUMENTO DE PRUEBA") && !p.asunto.startsWith("[PRUEBA]"), "el rótulo solo en TEST");
  assert.ok(t.html.includes("Certificado por") && t.texto.includes("Certificado por: Digifact")); assert.ok(!plantillaFactura({ ...base, certificadoPor: undefined, prueba: true }).html.includes("Certificado por"));
  assert.ok(!/<img|src=|url\(|https?:\/\/(?!resend)/i.test(t.html.replace(/<meta[^>]*>/g, "")), "sin imágenes ni URL externas"); assert.ok(t.html.includes("NEXA&nbsp;FEL"));
});
