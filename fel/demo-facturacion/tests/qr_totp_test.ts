// CONTRATO REAL de Supabase Auth: totp.qr_code es el SVG en crudo (~360 KB), no un data:. El servidor lo entrega como data:image/svg+xml;base64 y descarta lo activo.
import { assert } from "jsr:@std/assert@1";
import { normalizarQr } from "../src/auth_supabase.ts";
Deno.test("QR TOTP: el SVG crudo de Supabase (~360 KB) llega como data:image/svg+xml;base64", () => {
  const celdas = Array.from({ length: 9000 }, (_, i) => `<path d="M${i % 90} ${Math.floor(i / 90)}h1v1h-1z" fill="#000000"/>`).join("");
  const svg = `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 90 90">${celdas}</svg>`; assert(svg.length > 250_000);
  const q = normalizarQr(svg); assert(q.startsWith("data:image/svg+xml;base64,"), "se entrega como base64");
  assert(atob(q.split(",")[1]) === svg, "el contenido se conserva EXACTO (con sus «#» y «<»)");
});
Deno.test("QR TOTP: un data: ya armado (simulador) pasa; lo activo o lo ajeno se descarta", () => {
  assert(normalizarQr("data:image/svg+xml;utf-8,<svg xmlns='http://www.w3.org/2000/svg'/>").startsWith("data:image/svg+xml"));
  for (const malo of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '<svg onload="x()"/>', '<svg><foreignObject/></svg>', "<html></html>", "", null, undefined, 42, "x".repeat(800_000)]) assert(normalizarQr(malo) === "", `descartado: ${String(malo).slice(0, 30)}`);
});
