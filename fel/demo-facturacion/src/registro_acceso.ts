// W6 (cuentas) · REGISTRO DE ACCESOS de FEL con Supabase Auth (reemplaza `fel_aud_acceso`, que M-W retira). Recibe los eventos del BFF (src/auth_supabase.ts):
//   · con JWT (la persona ya existe: inicio correcto, MFA, cierre, cambio de contraseña, inscripción de factor, invitación aceptada): `api.registrar_acceso` por la Data API; lo firma la identidad del token.
//   · sin identidad (contraseña mala, límite, recuperación, enlace inválido): `fel_acc_anonimo` por la conexión de la aplicación; sin actor ni empresa, solo huellas.
// La base filtra `datos` por una lista de campos permitidos y descarta valores con «@»: ni un secreto ni un correo completo puede entrar al registro (M-Y).
import type { Rpc } from "../../proveedores/src/rpc.ts";
import type { EventoAcceso } from "./auth_cuentas.ts";

export function crearRegistroAcceso(o: { dataApi: (jwt: string) => Rpc; bd: { rpc: Rpc } }): (e: EventoAcceso) => Promise<void> {
  return async (e) => {
    const datos = e.datos ?? {};
    if (e.jwt) { await o.dataApi(e.jwt)("registrar_acceso", { p_evento: e.evento, p_datos: datos }); return; }
    await o.bd.rpc("fel_acc_anonimo", { p_evento: e.evento, p_datos: JSON.stringify(datos) });
  };
}
