// NEXA CORE · Edge Function «core-accesos»: accesos con USUARIO y CONTRASEÑA TEMPORAL (como NEXA Sistegua). Manejador PURO (sin red ni base de datos: se inyectan) para probarlo sin nada real.
// Seguridad: la autorización la decide PostgreSQL con la sesión de quien llama (api.pla_acceso_validar: plataforma maestro + aal2); las funciones internas vuelven a comprobar al actor.
// Nunca se crea un perfil de NEXA Sistegua (pa_profiles): las cuentas nuevas solo existen en CORE. La contraseña temporal se devuelve UNA vez al creador y nunca se guarda ni se registra.
export interface Rol { modulo: string; codigo: string }
export interface Cuenta { id: string; sistegua: boolean; plataforma: boolean }
export interface Deps {
  validar(jwt: string, empresa: string, roles: Rol[]): Promise<string>;          // devuelve el id del creador o lanza Error con el código CORE_*
  usuarioDe(jwt: string): Promise<{ id: string } | null>;
  buscar(correo: string): Promise<Cuenta | null>;
  crearCuenta(correo: string, clave: string, nombre: string): Promise<string>;
  borrarCuenta(id: string): Promise<void>;
  otorgar(actor: string, empresa: string, user: string, roles: Rol[], nueva: boolean): Promise<void>;
  restablecer(actor: string, empresa: string, user: string): Promise<void>;
  // C26 · gerente del restaurante (sus propios usuarios de operación)
  validarGerente(jwt: string, empresa: string, roles: Rol[] | null): Promise<string>;
  otorgarGerente(actor: string, empresa: string, user: string, roles: Rol[]): Promise<void>;
  restablecerGerente(actor: string, empresa: string, user: string): Promise<void>;
  // C29 · nombre corto único en todo Nexa: true si <prefijo><rol><n> ya lo usa OTRA empresa (core.prefijo_ocupado)
  prefijoOcupado(usuario: string, empresa: string): Promise<string | null>;
  ponerClave(id: string, clave: string): Promise<void>;
  claveCambiada(id: string): Promise<void>;
  azar(n: number): Uint32Array;
}
export interface Salida { status: number; json: Record<string, unknown> }
export const DOMINIO = "@planes.sistegua.com";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USUARIO = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const COD = /^[a-z][a-z0-9_]{1,29}$/;
// «Usuarios de inicio» (v631, decisión de Carlos 12-dic-2026): contraseña inicial fija y cambio OPCIONAL dentro de la app (no se obliga). Solo con nuevo = true o inicio = true.
// v632 (Carlos 12-dic: «déjalos aleatorios al crearlos y al restablecer»): usuarios de inicio y gerente usan los números del 1 al 6 en orden aleatorio (p. ej. 352614), sin cambio obligatorio. (Antes, v631, se creaban con una clave fija.)
// v700 (Carlos 21-dic: «de manera global pon para contraseñas temporales números de 4 a 6 dígitos»): TODA contraseña temporal de Nexa (usuarios de inicio, gerente,
// Dar acceso y restablecer desde Panel CORE) son 6 números al azar (0–9). Se usan 6 porque es el mínimo que acepta Supabase Auth. Sin números todos iguales ni seguidos (123456, 654321).
// Dar acceso y restablecer desde Panel CORE siguen pidiendo crear una contraseña propia al entrar; los usuarios de inicio la cambian si quieren (v631).
const SEGUIDOS = "01234567890 9876543210";
export const claveNumerica = (d: Deps): string => {
  for (let k = 0; k < 12; k++) { const c = Array.from(d.azar(6), (x) => String(x % 10)).join(""); if (!/^(\d)\1+$/.test(c) && !SEGUIDOS.includes(c)) return c; }
  return Array.from(d.azar(6), (x, i) => String((x + i * 3 + 1) % 10)).join("");
};
export const claveReinicio = (d: Deps) => claveNumerica(d);
export const generarClave = (d: Deps) => claveNumerica(d);
export function normalizarUsuario(u: unknown): { correo: string; usuario: string } | null {
  const s = String(u ?? "").trim().toLowerCase();
  if (s.includes("@")) return CORREO.test(s) && s.length <= 120 ? { correo: s, usuario: s.endsWith(DOMINIO) ? s.slice(0, -DOMINIO.length) : s } : null;
  const l = s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, ".");
  return USUARIO.test(l) ? { correo: l + DOMINIO, usuario: l } : null;
}
const mal = (status: number, error: string): Salida => ({ status, json: { ok: false, error } });
// C29 (Carlos 16-dic): el mensaje NO dice «ya existe» para que la hoja no salte al siguiente número: hay que elegir otro nombre corto.
const prefijoMal = (p: string) => mal(409, "El nombre corto «" + p + "» lo usa otra empresa en Nexa. Elige otro.");
const codigo = (e: unknown) => (String((e as Error)?.message ?? e).match(/CORE_[A-Z_]+/) || ["CORE_ERROR"])[0];
const rolesValidos = (r: unknown): Rol[] | null => Array.isArray(r) && r.length >= 1 && r.length <= 4 && r.every((x) => x && COD.test(String(x.modulo)) && COD.test(String(x.codigo)))
  ? r.map((x) => ({ modulo: String(x.modulo), codigo: String(x.codigo) })) : null;

export async function manejar(auth: string | null, cuerpo: string, d: Deps): Promise<Salida> {
  const jwt = (auth || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return mal(401, "Inicia sesión en NEXA.");
  if (cuerpo.length > 4096) return mal(413, "Petición demasiado grande.");
  let b: Record<string, unknown>;
  try { b = JSON.parse(cuerpo || "{}"); } catch { return mal(400, "Petición no válida."); }
  const accion = String(b.accion || "");
  if (accion === "clave") {
    const u = await d.usuarioDe(jwt); if (!u) return mal(401, "Tu sesión terminó. Vuelve a entrar.");
    const pw = String(b.clave ?? "");
    if (pw.length < 8 || pw.length > 72) return mal(400, "La contraseña debe tener al menos 8 caracteres.");
    if (/^(12345678|password|contrase|qwerty)/i.test(pw) || /^(.)\1+$/.test(pw)) return mal(400, "Elige una contraseña menos obvia.");
    await d.ponerClave(u.id, pw); await d.claveCambiada(u.id);
    return { status: 200, json: { ok: true } };
  }
  if (accion !== "crear" && accion !== "restablecer") return mal(400, "Acción no válida.");
  const empresa = String(b.empresa || ""); if (!UUID.test(empresa)) return mal(400, "Empresa no válida.");
  if (b.gerente === true) return gerente(accion, empresa, jwt, b, d);
  if (accion === "restablecer") {
    const user = String(b.user || ""); if (!UUID.test(user)) return mal(400, "Persona no válida.");
    let actor: string; try { actor = await d.validar(jwt, empresa, []); } catch (e) { return mal(403, codigo(e)); }
    try { await d.restablecer(actor, empresa, user); } catch (e) { return mal(400, codigo(e)); }
    const inicio = b.inicio === true, clave = inicio ? claveReinicio(d) : generarClave(d); await d.ponerClave(user, clave);
    if (inicio) await d.claveCambiada(user);   // sin cambio obligatorio
    return { status: 200, json: { ok: true, clave } };
  }
  const roles = rolesValidos(b.roles); if (!roles) return mal(400, "Elige un rol.");
  const n = normalizarUsuario(b.usuario); if (!n) return mal(400, "Escribe un usuario (3 a 40 letras, números, punto o guion) o un correo válido.");
  let actor: string; try { actor = await d.validar(jwt, empresa, roles); } catch (e) { return mal(403, codigo(e)); }
  const ex = await d.buscar(n.correo);
  // «Usuarios de inicio» (C23, 11-dic-2026): con nuevo = true solo se crean cuentas nuevas; si el usuario ya existe NO se le da acceso a esta empresa.
  if (b.nuevo === true) { const p = await d.prefijoOcupado(n.usuario, empresa); if (p) return prefijoMal(p); }
  if (ex && b.nuevo === true) return mal(409, "El usuario " + n.usuario + " ya existe en Nexa. Usa otro nombre corto.");
  if (ex) {
    try { await d.otorgar(actor, empresa, ex.id, roles, false); } catch (e) { return mal(400, codigo(e)); }
    return { status: 200, json: { ok: true, existente: true, usuario: n.usuario } };
  }
  const inicio = b.nuevo === true, clave = inicio ? claveReinicio(d) : generarClave(d); let id: string;
  try { id = await d.crearCuenta(n.correo, clave, String(b.nombre || n.usuario).slice(0, 80)); } catch (e) { return mal(400, /already|registered|exists/i.test(String((e as Error)?.message)) ? "Ese usuario ya está en uso." : "No se pudo crear la cuenta."); }
  try { await d.otorgar(actor, empresa, id, roles, true); } catch (e) { await d.borrarCuenta(id); return mal(400, codigo(e)); }
  if (inicio) await d.claveCambiada(id);   // usuarios de inicio: cambiar la contraseña es opcional
  return { status: 200, json: { ok: true, existente: false, usuario: n.usuario, clave } };
}

// C26 (12-dic-2026): el gerente o dueño de un restaurante crea usuarios NUEVOS de operación de su restaurante y les pone 123456.
// PostgreSQL decide (api.gerente_acceso_validar con la sesión de quien llama; core.gerente_* vuelven a comprobar). Nunca da acceso a una cuenta existente.
async function gerente(accion: string, empresa: string, jwt: string, b: Record<string, unknown>, d: Deps): Promise<Salida> {
  if (accion === "restablecer") {
    const user = String(b.user || ""); if (!UUID.test(user)) return mal(400, "Persona no válida.");
    let actor: string; try { actor = await d.validarGerente(jwt, empresa, null); } catch (e) { return mal(403, mensaje(e)); }
    try { await d.restablecerGerente(actor, empresa, user); } catch (e) { return mal(403, mensaje(e)); }
    const clave = claveReinicio(d); await d.ponerClave(user, clave); await d.claveCambiada(user);
    return { status: 200, json: { ok: true, clave } };
  }
  const roles = rolesValidos(b.roles); if (!roles) return mal(400, "Elige un rol.");
  const n = normalizarUsuario(b.usuario); if (!n || String(b.usuario).includes("@")) return mal(400, "Escribe un usuario (3 a 40 letras o números).");
  let actor: string; try { actor = await d.validarGerente(jwt, empresa, roles); } catch (e) { return mal(403, mensaje(e)); }
  { const p = await d.prefijoOcupado(n.usuario, empresa); if (p) return prefijoMal(p); }
  if (await d.buscar(n.correo)) return mal(409, "El usuario " + n.usuario + " ya existe en Nexa. Usa otro nombre corto.");
  let id: string;
  const clave = claveReinicio(d);
  try { id = await d.crearCuenta(n.correo, clave, String(b.nombre || n.usuario).slice(0, 80)); } catch (e) { return mal(/already|registered|exists/i.test(String((e as Error)?.message)) ? 409 : 400, /already|registered|exists/i.test(String((e as Error)?.message)) ? "El usuario " + n.usuario + " ya existe en Nexa. Usa otro nombre corto." : "No se pudo crear la cuenta."); }
  try { await d.otorgarGerente(actor, empresa, id, roles); } catch (e) { await d.borrarCuenta(id); return mal(403, mensaje(e)); }
  await d.claveCambiada(id);
  return { status: 200, json: { ok: true, existente: false, usuario: n.usuario, clave } };
}
const mensaje = (e: unknown) => { const m = String((e as Error)?.message ?? e); const t = m.match(/CORE_[A-Z_]+:\s*(.+)$/); return t ? t[1] : codigo(e); };
