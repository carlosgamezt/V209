// Pruebas de la función hotel-demo (lógica pura, sin red). Uso: deno test pruebas/hotel/hotel_demo_test.ts
import { manejar, origenPermitido, type Deps } from "../../supabase/functions/hotel-demo/handler.ts";
const eq = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m + ": " + JSON.stringify(a) + " ≠ " + JSON.stringify(b)); };
const O = "https://hotel-vista-previa.nexa-hotel.pages.dev", V = "3b1f6a0e-2c4d-4e8f-9a1b-0c2d3e4f5a6b";
const llamadas: unknown[][] = [];
const deps = (x: Partial<Deps> = {}): Deps => ({ apagado: () => false, registrar: async (...a) => { llamadas.push(a); return { ok: true, eventos: 1 }; }, ...x });
const cuerpo = (o: Record<string, unknown> = {}) => JSON.stringify({ visita: V, enlace: "delrio", dispositivo: "celular", segundos: 40, eventos: [{ t: "v", n: "inicio", m: 0 }], ...o });
Deno.test("solo la vista previa nexa-hotel y el banco local", () => {
  eq([O, "https://nexa-hotel.pages.dev", "http://127.0.0.1:5173", "http://localhost"].map(origenPermitido), [true, true, true, true], "permitidos");
  eq(["https://nexacorp.pages.dev", "https://x.nexa-hotel.pages.dev.evil.com", "http://nexa-hotel.pages.dev", null, "https://evil.com"].map(origenPermitido), [false, false, false, false, false], "rechazados");
});
Deno.test("registra un lote válido", async () => {
  const s = await manejar(O, cuerpo(), deps()); eq(s, { status: 200, json: { ok: true } }, "ok"); eq(llamadas.at(-1)?.slice(0, 4), [V, "delrio", "celular", 40], "argumentos");
});
Deno.test("rechaza origen ajeno, datos malos y lotes grandes", async () => {
  eq((await manejar("https://evil.com", cuerpo(), deps())).status, 403, "origen");
  eq((await manejar(O, "{x", deps())).status, 400, "json");
  eq((await manejar(O, cuerpo({ visita: "1" }), deps())).status, 400, "uuid");
  eq((await manejar(O, cuerpo({ enlace: "Del Río" }), deps())).status, 400, "enlace");
  eq((await manejar(O, cuerpo({ segundos: -1 }), deps())).status, 400, "segundos");
  eq((await manejar(O, cuerpo({ eventos: Array(61).fill({ t: "v", n: "a" }) }), deps())).status, 400, "61 eventos");
  eq((await manejar(O, "x".repeat(16001), deps())).status, 413, "grande");
});
Deno.test("interruptor de apagado y H22 ausente: responde apagado sin error", async () => {
  eq((await manejar(O, cuerpo(), deps({ apagado: () => true }))).json, { ok: false, apagado: true }, "secreto off");
  eq((await manejar(O, cuerpo(), deps({ registrar: async () => { throw new Error('function hot.demo_registrar(uuid) does not exist'); } }))).json, { ok: false, apagado: true }, "sin H22");
  eq((await manejar(O, cuerpo(), deps({ registrar: async () => { throw new Error("conexión"); } }))).status, 500, "otro error");
  eq((await manejar(O, cuerpo(), deps({ registrar: async () => ({ ok: false, error: "limite" }) }))).json, { ok: false, error: "limite" }, "tope");
});
