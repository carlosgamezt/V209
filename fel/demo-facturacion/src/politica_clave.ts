// Política de contraseñas del BFF de Supabase Auth (W6). Se aplica ANTES de llamar a GoTrue (cambio, restablecimiento e invitación) para no gastar enlaces de un solo uso con una contraseña que luego se rechaza.
// Criterio NIST SP 800-63B: LONGITUD (12 a 72 caracteres; bcrypt solo usa 72 bytes), sin reglas de composición arbitrarias, y rechazo de lo obvio: contraseñas comunes, secuencias, un solo carácter repetido,
// el propio correo o nombre y la contraseña actual. Los mensajes dicen qué corregir sin revelar la lista.
export const CLAVE_MIN = 12, CLAVE_MAX = 72;
const COMUNES = new Set(["password1234", "password12345", "contrasena1234", "contrasena12345", "123456789012", "1234567890123", "qwertyuiop12", "qwertyuiop123", "qwerty123456", "abcdefghijkl", "abc123456789", "iloveyou1234",
  "administrador", "administrador1", "administrador123", "bienvenido123", "bienvenida123", "guatemala123", "guatemala1234", "nexafel12345", "nexa1234567", "nexafel123456", "facturacion123", "facturacion1234", "letmein123456", "welcome12345", "welcome123456",
  "changeme1234", "cambiame1234", "123456789abc", "asdfghjkl123", "zxcvbnm12345", "monkey123456", "dragon123456", "football1234", "superman1234", "passw0rd1234", "p4ssw0rd1234", "demo12345678", "demo1234demo"]);
const RAICES = ["password", "contrasena", "qwerty", "123456", "abcdef", "admin", "nexa", "bienvenid", "guatemala", "facturacion", "letmein", "welcome", "iloveyou"];
const plano = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const secuencia = (p: string) => { if (p.length < 8) return false; let asc = 0, desc = 0; for (let i = 1; i < p.length; i++) { const d = p.charCodeAt(i) - p.charCodeAt(i - 1); if (d === 1) asc++; if (d === -1) desc++; } return asc >= p.length - 2 || desc >= p.length - 2; };

export type ErrorClave = { codigo: "clave_corta" | "clave_larga" | "clave_debil" | "clave_igual"; mensaje: string };
/** Devuelve el motivo por el que la contraseña no sirve, o null si cumple. `correo`/`nombre`/`actual` son opcionales (no siempre se conocen). */
export function validarClave(clave: unknown, o: { correo?: string; nombre?: string; actual?: string } = {}): ErrorClave | null {
  if (typeof clave !== "string") return { codigo: "clave_corta", mensaje: `La contraseña debe tener al menos ${CLAVE_MIN} caracteres.` };
  if (clave.length < CLAVE_MIN) return { codigo: "clave_corta", mensaje: `La contraseña debe tener al menos ${CLAVE_MIN} caracteres.` };
  if (clave.length > CLAVE_MAX || new TextEncoder().encode(clave).length > CLAVE_MAX) return { codigo: "clave_larga", mensaje: `La contraseña no puede pasar de ${CLAVE_MAX} caracteres.` };
  if (o.actual !== undefined && clave === o.actual) return { codigo: "clave_igual", mensaje: "La contraseña nueva debe ser distinta de la actual." };
  const p = plano(clave);
  if (/^(.)\1+$/.test(p) || new Set(p).size <= 3 || secuencia(p) || COMUNES.has(p) || RAICES.some((r) => p.startsWith(r) && p.length - r.length <= 4)) return { codigo: "clave_debil", mensaje: "Esa contraseña es muy fácil de adivinar. Usa una frase larga o varias palabras sin relación." };
  const local = plano((o.correo ?? "").split("@")[0] ?? ""); if (local.length >= 4 && p.includes(local)) return { codigo: "clave_debil", mensaje: "La contraseña no debe contener tu correo." };
  const nombre = plano(o.nombre ?? ""); if (nombre.length >= 5 && p.includes(nombre)) return { codigo: "clave_debil", mensaje: "La contraseña no debe contener tu nombre." };
  return null;
}
