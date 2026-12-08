// Base de datos en MEMORIA de la demostración local: PostgreSQL real (PGlite, WebAssembly) con las MISMAS migraciones del proyecto. Nada se guarda en disco; al reiniciar vuelve a los datos de ejemplo.
import { creadorSql } from "./usuarios_auth.ts";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { fileURLToPath } from "node:url";
import { ErrorBd, type Rpc } from "../../proveedores/src/rpc.ts";
import { LISTAS, type BdDemo } from "./bd.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));   // carpeta «fel/» (válido también en Windows)

export async function crearBd(): Promise<BdDemo> {
  const db = new PGlite();
  await db.exec(await Deno.readTextFile(`${RAIZ}tools/shim_supabase.sql`));
  // La migración 30 (tipos de documento) forma parte de supabase/migrations. FEL_TIPOS=0 simula una base hospedada que todavía NO la tiene (la demostración debe degradar a solo Factura).
  const archivos = [...Deno.readDirSync(`${RAIZ}supabase/migrations`)].map((f) => f.name).filter((n) => n.endsWith(".sql") && !(Deno.env.get("FEL_TIPOS") === "0" && n.startsWith("20261115000100_"))).sort();
  for (const f of archivos) await db.exec(await Deno.readTextFile(`${RAIZ}supabase/migrations/${f}`));
  // Propuesta 31 (fuera de supabase/migrations, NO aprobada): solo para PROBAR en memoria la certificación de NCRE en TEST (FEL_PROPUESTA_31=1). Nunca se aplica a una base persistente desde aquí.
  if (Deno.env.get("FEL_PROPUESTA_31") === "1") await db.exec(await Deno.readTextFile(`${RAIZ}docs/migracion-31/20261125000100_fel_certificacion_test_tipos.sql`));
  // M-Z9 (idempotencia por solicitud): solo para PROBAR en memoria (FEL_PROPUESTA_Z9=1). En nexa-fel-test se aplica por la cadena de migraciones.
  if (Deno.env.get("FEL_PROPUESTA_Z9") === "1") await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z9_idempotencia_solicitud.sql`));
  // M-Z15 (proveedor y ambiente obligatorios por operación de Digifact): el motor ya los escribe al preparar, así que la base de pruebas en memoria los exige igual que nexa-fel-test.
  await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z15_ambiente_obligatorio.sql`));
  // M-Z16 (límite mensual de documentos certificados definido en NEXA CORE): guardia en la base antes de enviar a Digifact, igual que nexa-fel-test.
  await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z16_limite_mensual_core.sql`));
  // M-Z19 (control de facturación: la cantidad de CORE solo lleva el control salvo «Bloquear al llegar»; anulaciones cuentan; RECI certificable en TEST). Igual que nexa-fel-test.
  await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z19_control_facturacion_recibo.sql`));
  // M-Z20 (el recibo ya no exige el «Tipo» de Digifact), igual que nexa-fel-test.
  if (Deno.env.get("FEL_TIPOS") !== "0") await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z20_recibo_sin_tipo.sql`));   // sin la migración 30 no hay recibo
  // M-Z21 (nota de débito certificable en TEST), igual que nexa-fel-test. Necesita la columna de la migración 31.
  if (Deno.env.get("FEL_PROPUESTA_31") === "1") await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z21_nota_debito_test.sql`));
  // M-Z22 (factura de pequeño contribuyente certificable en TEST), igual que nexa-fel-test. Necesita la columna de la migración 31.
  if (Deno.env.get("FEL_PROPUESTA_31") === "1") await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z22_pequeno_contribuyente_test.sql`));
  // M-Z24 (FPEQ certificable de verdad: primer cliente real), igual que la producción.
  if (Deno.env.get("FEL_PROPUESTA_31") === "1") await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z24_pequeno_contribuyente_real.sql`));
  // Propuesta 32 (fuera de supabase/migrations, NO aprobada): almacén de anulaciones de Digifact TEST. Solo para PROBAR en memoria (FEL_PROPUESTA_32=1). Nunca se aplica a una base persistente desde aquí.
  if (Deno.env.get("FEL_PROPUESTA_32") === "1") await db.exec(await Deno.readTextFile(`${RAIZ}docs/migracion-32/20261126000100_fel_digifact_anulaciones.sql`));
  // Propuesta (fuera de supabase/migrations): historial de envíos por correo. Solo se aplica cuando se pide el correo (FEL_CORREO); el conjunto de 29 migraciones no cambia.
  if (Deno.env.get("FEL_CORREO")) for (const f of [...Deno.readDirSync(`${RAIZ}docs/migracion-correo`)].map((x) => x.name).filter((n) => /^\d{14}_.+\.sql$/.test(n)).sort()) await db.exec(await Deno.readTextFile(`${RAIZ}docs/migracion-correo/${f}`));   // solo la migración (no la reversión ni la verificación)
  if (Deno.env.get("FEL_WHATSAPP")) for (const f of [...Deno.readDirSync(`${RAIZ}docs/migracion-whatsapp`)].map((x) => x.name).filter((n) => /^\d{14}_.+\.sql$/.test(n)).sort()) await db.exec(await Deno.readTextFile(`${RAIZ}docs/migracion-whatsapp/${f}`));   // propuesta del historial de WhatsApp: solo en la demostración local con FEL_WHATSAPP
  // Lecturas de los servicios del sistema (M-V1; sin dependencias de Auth): Digifact y correo leen documentos/clientes/auditoría SOLO por estas funciones. Se cargan como las migraciones (en producción las aplica el ensayo 1E).
  await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-V1_lecturas_de_sistema.sql`));
  // M-X (propuesta, sin dependencias de Auth): destinatarios de prueba del correo por empresa, proveedor de correo por empresa y estado de entrega. Solo en la base EN MEMORIA de la demostración y de las pruebas; en una base real la aplica el procedimiento autorizado.
  await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-X_correo_destinatarios_prueba.sql`));
  // M-X2 (propuesta, aditiva sobre M-X): consentimiento declarado en TEST, bajas con motivo y contadores de TEST por día. También solo en la base en memoria.
  await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-X2_correo_consentimiento_test.sql`));
  // M-Z (propuesta, sin dependencias de Auth): logotipo por empresa (una fila por empresa con hash y versión; PNG/JPEG/WebP). Igual que M-X: solo en la base EN MEMORIA; en una base real lo aplica el procedimiento autorizado, después de M-X.
  await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-Z_logotipo_empresa.sql`));
  const rpc: Rpc = async (fn, args) => {
    if (!/^[a-z_0-9]+$/.test(fn)) throw new Error("nombre de función no válido");
    const claves = Object.keys(args);
    if (!claves.every((k) => /^p_[a-z_0-9]+$/.test(k))) throw new Error("nombre de parámetro no válido");
    try {
      const r = await db.query<Record<string, unknown>>(`select * from public.${fn}(${claves.map((k, i) => `${k} := $${i + 1}`).join(", ")})`, claves.map((k) => args[k]));
      if (LISTAS.has(fn)) return r.rows;
      if (r.rows.length === 0) return null;
      const primera = r.rows[0], columnas = Object.keys(primera);
      return columnas.length === 1 && columnas[0] === fn ? (primera[fn] ?? null) : primera;
    } catch (e) { const x = e as { message?: string; code?: string }; throw new ErrorBd(x.message ?? String(e), x.code); }
  };
  return { tipo: "pglite", crearUsuario: (id, email) => creadorSql(async (sql, params = []) => { await db.query(sql, params); }).crear(id, email), db, rpc, filas: async <T,>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows, ejecutar: async (sql: string, params: unknown[] = []) => { await db.query(sql, params); }, cerrar: async () => { try { await db.close(); } catch { /* ya cerrada */ } } };
}
