// Base de datos de la demostracion EN EL NAVEGADOR: PostgreSQL real (PGlite, WebAssembly) dentro del Web Worker, con las MISMAS migraciones y propuestas que src/bd_memoria.ts,
// pero EMBEBIDAS en el paquete como cadenas (virtual:sql-embebido, generado por build.mjs): en el navegador no hay disco ni Deno.readTextFile.
// Orden identico a bd_memoria.ts: shim_supabase.sql → supabase/migrations/*.sql (orden alfabetico) → [correo] docs/migracion-correo/NNNN_*.sql → M-V1 → M-X → M-Z.
// NO se cargan las propuestas 31 y 32 (certificacion NCRE y anulaciones de Digifact TEST): en bd_memoria solo se activan con FEL_PROPUESTA_31/32 y aqui no hay Digifact.
// Modos: «memoria» (por defecto; todo se pierde al recargar) e «idb» (IndexedDB del navegador; los datos sobreviven a recargas; si cambia la version del esquema embebido, se reinicia la base).
// @ts-nocheck  (modulo virtual sin tipos; este archivo solo lo compila esbuild)
import { PGlite } from "@electric-sql/pglite";
import SQL from "virtual:sql-embebido";
import { ErrorBd } from "../../proveedores/src/rpc.ts";
import { LISTAS } from "../src/bd.ts";
import { creadorSql } from "../src/usuarios_auth.ts";

export const NOMBRE_IDB = "nexa-fel-demo";
export const VERSION_ESQUEMA = SQL.version;

async function aplicarEsquema(db, aviso) {
  aviso("Aplicando el esquema de la base de datos (migraciones)…");
  await db.exec(SQL.shim);
  for (const m of SQL.migraciones) await db.exec(m.sql);
  for (const m of SQL.correo) await db.exec(m.sql);          // FEL_CORREO=simulado (como en bd_memoria.ts)
  for (const m of SQL.propuestas) await db.exec(m.sql);      // M-V1, M-X, M-X2, M-Z (en ese orden)
  await db.exec("create table if not exists public.nav_demo_meta (clave text primary key, valor text not null)");
  await db.query("insert into public.nav_demo_meta (clave, valor) values ('version_esquema', $1) on conflict (clave) do update set valor = excluded.valor", [VERSION_ESQUEMA]);
}

/** Devuelve la base lista (esquema aplicado) y si es NUEVA (hay que sembrar). `modulos`: { wasmModule, fsBundle } ya descargados por el worker. */
export async function crearBdNavegador({ persistente, modulos, aviso = () => {} }) {
  // persistente: durabilidad ESTRICTA: cada consulta espera a que IndexedDB termine de guardar (con durabilidad relajada, una recarga inmediata perdia las ultimas escrituras, p. ej. la sesion)
  const abrir = async () => { const db = new PGlite({ ...(persistente ? { dataDir: `idb://${NOMBRE_IDB}` } : {}), ...modulos, relaxedDurability: !persistente }); await db.waitReady; return db; };
  let db = await abrir(), nueva = true;
  if (persistente) {
    const [{ t }] = (await db.query("select to_regclass('public.nav_demo_meta') is not null as t")).rows;
    if (t) {
      const v = (await db.query("select valor from public.nav_demo_meta where clave = 'version_esquema'")).rows[0]?.valor;
      const sembrada = (await db.query("select count(*)::int as n from public.demo_entorno")).rows[0].n > 0;
      if (v === VERSION_ESQUEMA && sembrada) nueva = false;
      else { aviso("La version guardada es distinta: se reinicia la base simulada."); await db.close(); await borrarIdb(); db = await abrir(); }
    } else if ((await db.query("select to_regclass('public.demo_entorno') is not null as t")).rows[0].t) { await db.close(); await borrarIdb(); db = await abrir(); }
  }
  if (nueva) await aplicarEsquema(db, aviso);
  const rpc = async (fn, args) => {
    if (!/^[a-z_0-9]+$/.test(fn)) throw new Error("nombre de función no válido");
    const claves = Object.keys(args);
    if (!claves.every((k) => /^p_[a-z_0-9]+$/.test(k))) throw new Error("nombre de parámetro no válido");
    try {
      const r = await db.query(`select * from public.${fn}(${claves.map((k, i) => `${k} := $${i + 1}`).join(", ")})`, claves.map((k) => args[k]));
      if (LISTAS.has(fn)) return r.rows;
      if (r.rows.length === 0) return null;
      const primera = r.rows[0], columnas = Object.keys(primera);
      return columnas.length === 1 && columnas[0] === fn ? (primera[fn] ?? null) : primera;
    } catch (e) { const x = e; throw new ErrorBd(x.message ?? String(e), x.code); }
  };
  const bd = { tipo: "pglite", crearUsuario: (id, email) => creadorSql(async (sql, params = []) => { await db.query(sql, params); }).crear(id, email), db, rpc,
    filas: async (sql, params = []) => (await db.query(sql, params)).rows, ejecutar: async (sql, params = []) => { await db.query(sql, params); }, cerrar: async () => { try { await db.close(); } catch { /* ya cerrada */ } } };
  return { bd, nueva };
}

export function borrarIdb() {
  return new Promise((ok) => { const r = indexedDB.deleteDatabase(`/pglite/${NOMBRE_IDB}`); r.onsuccess = r.onerror = r.onblocked = () => ok(); });
}
