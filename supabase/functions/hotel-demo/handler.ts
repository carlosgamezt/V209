// NEXA Hotel · «hotel-demo»: recibe el uso del ENLACE DE DEMOSTRACIÓN (pantallas vistas, acciones usadas, segundos activos) y lo guarda con hot.demo_registrar (H22).
// No recibe ni guarda datos personales, IP ni datos de hoteles reales. Lógica pura para probarla sin red (pruebas/hotel/hotel_demo_test.ts).
export type Registrar = (id: string, enlace: string, dispositivo: string, segundos: number, eventos: unknown[]) => Promise<{ ok: boolean; error?: string; eventos?: number }>;
export type Deps = { registrar: Registrar; apagado: () => boolean };
export type Salida = { status: number; json: Record<string, unknown> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ENLACE = /^[a-z0-9-]{1,40}$/;
// Solo la vista previa de Hotel (proyecto de Pages «nexa-hotel») y el banco local pueden enviar.
export const origenPermitido = (o: string | null) => !!o && (/^https:\/\/([a-z0-9-]+\.)?nexa-hotel\.pages\.dev$/.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(o));
export async function manejar(origen: string | null, texto: string, deps: Deps): Promise<Salida> {
  if (!origenPermitido(origen)) return { status: 403, json: { ok: false, error: "origen" } };
  if (deps.apagado()) return { status: 200, json: { ok: false, apagado: true } };
  if (texto.length > 16000) return { status: 413, json: { ok: false, error: "grande" } };
  let b: Record<string, unknown>;
  try { b = JSON.parse(texto); } catch (_) { return { status: 400, json: { ok: false, error: "json" } }; }
  if (!b || typeof b !== "object" || Array.isArray(b)) return { status: 400, json: { ok: false, error: "json" } };
  const id = String(b.visita ?? ""), enlace = String(b.enlace ?? ""), disp = String(b.dispositivo ?? ""), seg = Number(b.segundos ?? 0), ev = b.eventos;
  if (!UUID.test(id) || !ENLACE.test(enlace) || !["celular", "tableta", "pc"].includes(disp) || !Number.isInteger(seg) || seg < 0 || seg > 86400 || !Array.isArray(ev) || ev.length > 60)
    return { status: 400, json: { ok: false, error: "datos" } };
  try {
    const r = await deps.registrar(id, enlace, disp, seg, ev);
    return { status: 200, json: r.ok ? { ok: true } : { ok: false, error: r.error ?? "datos" } };
  } catch (e) {
    // Sin H22 (o revertida) el registro queda apagado; la demostración sigue igual.
    if (/demo_registrar|does not exist/i.test(String((e as Error)?.message ?? e))) return { status: 200, json: { ok: false, apagado: true } };
    return { status: 500, json: { ok: false, error: "servidor" } };
  }
}
