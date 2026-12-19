// Firma de Meta (X-Hub-Signature-256) y token de verificación del webhook propio, DERIVADO de la clave de la app (nadie lo copia a mano).
const enc = new TextEncoder();
async function hmacHex(secreto: string, texto: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(texto)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function igualesConstante(a: string, b: string): boolean { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
export const claveAppValida = (s: string | undefined): s is string => typeof s === "string" && s.length >= 16 && s.length <= 200;
export async function tokenVerificacion(secretoApp: string | undefined): Promise<string | null> {
  return claveAppValida(secretoApp) ? "nexa-wam-" + (await hmacHex(secretoApp, "nexa-wa-monitor-verificacion")).slice(0, 40) : null;
}
export async function firmaMeta(secreto: string, cuerpo: string): Promise<string> { return "sha256=" + await hmacHex(secreto, cuerpo); }
export async function verificarFirma(secreto: string, firma: string | null, cuerpo: string): Promise<boolean> {
  try { if (!firma || !/^sha256=[0-9a-f]{64}$/.test(firma)) return false; return igualesConstante(await firmaMeta(secreto, cuerpo), firma); } catch { return false; }
}
export { igualesConstante };
