// La delegación a nexa-sys reutiliza SOLO lecturas de configuración (correo_contexto) unos segundos, con la clave atada al JWT; lo que decide una operación (consentimientos, reservas…) se pide siempre fresco; los errores no se guardan.
import { assert } from "jsr:@std/assert@1";
import { crearClienteDelegacion } from "../src/delegacion_cliente.ts";
Deno.test("delegación: caché corta solo de correo_contexto, por JWT, sin errores y sin lo que decide operaciones", async () => {
  let llamadas = 0, falla = false; const n = () => llamadas; const fetchFalso = (async (_u: unknown, init?: RequestInit) => { llamadas++; const { fn } = JSON.parse(String(init?.body)); return falla ? new Response(JSON.stringify({ mensaje: "x" }), { status: 500 }) : new Response(JSON.stringify({ resultado: { fn, n: llamadas } }), { status: 200 }); }) as typeof fetch;
  const d = crearClienteDelegacion({ url: "https://x.example/functions/v1/nexa-sys", fetch: fetchFalso, apikey: "pub" });
  const a = await d("correo_contexto", { p_empresa: "e1" }, "jwt-A"), b = await d("correo_contexto", { p_empresa: "e1" }, "jwt-A");
  assert(n() === 1 && JSON.stringify(a) === JSON.stringify(b), "la segunda lectura igual sale de la caché");
  await d("correo_contexto", { p_empresa: "e1" }, "jwt-B"); assert(n() === 2, "otra sesión (otro JWT) NO reutiliza la de otra persona");
  await d("correo_contexto", { p_empresa: "e2" }, "jwt-A"); assert(n() === 3, "otros argumentos (otra empresa) no se mezclan");
  await d("correo_test_estado", { p_empresa: "e1" }, "jwt-A"); await d("correo_test_estado", { p_empresa: "e1" }, "jwt-A"); assert(n() === 5, "lo que decide una operación (consentimiento) se pide SIEMPRE fresco");
  falla = true; let err = false; try { await d("correo_contexto", { p_empresa: "e3" }, "jwt-A"); } catch { err = true; } assert(err, "un error se propaga"); falla = false;
  await d("correo_contexto", { p_empresa: "e3" }, "jwt-A"); assert(n() === 7, "un error NO se guardó en la caché");
});
