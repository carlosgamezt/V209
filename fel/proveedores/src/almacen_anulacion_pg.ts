// Almacén PERSISTENTE (PostgreSQL) de las ANULACIONES de Digifact TEST: implementa AlmacenAnulacionGt sobre la tabla propuesta public.digifact_anulaciones (docs/migracion-32, NO aplicada todavía).
// La escritura previa, el compare-and-set y el efecto sobre el documento (anulado / vuelve a certificado) ocurren DENTRO de la base, en una sola función cada uno: dos procesos no pueden anular el mismo documento.
import type { AlmacenAnulacionGt, AnulacionGt, EstadoAnulGt } from "./felgt_servicio.ts";
import { acotarFilas, TABLAS_SERVICIO } from "./acceso_directo.ts";
import type { Filas } from "./almacen_gt_pg.ts";

const COLS = "id, empresa_id, documento_id, operacion_cert_id, autorizacion, nit_receptor, fecha_emision, motivo, estado, creada_ms, actualizada_ms, actor_id, intentos_conciliacion, resultado";
// deno-lint-ignore no-explicit-any
const aAn = (r: any): AnulacionGt => ({ id: r.id, empresaId: r.empresa_id, documentoId: r.documento_id, operacionCertId: r.operacion_cert_id, autorizacion: r.autorizacion, nitReceptor: r.nit_receptor, fechaEmision: r.fecha_emision, motivo: r.motivo,
  estado: r.estado, creada: Number(r.creada_ms), actualizada: Number(r.actualizada_ms), actorId: r.actor_id, intentosConciliacion: Number(r.intentos_conciliacion), ...(r.resultado ? { resultado: typeof r.resultado === "string" ? JSON.parse(r.resultado) : r.resultado } : {}) });

export class AlmacenAnulacionPg implements AlmacenAnulacionGt {
  readonly persistente = true;
  private readonly filas: Filas;
  constructor(filas: Filas) { this.filas = acotarFilas(filas as never, TABLAS_SERVICIO, "almacén de anulaciones de Digifact") as unknown as Filas; }
  async iniciar(a: AnulacionGt) {
    const r = await this.filas<{ r: { creada: boolean; id: string } | string }>("select public.fel_sys_digifact_anulacion_iniciar($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::text,$9::uuid,$10::bigint) as r",
      [a.empresaId, a.id, a.documentoId, a.operacionCertId, a.autorizacion, a.nitReceptor, a.fechaEmision, a.motivo, a.actorId, a.creada]);
    const x = typeof r[0].r === "string" ? JSON.parse(r[0].r) as { creada: boolean; id: string } : r[0].r;
    const fila = await this.obtener(a.empresaId, x.id); if (!fila) throw new Error("No se pudo leer la anulación recién creada");
    return { anulacion: fila, creada: x.creada };
  }
  async obtener(empresaId: string, id: string) { const r = await this.filas(`select ${COLS} from public.digifact_anulaciones where empresa_id = $1 and id = $2`, [empresaId, id]); return r[0] ? aAn(r[0]) : null; }
  async deDocumento(empresaId: string, documentoId: string) { return (await this.filas(`select ${COLS} from public.digifact_anulaciones where empresa_id = $1 and documento_id = $2 order by creada_ms, id`, [empresaId, documentoId])).map(aAn); }
  async transicion(empresaId: string, id: string, desde: EstadoAnulGt[], cambios: Partial<AnulacionGt>) {
    const actual = await this.obtener(empresaId, id); if (!actual) return null;
    const estado = cambios.estado ?? actual.estado, resultado = cambios.resultado === undefined ? null : JSON.stringify(cambios.resultado);
    const r = await this.filas<{ r: boolean }>("select public.fel_sys_digifact_anulacion_cerrar($1::uuid,$2::uuid,$3::text[],$4::text,$5::text::jsonb,$6::bigint,$7::integer) as r",
      [empresaId, id, desde, estado, resultado, cambios.actualizada ?? actual.actualizada, cambios.intentosConciliacion ?? null]);
    return r[0]?.r === true ? await this.obtener(empresaId, id) : null;
  }
}
