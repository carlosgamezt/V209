// Correo de la factura enviado por DIGIFACT al certificar (nodo Buyer.Contact.EmailList del NUC): habilitación INDEPENDIENTE de la certificación, de la consulta de NIT y de la de CUI.
// NEXA solo indica el destinatario; Digifact envía el correo con su plantilla (configurada en su portal). El módulo de correo propio (Resend) es otra cosa y sigue apagado.
// Variables del SERVIDOR (nunca del navegador):
//   FEL_DIGIFACT_CORREO=habilitado             interruptor propio. NO depende de FEL_DIGIFACT_TEST/NIT/CUI y NO los habilita (si la certificación está apagada, no hay nada que enviar).
//   FEL_DIGIFACT_CORREO_EMPRESA=<uuid>         la ÚNICA empresa que puede pedirlo en esta etapa de pruebas.
//   FEL_DIGIFACT_CORREO_DESTINATARIOS=a@x.com, @dominio.com   lista CERRADA de destinatarios de prueba: no sabemos si los certificados de TEST salen a la dirección real, así que solo se permiten buzones propios.
// Falla cerrado: cualquier variable ausente o incoherente lo deja deshabilitado y lo explica SIN mostrar valores. Apagado por defecto.
import { listaDestinatarios } from "./correo/entorno.ts";
import { correoConFormatoNuc as _formato, type ReglaDestinatarios, type CtxDestinatario, type DatosConsentimiento, type ResultadoReserva, type EstadoDestinatario } from "./correo/destinatarios.ts";

export type Entorno = (k: string) => string | undefined;
export type VeredictoCorreo = { ok: true } | { ok: false; codigo: "CORREO_INVALIDO" | "DESTINATARIO_NO_AUTORIZADO" | "CONSENTIMIENTO_REQUERIDO"; mensaje: string; consentimiento?: DatosConsentimiento };
/** Lo ÚNICO que el resto del sistema ve: para qué empresa rige y si un destinatario se puede usar. */
export interface PoliticaCorreoDigifact {
  /** Empresa de la configuración ANTIGUA por entorno (vacía si no hay): compatibilidad. */
  readonly empresaId: string;
  /** Solo formato + lista base del entorno (compatibilidad). La API usa `autorizar`. */
  evaluar(correo: string): VeredictoCorreo;
  /** ¿Puede esta empresa pedir a Digifact el correo? Con configuración guardada manda el interruptor por empresa (digifact/ambos); sin ella, la empresa del entorno antiguo. */
  habilitadaPara(empresa: string, memo?: object): Promise<boolean>;   // `memo`: el ctx de la petición (el contexto de la empresa se lee una sola vez por petición)
  /** Regla ÚNICA de destinatarios (TEST: lista de pruebas de la empresa; PRODUCCION: cualquier formato válido). */
  autorizar(ctx: CtxDestinatario, correo: string): Promise<VeredictoCorreo & { ambiente?: string; status?: number }>;
  /** Estado del destinatario para la pantalla (solo lectura): permitido / no aplica (producción) / requiere confirmación. Sin regla (modo antiguo) se evalúa con la lista del entorno. */
  estado(ctx: CtxDestinatario, correo: string): Promise<EstadoDestinatario>;
  /** TEST: reserva atómica de la solicitud (3/día por destinatario, 20/día por empresa); PRODUCCION: no consulta nada. */
  reservar(ctx: CtxDestinatario, correo: string): Promise<ResultadoReserva>;
  cerrar(ctx: CtxDestinatario, id: string | null, aceptado: boolean): Promise<void>;
  /** Ambiente de la empresa (TEST si no se sabe). */
  ambiente(empresa: string): Promise<string>;
  /** Mensaje cuando la empresa tiene elegido otro proveedor (o ninguno). */
  motivoNoHabilitada(empresa: string, memo?: object): Promise<string>;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** ¿Tiene el formato que acepta el NUC (una sola dirección, hasta 50 caracteres)? Lo usa también la API para no ofrecer como destinatario un correo registrado que Digifact no aceptaría. */
export const correoConFormatoNuc = (c: string): boolean => _formato(c);

export function crearPoliticaCorreoDigifactDesdeEntorno(env: Entorno, regla?: ReglaDestinatarios): { politica?: PoliticaCorreoDigifact; motivo: string } {
  if (env("FEL_DIGIFACT_CORREO") !== "habilitado") return { motivo: "El correo de la factura por Digifact no está habilitado (FEL_DIGIFACT_CORREO)." };
  // Con la regla única (modo nuevo) la empresa y la lista del entorno son OPCIONALES (semilla/compatibilidad): la empresa elige su proveedor y administra sus destinatarios de prueba. Sin regla (modo antiguo) siguen siendo obligatorias.
  const empresaTxt = (env("FEL_DIGIFACT_CORREO_EMPRESA") ?? "").toLowerCase(), empresa = UUID.test(empresaTxt) ? empresaTxt : "";
  if (!empresa && (!regla || empresaTxt)) return { motivo: "Falta FEL_DIGIFACT_CORREO_EMPRESA (UUID de la única empresa que puede pedirlo)." };
  const txtLista = env("FEL_DIGIFACT_CORREO_DESTINATARIOS"), permitido = listaDestinatarios(txtLista) ?? (regla && !txtLista ? () => false : null); if (!permitido) return { motivo: "Falta FEL_DIGIFACT_CORREO_DESTINATARIOS (o tiene un elemento no válido): sin lista de destinatarios de prueba no se envía nada." };
  const politica: PoliticaCorreoDigifact = Object.freeze({
    empresaId: empresa,
    evaluar(correo: string): VeredictoCorreo {
      const c = String(correo ?? "").trim();
      if (!correoConFormatoNuc(c)) return { ok: false, codigo: "CORREO_INVALIDO", mensaje: "El correo electrónico no es válido (hasta 50 caracteres)." };
      if (!permitido(c.toLowerCase())) return { ok: false, codigo: "DESTINATARIO_NO_AUTORIZADO", mensaje: "En el ambiente de pruebas solo se puede enviar a los correos autorizados." };
      return { ok: true };
    },
    async habilitadaPara(e: string, memo?: object): Promise<boolean> {
      const cx = regla ? await regla.contexto(e, memo) : null;
      if (cx?.fijado) return cx.proveedor === "digifact" || cx.proveedor === "ambos";
      return !!empresa && e.toLowerCase() === empresa;
    },
    async autorizar(ctx: CtxDestinatario, correo: string) {
      if (regla) return await regla.evaluar(ctx, correo, "digifact");
      const v = this.evaluar(correo); return v.ok ? { ...v, ambiente: "TEST" } : { ...v, ambiente: "TEST", status: v.codigo === "CORREO_INVALIDO" ? 400 : 403 };
    },
    async estado(ctx: CtxDestinatario, correo: string): Promise<EstadoDestinatario> {
      if (regla) return await regla.estado(ctx, correo, "digifact");
      const v = this.evaluar(correo); return v.ok ? { ok: true, ambiente: "TEST", estado: "permitido" } : { ok: false, ambiente: "TEST", codigo: v.codigo as "CORREO_INVALIDO", mensaje: v.mensaje, status: v.codigo === "CORREO_INVALIDO" ? 400 : 403 } as EstadoDestinatario;
    },
    async reservar(ctx: CtxDestinatario, correo: string): Promise<ResultadoReserva> { return regla ? await regla.reservar(ctx, correo) : { ok: true, id: null }; },
    async cerrar(ctx: CtxDestinatario, id: string | null, aceptado: boolean) { if (regla) await regla.cerrar(ctx, id, aceptado); },
    async ambiente(e: string) { return regla ? await regla.ambiente(e) : "TEST"; },
    async motivoNoHabilitada(e: string, memo?: object) {
      const cx = regla ? await regla.contexto(e, memo) : null;
      return cx?.fijado && cx.proveedor === "resend" ? "Esta empresa envía el correo de la factura desde NEXA, no con Digifact." : "El envío de la factura por correo de Digifact no está habilitado para esta empresa.";
    },
  });
  return { politica, motivo: "Correo por Digifact habilitado para una empresa y destinatarios de prueba autorizados (la certificación no se habilita)." };
}
