// Rutas de la API para el envío de facturas por correo. Todo ocurre en el servidor: el navegador solo manda la intención (destinatario, clave de la solicitud, confirmación) y recibe el resultado.
// La empresa, la persona y los permisos salen de la SESIÓN; nunca de lo que mande el navegador. Ni claves ni adjuntos viajan por aquí.
import type { CtxDigifact } from "./api_digifact.ts";
import { ErrorCorreo, type ServicioCorreo } from "./correo/servicio.ts";
import type { BdDemo } from "./bd.ts";
import { crearLimitador } from "./receptor_nit.ts";
import { entradaListaValida, formatoValido, PERMISO_CONFIGURAR, PERMISO_DESTINATARIOS, VERSION_TEXTO_CONSENTIMIENTO, type ReglaDestinatarios } from "./correo/destinatarios.ts";

/** Lo que la administración de destinatarios de prueba necesita del servidor: la base (solo por funciones `fel_op_correo_*`, sin SQL directo) y la regla única. */
export interface ExtrasCorreo { bd?: BdDemo; regla?: ReglaDestinatarios }
const limAdmin = new WeakMap<object, (k: string) => boolean>();
const limConsulta = new WeakMap<object, (k: string) => boolean>();   // consultas del estado del destinatario (90 por minuto y por persona: una por correo escrito, con espera)   // tope de cambios por minuto y por persona (por base)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_IMPORTAR = 100;
/** Texto pegado → elementos: uno por línea o separados por coma / punto y coma; acepta «Nombre <correo@x.com>». Lo que quede con espacios no es un destinatario válido y se informará como rechazado. */
export function partirLista(texto: string): string[] {
  return String(texto ?? "").split(/[\r\n,;\t]+/).map((e) => e.trim()).filter(Boolean).map((e) => /<([^<>\s]+)>\s*$/.exec(e)?.[1] ?? e);
}
const NO_HABILITADO = { codigo: "correo_no_habilitado", mensaje: "El envío por correo no está habilitado en este servidor." };

/** Atiende las rutas de correo. Devuelve null si la ruta no es de este módulo. */
export async function rutasCorreo(c: CtxDigifact, svc: ServicioCorreo | undefined, x: ExtrasCorreo = {}): Promise<Response | null> {
  const { m, ruta } = c; let r: RegExpExecArray | null;
  const esEstado = m === "GET" && ruta === "/api/correo/estado";
  const esHistorial = m === "GET" && (r = /^\/api\/documentos\/([^/]+)\/correos$/.exec(ruta));
  const esEnvio = m === "POST" && (r = /^\/api\/documentos\/([^/]+)\/correo$/.exec(ruta));
  const esDest = /^\/api\/correo\/destinatarios-prueba(?:\/([^/]+?)(\/baja)?)?$/.exec(ruta), esConfig = ruta === "/api/correo/configuracion";
  const esConsentir = m === "POST" && ruta === "/api/correo/destinatarios-prueba/consentir";
  const esEstadoDest = m === "POST" && ruta === "/api/correo/destinatarios-prueba/estado";   // ¿hace falta confirmar a este destinatario? SOLO lectura; la dirección va en el CUERPO (nunca en la URL ni en los registros)   // CONSENTIMIENTO declarado en TEST (permiso de facturación, sin administrador)
  if (!esEstado && !esHistorial && !esEnvio && !esDest && !esConfig) return null;
  try {
    const permisos = await c.permisos();
    if (esEstadoDest) {   // lo consulta el FORMULARIO al escribir el destinatario (con espera): así la confirmación se pide ANTES de certificar y nunca como sorpresa durante la certificación. Solo quien certifica; límites por persona; sin datos de otras empresas
      if (!permisos.includes("fiscal.certificar")) return c.json({ codigo: "no_autorizado", mensaje: "No tienes permiso para certificar facturas." }, 403);
      if (!x.bd || !x.regla) return c.json({ codigo: "correo_no_habilitado", mensaje: "La confirmación de destinatarios no está disponible en este servidor." }, 503);
      if (!limAdmin.has(x.bd)) limAdmin.set(x.bd, crearLimitador(20)); if (!limConsulta.has(x.bd)) limConsulta.set(x.bd, crearLimitador(90));
      if (!limConsulta.get(x.bd)!(`e:${c.a.id}`)) return c.json({ codigo: "demasiadas_solicitudes", mensaje: "Demasiadas consultas seguidas. Intenta de nuevo en un minuto." }, 429);
      const b = await c.cuerpo(), dest = typeof b.destinatario === "string" ? b.destinatario.trim() : "";
      const e = await x.regla.estado({ empresaId: c.empresa, permisos }, dest, "digifact");
      if (e.ok) return c.json({ ambiente: e.ambiente, estado: e.estado, ...(e.estado === "permitido" && "vence_en" in e && e.vence_en ? { vence_en: e.vence_en } : {}) });
      if (e.codigo === "CONSENTIMIENTO_REQUERIDO") return c.json({ ambiente: e.ambiente, estado: "consentimiento_requerido", consentimiento: e.consentimiento });
      return c.json({ codigo: e.codigo.toLowerCase(), mensaje: e.mensaje }, e.status);
    }
    if (esConsentir) {   // quien certifica (fiscal.certificar) confirma que el titular del correo aceptó recibir un documento de PRUEBA; empresa y persona SIEMPRE de la sesión; en PRODUCCION no existe tal confirmación
      if (!permisos.includes("fiscal.certificar")) return c.json({ codigo: "no_autorizado", mensaje: "No tienes permiso para confirmar destinatarios de prueba." }, 403);
      if (!x.bd || !x.regla) return c.json({ codigo: "correo_no_habilitado", mensaje: "La confirmación de destinatarios no está disponible en este servidor." }, 503);
      if (!limAdmin.has(x.bd)) limAdmin.set(x.bd, crearLimitador(20)); if (!limAdmin.get(x.bd)!(`w:${c.a.id}`)) return c.json({ codigo: "demasiadas_solicitudes", mensaje: "Demasiadas solicitudes seguidas. Intenta de nuevo en un minuto." }, 429);
      const b = await c.cuerpo(), dest = typeof b.destinatario === "string" ? b.destinatario.trim() : "";
      if (b.confirmo !== true) return c.json({ codigo: "confirmacion_requerida", mensaje: "Marca la casilla para confirmar que el titular aceptó recibir el documento de prueba." }, 400);
      if (!formatoValido(dest, "digifact")) return c.json({ codigo: "correo_invalido", mensaje: "El correo electrónico no es válido (hasta 50 caracteres)." }, 400);
      if ((await x.regla.ambiente(c.empresa)) === "PRODUCCION") return c.json({ codigo: "consentimiento_no_aplica", mensaje: "En producción no se pide confirmación previa del destinatario." }, 409);
      const r = await x.bd.rpc("fel_op_correo_consentir", { p_actor: c.a.id, p_empresa: c.empresa, p_destinatario: dest, p_ahora: x.regla.ahora().toISOString(), p_vigencia_dias: x.regla.config.vigenciaDias, p_texto_version: VERSION_TEXTO_CONSENTIMIENTO, p_reactivar: b.reactivar === true }) as { ok?: boolean; motivo?: string; estado?: string; vence_en?: string; reactivado?: boolean } | null;
      if (!r?.ok) return c.json({ codigo: "destinatario_dado_de_baja", mensaje: "Este correo fue dado de baja. Para volver a enviarle confirma de nuevo, de forma explícita, que su titular aceptó recibirlo.", reactivar_posible: true }, 409);
      return c.json({ estado: r.estado, vence_en: r.vence_en ?? null, reactivado: r.reactivado === true }, 201);
    }
    if (esDest || esConfig) {   // administración de destinatarios de prueba y del proveedor por empresa: permiso exigido AQUÍ y otra vez en la base; empresa y persona SIEMPRE de la sesión; la lista solo la ve quien administra
      const permiso = esDest ? PERMISO_DESTINATARIOS : PERMISO_CONFIGURAR;
      if (esConfig && m === "GET" ? !(permisos.includes(PERMISO_CONFIGURAR) || permisos.includes(PERMISO_DESTINATARIOS)) : !permisos.includes(permiso)) return c.json({ codigo: "no_autorizado", mensaje: "No tienes permiso para administrar el correo de facturas de la empresa." }, 403);
      if (!x.bd) return c.json({ codigo: "correo_no_habilitado", mensaje: "La administración de destinatarios no está disponible en este servidor." }, 503);
      if (!limAdmin.has(x.bd)) limAdmin.set(x.bd, crearLimitador(m === "GET" ? 60 : 20));
      const lim = limAdmin.get(x.bd)!; if (!lim(`${m === "GET" ? "g" : "w"}:${c.a.id}`)) return c.json({ codigo: "demasiadas_solicitudes", mensaje: "Demasiadas solicitudes seguidas. Intenta de nuevo en un minuto." }, 429);
      const p = { p_actor: c.a.id, p_empresa: c.empresa };
      if (esConfig) {
        if (m === "GET") return c.json(await x.bd.rpc("fel_op_correo_config_leer", p));
        if (m !== "POST") return c.json({ codigo: "metodo_no_permitido", mensaje: "Método no permitido." }, 405);
        const b = await c.cuerpo(), prov = String(b.proveedor ?? ""), rt = typeof b.reply_to === "string" ? b.reply_to.trim() : "";
        if (!["ninguno", "digifact", "resend", "ambos"].includes(prov)) return c.json({ codigo: "entrada_invalida", mensaje: "Proveedor de correo no válido." }, 400);
        if (rt && !formatoValido(rt, "propio")) return c.json({ codigo: "entrada_invalida", mensaje: "La dirección de respuesta no es válida." }, 400);
        const guardado = await x.bd.rpc("fel_op_correo_config_guardar", { ...p, p_proveedor: prov, p_reply_to: rt || null, p_automatico: b.automatico === true, p_confirma_ambos: b.confirma_ambos === true });
        x.regla?.invalidarContexto(c.empresa);   // el proveedor o el ambiente cambió: la caché corta del contexto se olvida
        return c.json(guardado);
      }
      const id = esDest![1];
      if (id === "historial" && m === "GET" && !esDest![2]) return c.json(await x.bd.rpc("fel_op_correo_destinatarios_historial", p));   // auditoría visible: quién agregó o quitó qué y cuándo (incluye lo quitado)
      if (id === "importar" && m === "POST" && !esDest![2]) {   // importar varios de una vez (texto pegado): cada elemento se valida y se agrega por separado; uno inválido NO impide los demás
        const b = await c.cuerpo(), partes = partirLista(typeof b.texto === "string" ? b.texto : Array.isArray(b.lista) ? b.lista.filter((v) => typeof v === "string").join("\n") : "");
        if (!partes.length) return c.json({ codigo: "entrada_invalida", mensaje: "Pega al menos un correo o un dominio con @ (uno por línea o separados por coma)." }, 400);
        const vistos = new Set<string>(), unicos = partes.filter((v) => { const k = v.toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true; });
        if (unicos.length > MAX_IMPORTAR) return c.json({ codigo: "entrada_invalida", mensaje: `Se pueden importar hasta ${MAX_IMPORTAR} a la vez (pegaste ${unicos.length}).` }, 400);
        const validos = unicos.filter((v) => entradaListaValida(v)), db = validos.length ? await x.bd.rpc("fel_op_correo_destinatarios_importar", { ...p, p_lista: validos.map((v) => entradaListaValida(v)!) }) as { resultados: { valor: string; ok: boolean; motivo: string | null }[] } : { resultados: [] };
        let k = 0; const resultados = unicos.map((v) => entradaListaValida(v) ? db.resultados[k++] : { valor: v.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120), ok: false, motivo: "No es un correo válido ni un dominio con @." });
        const agregados = resultados.filter((r) => r?.ok).length;
        return c.json({ agregados, rechazados: resultados.length - agregados, duplicados_en_la_lista: partes.length - unicos.length, resultados }, agregados ? 201 : 200);
      }
      if (!id && m === "GET") return c.json(await x.bd.rpc("fel_op_correo_destinatarios_listar", p));
      if (!id && m === "POST") {
        const b = await c.cuerpo(), d = entradaListaValida(b.destinatario);   // formato estricto, un solo destinatario o un solo @dominio, sin saltos de línea
        if (!d) return c.json({ codigo: "entrada_invalida", mensaje: "Escribe un correo válido o un dominio con @ (por ejemplo @empresa.com)." }, 400);
        return c.json(await x.bd.rpc("fel_op_correo_destinatario_agregar", { ...p, p_destinatario: d }), 201);
      }
      if (id && ((m === "DELETE" && !esDest![2]) || (m === "POST" && esDest![2]))) {   // POST …/baja es el equivalente de DELETE para el intermediario de la nube (solo deja pasar GET y POST)
        if (!UUID.test(id)) return c.json({ codigo: "entrada_invalida", mensaje: "Identificador no válido." }, 400);
        const mb = m === "POST" ? await c.cuerpo().catch(() => ({} as Record<string, unknown>)) : {}, motivo = typeof mb.motivo === "string" ? mb.motivo.trim() : "";   // BAJA con motivo opcional: la dirección queda bloqueada en TEST aunque haya tenido consentimiento
        if (motivo.length > 200 || /[\u0000-\u001f\u007f]/.test(motivo)) return c.json({ codigo: "entrada_invalida", mensaje: "El motivo admite hasta 200 caracteres en una sola línea." }, 400);
        return c.json(await x.bd.rpc("fel_op_correo_destinatario_baja", { ...p, p_id: id, p_motivo: motivo || null }));
      }
      return c.json({ codigo: "metodo_no_permitido", mensaje: "Método no permitido." }, 405);
    }
    if (esEstado) {
      const disponible = !!svc && await svc.disponible(), cx = x.regla ? await x.regla.contexto(c.empresa) : null, auto = svc ? await svc.automaticoPara(c.empresa) : false;
      return c.json({ habilitado: disponible, proveedor: svc?.proveedorNombre ?? null, automatico: auto && disponible, ambiente: cx?.ambiente ?? "TEST",
        puedeVer: permisos.includes("correos.ver"), puedeEnviar: permisos.includes("correos.enviar"), puedeReenviar: permisos.includes("correos.reenviar"), puedeAdministrarDestinatarios: permisos.includes(PERMISO_DESTINATARIOS), puedeConfigurar: permisos.includes(PERMISO_CONFIGURAR),
        proveedorEmpresa: cx?.fijado ? cx.proveedor : null });
    }
    if (!svc || !(await svc.disponible())) return c.json(NO_HABILITADO, 503);
    const ctx = { empresaId: c.empresa, actorId: c.a.id, permisos };
    const docId = c.id(r![1]);
    if (esHistorial) return c.json({ envios: await svc.historial(ctx, docId) });
    const b = await c.cuerpo();
    const res = await svc.enviar(ctx, { documentoId: docId, destinatario: typeof b.destinatario === "string" ? b.destinatario : undefined, clave: String(b.clave ?? ""),
      adjuntarXml: b.adjuntar_xml === true, reenvio: b.reenvio === true, confirmacion: typeof b.confirmacion === "string" ? b.confirmacion : undefined, origen: "manual" });
    return c.json(res, res.repetido ? 200 : 201);
  } catch (e) {
    if (e instanceof ErrorCorreo) return c.json({ codigo: e.codigo, mensaje: e.message }, e.status);
    throw e;
  }
}
