#!/usr/bin/env python3
"""Verifica POR LA DATA API REAL (JWT de personas de prueba) la idempotencia persistente de «Guardar y certificar» (M-Z9 + M-Z10).
Solo crea BORRADORES de prueba (observaciones «ZZ prueba idempotencia»): no certifica ni llama a Digifact. Los tokens llegan por variables de entorno y NUNCA se imprimen.
Imprime «SOL=<uuid>» por cada solicitud creada (el script de shell comprueba además los conteos en la base) y «OK …» por cada comprobación; sale con código 1 al primer fallo."""
import json, os, sys, uuid, hashlib, urllib.request, urllib.error, concurrent.futures, datetime

PUB, ANON, TE, TL = (os.environ[k] for k in ("FEL_PUB", "FEL_ANON", "FEL_T_EMISOR", "FEL_T_LECTOR"))
HOY = (datetime.datetime.utcnow() - datetime.timedelta(hours=6)).strftime("%Y-%m-%d")  # hora de Guatemala

def llamar(token, cuerpo):
    req = urllib.request.Request(f"{PUB}/rest/v1/rpc/documento_guardar_solicitud", data=json.dumps(cuerpo).encode(), method="POST",
        headers={"apikey": ANON, "Authorization": f"Bearer {token}", "Content-Type": "application/json", "Content-Profile": "api", "Accept-Profile": "api"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r: return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b"null")
        except Exception: return e.code, None

def cuerpo(sol, huella, nombre):
    return {"p_solicitud": sol, "p_huella": huella, "p_cliente": None, "p_fecha": HOY, "p_observaciones": "ZZ prueba idempotencia",
            "p_lineas": [{"orden": 1, "descripcion": "Servicio de prueba", "cantidad": 1, "precio_unitario": 10}], "p_subtotal": 10, "p_descuento_total": 0, "p_base": 10,
            "p_calculo": {"oficial": False}, "p_cliente_tipo": "CF", "p_cliente_numero": "CF", "p_cliente_nombre": nombre}

def falla(msg): print("FALLO", msg); sys.exit(1)
def ok(msg): print("OK   ", msg)
h = lambda t: hashlib.sha256(t.encode()).hexdigest()

# 1) la primera solicitud crea; 2) la repetida recupera EL MISMO documento; 3) el mismo identificador con otro contenido es un conflicto
s1 = str(uuid.uuid4()); nom = f"ZZ IDEMPOTENCIA {s1[:8]}"; print("SOL=" + s1)
c, r1 = llamar(TE, cuerpo(s1, h("a" + s1), nom))
if c != 200 or not r1 or r1.get("repetida") is not False or not r1.get("documento", {}).get("id"): falla(f"la primera solicitud no creó el documento (HTTP {c})")
ok("Data API: la primera solicitud crea el documento (repetida=false)")
c, r2 = llamar(TE, cuerpo(s1, h("a" + s1), nom))
if c != 200 or r2.get("repetida") is not True or r2["documento"]["id"] != r1["documento"]["id"]: falla(f"la repetición no devolvió el mismo documento (HTTP {c})")
ok("Data API: la solicitud repetida recupera el MISMO documento (repetida=true)")
c, r3 = llamar(TE, cuerpo(s1, h("otro contenido"), nom))
if c < 400 or "FEL_CONFLICTO" not in json.dumps(r3): falla(f"el mismo identificador con otro contenido no dio conflicto (HTTP {c})")
ok(f"Data API: el mismo identificador con contenido distinto se rechaza (HTTP {c}, FEL_CONFLICTO)")
# 4) dos solicitudes IDÉNTICAS simultáneas (conexiones distintas, como dos instancias): un solo documento
s2 = str(uuid.uuid4()); print("SOL=" + s2); nom2 = f"ZZ IDEMPOTENCIA {s2[:8]}"
with concurrent.futures.ThreadPoolExecutor(2) as ex:
    fs = [ex.submit(llamar, TE, cuerpo(s2, h("b" + s2), nom2)) for _ in range(2)]; rs = [f.result() for f in fs]
if any(c != 200 for c, _ in rs): falla(f"una solicitud simultánea falló: {[c for c, _ in rs]}")
ids = {r["documento"]["id"] for _, r in rs}; reps = sorted(r["repetida"] for _, r in rs)
if len(ids) != 1 or reps != [False, True]: falla(f"las simultáneas no convergieron en UN documento (ids={len(ids)}, repetidas={reps})")
ok("Data API: dos solicitudes idénticas simultáneas producen UN solo documento (una crea, la otra lo recupera)")
# 5) una sesión SIN permiso (lector) no puede ejecutar la operación
s3 = str(uuid.uuid4()); print("SOL=" + s3)
c, r5 = llamar(TL, cuerpo(s3, h("c" + s3), f"ZZ IDEMPOTENCIA {s3[:8]}"))
if c < 400: falla(f"el lector pudo crear un documento (HTTP {c})")
ok(f"Data API: la sesión sin permiso (lector) es rechazada (HTTP {c})")
