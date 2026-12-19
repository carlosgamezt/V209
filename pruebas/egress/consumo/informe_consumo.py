#!/usr/bin/env python3
"""Informe del consumo de Supabase entre dos fotografías de `supabase/consultas/consumo_diario.sql`.

Uso:  python3 -I informe_consumo.py anterior.json actual.json
Cada JSON es la salida tal cual del flujo «Consultar Supabase (solo lectura)» ([{"consumo": {...}}]).
Los contadores acumulados se restan (consumo del periodo); si PostgreSQL reinició sus estadísticas,
se avisa y se usa el valor actual. Solo imprime conteos y nombres de tablas/funciones (nada personal).
"""
import json
import sys
from datetime import datetime


def cargar(ruta):
    d = json.load(open(ruta, encoding="utf-8"))
    return d[0]["consumo"] if isinstance(d, list) else d.get("consumo", d)


def horas(a, b):
    f = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
    return (f(b["tomado_utc"]) - f(a["tomado_utc"])).total_seconds() / 3600


def clave_q(q):
    return (q["id"], q["rol"])


def consultas(c):
    out = {}
    for lista in ("pgss_top_llamadas", "pgss_top_tiempo", "pgss_top_filas"):
        for q in c.get(lista) or []:
            out.setdefault(clave_q(q), q)
    return out


def main(pa, pb):
    a, b = cargar(pa), cargar(pb)
    h = max(horas(a, b), 0.01)
    reinicio = a.get("pgss_desde") != b.get("pgss_desde")
    print(f"# Consumo de Supabase (NEXA/CORE) — periodo de {h:.1f} h hasta {b['tomado_utc'][:16]} UTC")
    if reinicio:
        print("\n> Aviso: las estadísticas de consultas se reiniciaron; los totales del periodo son desde el reinicio.")
    ta, tb = a["pgss_total"], b["pgss_total"]
    d = lambda k: tb[k] - (0 if reinicio else ta[k])
    print(f"\n**Consultas a PostgreSQL:** {d('consultas'):,} ({d('consultas')/h*24:,.0f} al día) · "
          f"tiempo {d('ms')/1000:,.0f} s · filas {d('filas'):,} · base {b['base_mb']} MB")

    print("\n## Por quién (rol de PostgreSQL)")
    ra = {r["rol"]: r for r in a.get("pgss_por_rol") or []}
    print("| Rol | Consultas | Tiempo (s) | Filas |\n|---|---:|---:|---:|")
    filas = []
    for r in b.get("pgss_por_rol") or []:
        o = {} if reinicio else ra.get(r["rol"], {})
        filas.append((r["rol"], r["consultas"] - o.get("consultas", 0), (r["ms"] - o.get("ms", 0)) / 1000, r["filas"] - o.get("filas", 0)))
    for f in sorted(filas, key=lambda x: -x[1]):
        if f[1] > 0:
            print(f"| {f[0]} | {f[1]:,} | {f[2]:,.1f} | {f[3]:,} |")

    qa, qb = consultas(a), consultas(b)
    delta = []
    for k, q in qb.items():
        o = {} if reinicio else qa.get(k, {})
        if not reinicio and k not in qa:
            o = None  # no estaba en los tops anteriores: delta no exacto
        dc = q["consultas"] - (o or {}).get("consultas", 0)
        dm = (q.get("ms", 0) - (o or {}).get("ms", 0)) / 1000
        delta.append((dc, dm, q, o is None))
    print("\n## Consultas que más se repitieron en el periodo")
    print("| Veces | Tiempo (s) | Rol | Consulta |\n|---:|---:|---|---|")
    for dc, dm, q, nueva in sorted(delta, key=lambda x: -x[0])[:12]:
        if dc > 0:
            print(f"| {dc:,}{' *' if nueva else ''} | {dm:,.1f} | {q['rol']} | `{q['sql'][:110]}` |")
    print("\n## Consultas que más tiempo de base usaron")
    print("| Tiempo (s) | Veces | ms medio | Rol | Consulta |\n|---:|---:|---:|---|---|")
    for dc, dm, q, nueva in sorted(delta, key=lambda x: -x[1])[:10]:
        if dm > 0:
            print(f"| {dm:,.1f}{' *' if nueva else ''} | {dc:,} | {q.get('ms_medio', '')} | {q['rol']} | `{q['sql'][:110]}` |")
    print("\n(* = no figuraba en la fotografía anterior; la cifra es el acumulado, no el del periodo)")

    print("\n## Tablas más leídas en el periodo")
    tab_a = {t["tabla"]: t for t in a.get("tablas") or []}
    print("| Tabla | Filas leídas (barrido) | Filas por índice | Escrituras |\n|---|---:|---:|---:|")
    tl = []
    for t in b.get("tablas") or []:
        o = tab_a.get(t["tabla"])
        if not o:
            continue
        g = lambda k: (t.get(k) or 0) - (o.get(k) or 0)
        tl.append((t["tabla"], g("seq_tup_read"), g("idx_tup_fetch"), g("ins") + g("upd") + g("del")))
    for x in sorted(tl, key=lambda x: -(x[1] + x[2]))[:10]:
        if x[1] + x[2] + x[3] > 0:
            print(f"| {x[0]} | {x[1]:,} | {x[2]:,} | {x[3]:,} |")

    print("\n## Últimas 24 h")
    cron = b.get("cron_24h") or []
    print("- Tareas programadas: " + "; ".join(f"{j['jobname']} {j['corridas']} corridas ({j['fallidas']} fallidas)" for j in cron))
    au = b.get("auth_24h") or {}
    print(f"- Acceso: {au.get('usuarios_con_ingreso')} usuarios con ingreso, {au.get('sesiones_activas')} sesiones activas, "
          f"{au.get('renovaciones_token')} renovaciones de token")
    net = b.get("pg_net_24h") or []
    print("- Llamadas de la base a funciones (pg_net): " + (", ".join(f"{n['respuestas']} × HTTP {n['status_code']}" for n in net) or "0"))
    print("- Realtime publica: " + ", ".join(b.get("realtime_publicacion") or []) +
          f" · suscripciones abiertas ahora: {sum(s['suscripciones'] for s in (b.get('realtime_suscripciones') or []))}")
    st = b.get("storage") or []
    print("- Almacén: " + ", ".join(f"{s['cubeta']} {s['archivos']} archivos {s['mb']} MB (+{s['nuevos_24h']})" for s in st))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
