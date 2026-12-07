// Rutas de la API para enviar facturas por WhatsApp. Todo ocurre en el servidor: el navegador solo manda la intención (teléfono, clave, reenvío) y recibe el resultado.
// La empresa, la persona y los permisos salen de la SESIÓN. El token de Meta y el PDF no viajan por aquí.
import type { CtxDigifact } from "./api_digifact.ts";
import { ErrorWhatsApp, type ServicioWhatsApp } from "./whatsapp/servicio.ts";

/** `pdfNexa`: arma en el servidor el PDF con formato de NEXA (carta) de un documento de la empresa de la sesión. */
export async function rutasWhatsApp(c: CtxDigifact, svc: ServicioWhatsApp | undefined, pdfNexa?: (documentoId: string) => Promise<Uint8Array>): Promise<Response | null> {
  const { m, ruta } = c; let r: RegExpExecArray | null = null;
  const esEstado = m === "GET" && ruta === "/api/whatsapp/estado";
  const esHistorial = m === "GET" && !!(r = /^\/api\/documentos\/([^/]+)\/whatsapp$/.exec(ruta));
  const esEnvio = m === "POST" && !!(r = /^\/api\/documentos\/([^/]+)\/whatsapp$/.exec(ruta));
  if (!esEstado && !esHistorial && !esEnvio) return null;
  try {
    const permisos = await c.permisos();
    if (esEstado) {
      const disponible = !!svc && await svc.disponible();
      return c.json({ habilitado: disponible, proveedor: svc?.proveedorNombre ?? null, ambiente: svc?.ambiente ?? null, automatico: disponible && !!svc?.automatico,
        puedeVer: permisos.includes("whatsapp.ver"), puedeEnviar: permisos.includes("whatsapp.enviar"), puedeReenviar: permisos.includes("whatsapp.reenviar") });
    }
    if (!svc || !(await svc.disponible())) return c.json({ codigo: "whatsapp_no_habilitado", mensaje: "El envío por WhatsApp no está habilitado en este servidor." }, 503);
    const ctx = { empresaId: c.empresa, actorId: c.a.id, permisos }, docId = c.id(r![1]);
    if (esHistorial) return c.json({ envios: await svc.historial(ctx, docId) });
    const b = await c.cuerpo();
    const res = await svc.enviar(ctx, { documentoId: docId, telefono: typeof b.telefono === "string" ? b.telefono : undefined, clave: String(b.clave ?? ""), reenvio: b.reenvio === true, origen: "manual", pdfNexa: pdfNexa ? () => pdfNexa(docId) : undefined });
    return c.json(res, res.repetido ? 200 : 201);
  } catch (e) {
    if (e instanceof ErrorWhatsApp) return c.json({ codigo: e.codigo, mensaje: e.message }, e.status);
    throw e;
  }
}
