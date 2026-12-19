// NEXA Hotel · v663 · factura programada (H26). La llama SOLO la función hotel-fel-programada, que despierta la tarea pg_cron cuando hay algo listo (hot.fel_programadas_listas).
// Toma hasta 10 por vuelta (no satura Digifact), certifica cada una con el MISMO camino que la pantalla («emitir» del handler: motor de FEL, un solo envío, resultado incierto ⇒ revisar,
// nunca reenviar) y, si corresponde, la manda por WhatsApp. Reintentos: 5, 15 y 60 min; después queda «revisar» con el motivo.
import { CONFIRMACION_TEST } from "./_fel/felgt_servicio.ts";
import { manejar, type CtxHotel, type Deps } from "./handler.ts";

export const LOTE = 10;
export const ESPERAS_MIN = [5, 15, 60];
interface Fila { id: string; reserva_id: string; intentos: number }
interface Contexto { ctx: CtxHotel; receptor: unknown; correo: string | null; whatsapp: string | null }
export interface ResultadoVuelta { tomadas: number; certificadas: number; reintentos: number; revisar: number; ya_facturadas: number }

const corto = (m: unknown) => String(m ?? "").replace(/^.*?HOTEL_\w+:\s*/, "").slice(0, 280) || "No se pudo certificar.";

export async function correrProgramadas(d: Deps): Promise<ResultadoVuelta> {
  const r: ResultadoVuelta = { tomadas: 0, certificadas: 0, reintentos: 0, revisar: 0, ya_facturadas: 0 };
  // trabadas en «certificando» (la función se cortó): NO se reintenta (podría estar certificada); queda para revisar en la estadía
  await d.filas("update hot.fel_programadas set estado = 'revisar', error = 'No se confirmó la certificación: abre la factura de la estadía para verla.' where estado = 'certificando' and actualizado_en < now() - interval '15 minutes'");
  const filas = await d.filas<Fila>(`with c as (select p.id from hot.fel_programadas p where p.id in (select hot.fel_programadas_listas()) and p.estado = 'programada' order by p.cuando limit ${LOTE} for update of p skip locked)
    update hot.fel_programadas p set estado = 'certificando', intentos = p.intentos + 1 from c where p.id = c.id returning p.id::text, p.reserva_id::text, p.intentos`);
  r.tomadas = filas.length;
  for (const f of filas) {
    const fin = async (estado: string, error: string | null, resultado: unknown, reintento = false) => {
      const espera = ESPERAS_MIN[Math.min(f.intentos, ESPERAS_MIN.length) - 1] ?? 60;
      await d.filas(`update hot.fel_programadas set estado = $2::text, error = $3::text, resultado = $4::text::jsonb, proximo_intento = case when $5::boolean then now() + ($6::int * interval '1 minute') else null end where id = $1::bigint`,
        [f.id, estado, error, resultado == null ? null : JSON.stringify(resultado), reintento, espera]);
    };
    try {
      let c: Contexto | undefined;
      // sin quién pueda cobrar o sin la reserva: no se arregla solo ⇒ revisar
      try { c = (await d.filas<{ c: Contexto }>("select hot.fel_programada_contexto($1::bigint) as c", [f.id]))[0]?.c; }
      catch (e) { if (/HOTEL_FEL/.test(String((e as Error)?.message))) { await fin("revisar", corto((e as Error).message), null); r.revisar++; continue; } throw e; }
      if (!c) { await fin("revisar", "No se encontró la reserva.", null); r.revisar++; continue; }
      const cuerpo = JSON.stringify({ accion: "emitir", reserva: Number(f.reserva_id), receptor: c.receptor, correo: c.correo || undefined, ...(c.whatsapp ? { whatsapp: c.whatsapp } : {}), confirmacion: CONFIRMACION_TEST, todoPagado: true, concepto: undefined });
      const s = await manejar(null, cuerpo, d, { contexto: async () => c.ctx });
      const j = s.json as Record<string, unknown> & { documento?: { estadoFiscal?: string; serie?: string; numero?: string; total?: string }; whatsapp?: Record<string, unknown>; codigo?: string; error?: string };
      if (s.status === 200 && j.documento?.estadoFiscal === "certificado") {
        await fin("certificada", null, { serie: j.documento.serie ?? null, numero: j.documento.numero ?? null, total: j.documento.total ?? null, whatsapp: c.whatsapp ? (j.whatsapp?.error ? { error: j.whatsapp.error } : { telefono: j.whatsapp?.telefono ?? null }) : null });
        r.certificadas++;
      } else if (s.status === 200) { await fin("revisar", "Digifact no confirmó la certificación: abre la factura de la estadía para confirmarla.", null); r.revisar++; }
      else if (/No hay pagos sin factura|ya está facturada/i.test(String(j.error))) { await fin("ya_facturada", null, null); r.ya_facturadas++; }
      else if (s.status >= 500 || s.status === 429 || s.status === 502) {
        if (f.intentos < ESPERAS_MIN.length + 1) { await fin("programada", corto(j.error), null, true); r.reintentos++; } else { await fin("revisar", corto(j.error), null); r.revisar++; }
      } else { await fin("revisar", corto(j.error), null); r.revisar++; }   // datos (NIT, permisos, sin cargos): no se arregla solo
    } catch (e) {
      // error inesperado antes de saber si salió hacia Digifact: el motor de FEL lo deja «desconocida» y no se reenvía; se reintenta (el motor concilia, nunca duplica)
      try { if (f.intentos < ESPERAS_MIN.length + 1) { await fin("programada", corto((e as Error)?.message), null, true); r.reintentos++; } else { await fin("revisar", corto((e as Error)?.message), null); r.revisar++; } } catch { /* queda «certificando» y se marca revisar en 15 min */ }
    }
  }
  return r;
}
