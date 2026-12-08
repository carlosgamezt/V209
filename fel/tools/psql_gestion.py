#!/usr/bin/env python3
"""«psql» mínimo por la API de gestión de Supabase (POST /v1/projects/<ref>/database/query), para la cadena de migraciones de NEXA FEL DENTRO de CORE.

Por qué: así la producción en CORE no necesita la contraseña de la base (la API de gestión ejecuta como el rol `postgres`, el mismo que el session pooler
postgres.<ref> que usa el proyecto de pruebas). El token llega por la variable FEL_PROD_ACCESS_TOKEN (nunca por argumentos) y el destino es FEL_PROD_REF.

Admite el subconjunto que usa tools/cadena-migraciones.sh en modo remoto:
  -c SQL | -f ARCHIVO | (entrada estándar)     -v nombre=valor     -A -t (salida sin alinear y sin encabezados)     --single-transaction / -1     -q -X (sin efecto)
  Meta-órdenes: \\set (variables; ON_ERROR_STOP se ignora porque siempre se detiene en el primer error), \\pset y \\echo (sin efecto), \\i y \\ir (se incluyen).
  Cualquier otra meta-orden (\\if, \\gexec…) se RECHAZA: falla cerrado.
Ejecución:
  · sin salida pedida (sin -t/-A): TODO el texto en UNA llamada (con --single-transaction va entre begin/commit) → atómico como psql -1.
  · con salida pedida y varias sentencias: una llamada por sentencia, y SOLO se admiten lecturas (select/with/values/show/set/begin/rollback/commit);
    una escritura en ese modo se rechaza antes de enviar nada.
Errores: «ERROR: <mensaje>» en stderr y código 1 (como psql con ON_ERROR_STOP)."""
import json, os, re, sys, urllib.request, urllib.error

def fallar(m: str) -> None:
    print(f"ERROR: {m}", file=sys.stderr); sys.exit(1)

def leer_args(argv):
    o = {"vars": {}, "c": None, "f": None, "salida": False, "una": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("-q", "-X"): pass
        elif a in ("-A", "-t", "-At", "-tA"): o["salida"] = True
        elif a in ("--single-transaction", "-1"): o["una"] = True
        elif a == "-c": i += 1; o["c"] = argv[i]
        elif a == "-f": i += 1; o["f"] = argv[i]
        elif a == "-v":
            i += 1; k, _, v = argv[i].partition("=")
            if k != "ON_ERROR_STOP": o["vars"][k] = v
        elif a.startswith("-v") and "=" in a:
            k, _, v = a[2:].partition("=")
            if k != "ON_ERROR_STOP": o["vars"][k] = v
        elif a.startswith("postgres"): fallar("este psql no admite cadenas de conexión (va por la API de gestión)")
        else: fallar(f"opción no admitida: {a}")
        i += 1
    return o

def expandir(texto: str, base: str, vars_: dict, prof: int = 0) -> str:
    if prof > 5: fallar("\\i anidado demasiado profundo")
    fuera = []
    for linea in texto.splitlines(keepends=True):
        s = linea.strip()
        if not s.startswith("\\"): fuera.append(linea); continue
        partes = s.split(None, 2); orden = partes[0]
        if orden == "\\set":
            if len(partes) >= 2 and partes[1] != "ON_ERROR_STOP": vars_[partes[1]] = partes[2] if len(partes) > 2 else ""
        elif orden in ("\\pset", "\\echo", "\\timing", "\\x"): pass
        elif orden in ("\\i", "\\ir"):
            ruta = partes[1] if len(partes) > 1 else fallar("\\i sin archivo")
            if orden == "\\ir" and not os.path.isabs(ruta): ruta = os.path.join(base, ruta)
            with open(ruta, encoding="utf-8") as fh: fuera.append(expandir(fh.read(), os.path.dirname(ruta), vars_, prof + 1) + "\n")
        else: fallar(f"meta-orden no admitida: {orden}")
    return "".join(fuera)

def sustituir(sql: str, vars_: dict) -> str:
    for k, v in vars_.items():
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", k): fallar(f"variable no válida: {k}")
        sql = sql.replace(f":'{k}'", "'" + v.replace("'", "''") + "'").replace(f':"{k}"', '"' + v.replace('"', '""') + '"')
        sql = re.sub(rf"(?<![:\w]):{k}\b", lambda _m: v, sql)
    return sql

def sentencias(sql: str):
    """Parte en sentencias de nivel superior respetando '…', "…", $etiqueta$…$etiqueta$, -- y /* */."""
    res, ini, i, n = [], 0, 0, len(sql)
    while i < n:
        c = sql[i]
        if c == "'" or c == '"':
            j = i + 1
            while j < n:
                if sql[j] == c:
                    if j + 1 < n and sql[j + 1] == c: j += 2; continue
                    break
                j += 1
            i = j + 1; continue
        if c == "-" and sql.startswith("--", i):
            j = sql.find("\n", i); i = n if j < 0 else j + 1; continue
        if c == "/" and sql.startswith("/*", i):
            j = sql.find("*/", i + 2); i = n if j < 0 else j + 2; continue
        if c == "$":
            m = re.match(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$", sql[i:])
            if m:
                tag = m.group(0); j = sql.find(tag, i + len(tag)); i = n if j < 0 else j + len(tag); continue
        if c == ";":
            t = sql[ini:i].strip()
            if t: res.append(t)
            ini = i + 1
        i += 1
    t = sql[ini:].strip()
    if t and re.sub(r"--[^\n]*|/\*.*?\*/", "", t, flags=re.S).strip(): res.append(t)
    return res

def consultar(sql: str):
    ref, token = os.environ.get("FEL_PROD_REF", ""), os.environ.get("FEL_PROD_ACCESS_TOKEN", "")
    if not re.fullmatch(r"[a-z0-9]{20}", ref): fallar("FEL_PROD_REF no válido")
    if not token: fallar("falta FEL_PROD_ACCESS_TOKEN")
    base = os.environ.get("FEL_API_GESTION", "https://api.supabase.com")
    if base != "https://api.supabase.com" and not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", base): fallar("API de gestión no permitida")
    req = urllib.request.Request(f"{base}/v1/projects/{ref}/database/query", data=json.dumps({"query": sql}).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "nexa-fel-cadena"})
    import time
    for intento in range(10):
        try:
            with urllib.request.urlopen(req, timeout=300) as r: cuerpo = r.read().decode("utf-8", "replace")
            break
        except urllib.error.HTTPError as e:
            txt = e.read().decode("utf-8", "replace")
            try: msg = json.loads(txt).get("message") or txt
            except Exception: msg = txt
            # límite de la API de gestión (429) o pasarela (5xx): la petición NO se ejecutó; se espera (Retry-After o creciente) y se repite
            if e.code in (502, 503, 504, 429) and intento < 9:
                ra = e.headers.get("retry-after"); espera = int(ra) if ra and ra.isdigit() else min(60, 5 * (intento + 1))
                print(f"(API de gestión HTTP {e.code}: espera {espera} s)", file=sys.stderr); time.sleep(espera); continue
            fallar(f"HTTP {e.code}: {str(msg)[:600]}")
        except (urllib.error.URLError, TimeoutError) as e:
            if intento < 3: import time; time.sleep(6); continue
            fallar(f"sin respuesta de la API de gestión: {e}")
    try: return json.loads(cuerpo) if cuerpo.strip() else []
    except Exception: return []

def imprimir(filas):
    if not isinstance(filas, list): return
    for f in filas:
        if isinstance(f, dict): print("|".join("" if v is None else ("t" if v is True else "f" if v is False else (json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v))) for v in f.values()))

LECTURA = re.compile(r"^(?:select|with|values|show|set|reset|begin|start\s+transaction|rollback|commit|end)\b", re.I)

def main():
    o = leer_args(sys.argv[1:])
    if o["c"] is not None: texto, base = o["c"], os.getcwd()
    elif o["f"]:
        with open(o["f"], encoding="utf-8") as fh: texto, base = fh.read(), os.path.dirname(os.path.abspath(o["f"]))
    else: texto, base = sys.stdin.read(), os.getcwd()
    vars_ = dict(o["vars"]); sql = sustituir(expandir(texto, base, vars_), vars_)
    partes = sentencias(sql)
    if not partes: return
    if not o["salida"] or len(partes) == 1:
        cuerpo = sql if not o["una"] else "begin;\n" + sql + "\n;commit;"
        filas = consultar(cuerpo)
        if o["salida"]: imprimir(filas)
        return
    malas = [p.split(None, 1)[0] for p in partes if not LECTURA.match(re.sub(r"^(?:\s*(?:--[^\n]*\n|/\*.*?\*/))*\s*", "", p, flags=re.S))]
    if malas: fallar(f"con salida pedida y varias sentencias solo se admiten lecturas (encontrado: {', '.join(sorted(set(malas)))})")
    # varias lecturas: se juntan en UNA llamada cuando todas devuelven una sola columna de texto (p. ej. la auditoría DEFINER): menos peticiones a la API
    lect = [p for p in partes if not re.match(r"^(?:begin|start\s+transaction|rollback|commit|end|set|reset)\b", p, re.I)]
    if lect and all(re.match(r"^select\b", p, re.I) and " from " in p.lower() and "union" not in p.lower() for p in lect):
        filas = consultar("select r from (" + " union all ".join(f"(select ({i})::int as o, (select string_agg(coalesce(v.value, ''), '|') from jsonb_each_text(to_jsonb(x)) v) as r from ({p}) x)" for i, p in enumerate(lect)) + ") t order by o")
        if isinstance(filas, list) and all(isinstance(f, dict) for f in filas):
            for f in filas: v = f.get("r"); print("" if v is None else str(v))
            return
    for p in lect: imprimir(consultar(p))

if __name__ == "__main__":
    main()
