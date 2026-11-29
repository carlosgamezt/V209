// Web Worker de la demostracion de NEXA FEL EN EL NAVEGADOR (SIMULADA, sin Supabase, sin servidor).
// Equivale a servidor.ts (modo local con inicio de sesion) pero sin Deno.serve: monta la MISMA API (src/api.ts) sobre PGlite dentro del navegador y atiende peticiones por postMessage.
// Protocolo:  pagina → worker {t:"iniciar", persistente, wasmUrl, dataUrl} | {t:"req", id, method, url, headers:[[k,v]], body:ArrayBuffer|null}
//             worker → pagina {t:"progreso", texto} | {t:"listo", modo} | {t:"fallo", mensaje} | {t:"res", id, status, statusText, headers:[[k,v]], setCookie:[…], body:ArrayBuffer}
// Las peticiones se atienden UNA A UNA (cola): el contexto de peticion (AsyncLocalStorage) es un reemplazo sin aislamiento por tarea; la cola es lo que lo hace correcto.
import { EnvioPosteriorSimulado } from "../../proveedores/src/correo_digifact_posterior.ts";
import "./shims/deno.js";                     // PRIMERO: define Deno.env antes de evaluar los modulos de la API
import { setCookiesDe } from "./shims/response_cookies.js";
import { crearBdNavegador, VERSION_ESQUEMA } from "./bd_navegador.ts";
import { AlmacenMemoria, AlmacenPg } from "../src/almacen.ts";
import { sembrar, mundoExistente } from "../src/mundo_demo.ts";
import { CLAVE_DEMO, PERSONAS, sembrarPractico } from "../src/mundo_practico.ts";
import { Sesiones } from "../src/sesiones.ts";
import { crearApi } from "../src/api.ts";
import { crearDigifactDesdeEntorno } from "../src/digifact_entorno.ts";
import { AlmacenGtPg } from "../../proveedores/src/almacen_gt_pg.ts";
import { AlmacenAnulacionPg } from "../../proveedores/src/almacen_anulacion_pg.ts";
import { leerParametrosPlazo } from "../src/anulacion_plazo.ts";
import { huellaEmisor } from "../../proveedores/src/datos_emisor.ts";
import { EMPRESA, USUARIOS } from "../src/mundo_demo.ts";
import { crearFetchDigifactSimulado, prepararTablaSimulador } from "./digifact_http_simulado.ts";
import { crearReglaDesdeEntorno } from "../src/correo/destinatarios.ts";
import { crearPoliticaCorreoDigifactDesdeEntorno } from "../src/digifact_correo_entorno.ts";

const env = (k: string) => (globalThis as any).Deno.env.get(k) as string | undefined;
const aPagina = (m: unknown, t?: Transferable[]) => (self as unknown as Worker).postMessage(m, t ?? []);
let api: ((req: Request) => Promise<Response>) | null = null, cola: Promise<unknown> = Promise.resolve(), listo!: Promise<void>, ok!: () => void, mal!: (e: unknown) => void;
listo = new Promise<void>((a, b) => { ok = a; mal = b; }); listo.catch(() => {});

// MODOS del correo (siempre el proveedor SIMULADO: no sale nada a la red):
//   «simulado»   (por defecto, «comercial simulado»): ambiente PRODUCCION de la regla ⇒ cualquier dirección con formato válido, SIN lista y sin ningún aviso de autorización previa, tanto en el correo de Digifact
//                al certificar como en el módulo propio (envío manual y reenvío).
//   «test»       se aplica la REGLA ÚNICA de destinatarios en ambiente TEST (src/correo/destinatarios.ts): solo la lista de destinatarios de prueba de la empresa (Configuración → Correo).
//   «produccion» igual que el modo por defecto, pero aplicando la regla del módulo propio (en el producto real la BASE impide canales de producción: restricción canal_solo_simulado_chk).
// Se elige con ?correo=test|produccion (o por mensaje, para las pruebas); nunca persiste. No cambia nada más del servicio.
type ModoCorreo = "simulado" | "test" | "produccion";
let ambienteForzado: "PRODUCCION" | null = "PRODUCCION"; const cfgCorreo = { remitente: "NEXA FEL <facturas@nexa-fel.example>", destinatarioPermitido: () => true as boolean, automatico: false, simulado: true, regla: undefined as unknown, limites: undefined as unknown };
function fijarModoCorreo(v: string): ModoCorreo { const modo: ModoCorreo = v === "test" || v === "produccion" ? v : "simulado"; cfgCorreo.simulado = modo === "simulado"; ambienteForzado = modo === "test" ? null : "PRODUCCION"; return modo; }
function envolverAmbiente(bd: { rpc: (fn: string, a: Record<string, unknown>) => Promise<unknown> }) {
  const rpc = bd.rpc.bind(bd);
  bd.rpc = async (fn, args) => { const r = await rpc(fn, args); if (fn === "fel_sys_correo_contexto" && ambienteForzado && r && typeof r === "object") return { ...(r as object), ambiente: ambienteForzado }; return r; };
}

async function iniciar(m: { persistente: boolean; wasmUrl: string; dataUrl: string; modoCorreo?: string }) {
  const progreso = (texto: string) => aPagina({ t: "progreso", texto });
  progreso("Descargando el motor de base de datos (PostgreSQL en WebAssembly)…");
  const [wasmModule, fsBundle] = await Promise.all([WebAssembly.compileStreaming(fetch(m.wasmUrl)), fetch(m.dataUrl).then((r) => { if (!r.ok) throw new Error("no se pudo descargar postgres.data"); return r.blob(); })]);
  progreso("Iniciando PostgreSQL en el navegador…");
  const { bd, nueva } = await crearBdNavegador({ persistente: m.persistente, modulos: { wasmModule, fsBundle }, aviso: progreso });
  envolverAmbiente(bd);
  let mundo;
  if (nueva) { progreso("Sembrando los datos de ejemplo (empresa, clientes, productos)…"); mundo = await sembrar(bd); await sembrarPractico(bd); await bd.ejecutar("insert into public.demo_entorno default values");
    // correo de la empresa: Digifact (único proveedor; al certificar y, con el adaptador SIMULADO del envío posterior, enviar/reenviar/corregir); se guarda una vez al sembrar
    await bd.filas("select public.fel_op_correo_config_guardar($1, $2, 'digifact', null, false)", [USUARIOS.ana.id, EMPRESA]); }
  else mundo = await mundoExistente(bd);
  progreso("Preparando el inicio de sesión de demostración…");
  // Cuentas de demostracion (contraseña visible a proposito: TODO es simulado). En modo persistente las cuentas y sesiones viven en la base; en memoria, en el worker.
  const sesiones = new Sesiones(undefined, m.persistente ? new AlmacenPg(bd) : new AlmacenMemoria(PERSONAS));
  sesiones.auditar = async (evento, usuario, detalle = {}) => { try { const c = await sesiones.almacen.cuenta(usuario); await bd.filas("select public.fel_auditar($1, $2, $3, $4, $5, $6)", [c?.persona.empresa ?? null, c?.persona.id ?? null, `demo.${evento}`, "sesion", usuario, { ...detalle, existe: !!c }]); } catch (e) { console.error("auditoría:", (e as Error).message); } };
  sesiones.claveDemoPublica = CLAVE_DEMO; sesiones.forzarSeguro = false;
  for (const k of Object.keys(PERSONAS)) { if (m.persistente && await sesiones.persona(k)) continue; await sesiones.registrar(k, CLAVE_DEMO, (PERSONAS as any)[k]); }
  // ---- Digifact TEST SIMULADO a nivel HTTP (digifact_http_simulado.ts): el servicio real (certificar, consultar, anular) arma por «variables de entorno» FICTICIAS y contesta el simulador local; sin red ni credenciales reales.
  await prepararTablaSimulador(bd);
  const DATOS_EMISOR = { nit: "7770001", nombre: "EMPRESA DEMO, S.A. (FICTICIA)", nombreComercial: "Empresa Demo", afiliacionIva: "GEN", codigoEstablecimiento: "1", correo: "", direccion: { direccion: "DIRECCION FICTICIA 1", codigoPostal: "01001", municipio: "Guatemala", departamento: "GUATEMALA", pais: "GT" }, frases: [{ tipo: 1, escenario: 1 }] };
  const ENV_DEMO: Record<string, string> = { FEL_DIGIFACT_TEST: "habilitado", FEL_DIGIFACT_TEST_EMPRESA: EMPRESA, DIGIFACT_TEST_USERNAME: "USUARIO_SIMULADO", DIGIFACT_TEST_PASSWORD: "clave-simulada-sin-valor", DIGIFACT_TEST_NIT: "7770001",
    FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(DATOS_EMISOR), FEL_DIGIFACT_TEST_HUELLA: await huellaEmisor({ ...DATOS_EMISOR }), FEL_DIGIFACT_AUTORIZA_REFERENCIA: "CICLO-TEST", FEL_DIGIFACT_ANULACION: "test", FEL_DIGIFACT_CORREO: "habilitado", FEL_DIGIFACT_CORREO_EMPRESA: EMPRESA };
  const envDemo = (k: string) => ENV_DEMO[k];
  const digifact = await crearDigifactDesdeEntorno(envDemo, { almacen: new AlmacenGtPg(bd.filas, bd.rpc), almacenAnulacion: new AlmacenAnulacionPg(bd.filas, bd.rpc), fetchImpl: crearFetchDigifactSimulado(bd), esperaAnulacionMs: 0, parametrosPlazoAnulacion: () => leerParametrosPlazo(bd, envDemo),
    auditar: async (evento, ctx, d) => { await bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: evento, p_entidad: "documento", p_entidad_id: String(d.documento ?? d.operacion ?? ""), p_datos: JSON.stringify(d) }); } });
  if (!digifact.servicio) throw new Error("Digifact simulado no se pudo armar: " + digifact.motivo);
  const reglaDest = crearReglaDesdeEntorno(env, bd);
  const correoDg = crearPoliticaCorreoDigifactDesdeEntorno(envDemo, reglaDest);   // correo de la factura por Digifact AL CERTIFICAR (simulado): habilitado para la empresa de la demostracion
  cfgCorreo.regla = reglaDest; fijarModoCorreo(m.modoCorreo ?? "simulado");
  const correo = { motivo: "Correo de la factura por DIGIFACT SIMULADO (módulo propio de correo/Resend APAGADO: DECISIÓN OFICIAL)" };   // el módulo propio no se crea: ninguna pantalla ni ruta de envío propio en la demostración
  api = crearApi(bd, mundo, { sesiones, practico: true, mfa: new Map(), digifact: digifact.servicio, digifactCorreo: correoDg.politica, reglaDestinatarios: reglaDest, correoDigifactPosterior: new EnvioPosteriorSimulado() });   // DEMO: adaptador SIMULADO del envío posterior por Digifact (el servicio oficial aún no está documentado; el producto usa «no disponible»)
  aPagina({ t: "listo", modo: m.persistente ? "idb" : "memoria", version: VERSION_ESQUEMA, correo: correo.motivo });
  ok();
}

async function atender(m: { method: string; url: string; headers: [string, string][]; body: ArrayBuffer | null }) {
  await listo; const h = new Headers(m.headers);
  const sinCookie = new Headers(m.headers.filter(([k]) => k.toLowerCase() !== "cookie"));
  const sinCuerpo = m.method === "GET" || m.method === "HEAD";
  const req = new Request(m.url, { method: m.method, headers: sinCookie, body: sinCuerpo || !m.body ? undefined : m.body });
  Object.defineProperty(req, "headers", { value: h });   // Request filtra «cookie» (forbidden header); Headers suelto no: la API la lee de aqui
  const r = await api!(req);
  const cuerpo = [101, 204, 205, 304].includes(r.status) ? new ArrayBuffer(0) : await r.arrayBuffer();
  const hs: [string, string][] = []; r.headers.forEach((v, k) => { if (k.toLowerCase() !== "set-cookie") hs.push([k, v]); });
  return { status: r.status, statusText: r.statusText, headers: hs, setCookie: setCookiesDe(r), body: cuerpo };
}

self.onmessage = (ev: MessageEvent) => {
  const m = ev.data;
  if (m.t === "iniciar") { iniciar(m).catch((e) => { aPagina({ t: "fallo", mensaje: String(e?.stack ?? e) }); mal(e); }); return; }
  if (m.t === "ambiente") { cola = cola.then(() => { aPagina({ t: "ambiente-ok", valor: fijarModoCorreo(String(m.valor)) }); }); return; }
  if (m.t === "req") {
    cola = cola.then(async () => {   // COLA (mutex): una peticion a la vez
      try { const r = await atender(m); aPagina({ t: "res", id: m.id, ...r }, [r.body]); }
      catch (e) { aPagina({ t: "res", id: m.id, status: 500, statusText: "", headers: [["content-type", "application/json"]], setCookie: [], body: new TextEncoder().encode(JSON.stringify({ codigo: "interno", mensaje: "Error interno de la demostración" })).buffer }); console.error(e); }
    });
  }
};
