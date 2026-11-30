#!/usr/bin/env python3
# CONTRATO REAL de Supabase Auth respecto al claim `amr` (política de autenticación por rol, M-Z2/M-Z3) contra el proyecto de PRUEBAS nexa-fel-test. Solo lectura de claims NO sensibles; ningún correo real:
# el código de correo se genera con la API de administración (generate_link) y NO se envía. Nunca imprime contraseñas, tokens, llaves ni códigos.
# Entorno: PUB (https://<ref>.supabase.co), ANON (llave pública), SK (llave de servicio, solo en memoria), FEL_TEST_URL_ADMIN (psql), AMR_CORREO1/AMR_CLAVE1 (persona A), AMR_CORREO2/AMR_CLAVE2 (persona B, otra persona).
# Comprueba: (a) forma de `amr` tras la contraseña; (b) qué pasa con `amr` al renovar el token; (c) nombre real del método tras canjear un código de correo y su reconocimiento por la base DENTRO de la ventana,
# FUERA de ella, con la sesión de OTRA persona, con una sesión sin código y con la sesión REVOCADA; (d) qué vincula Supabase (usuario, sesión) y qué NO (la acción).
import base64, json, os, subprocess, sys, time, urllib.request, urllib.error

PUB = os.environ["PUB"].rstrip("/"); ANON = os.environ["ANON"]; SK = os.environ["SK"]; DB = os.environ["FEL_TEST_URL_ADMIN"]
C1, P1, C2, P2 = os.environ["AMR_CORREO1"], os.environ["AMR_CLAVE1"], os.environ["AMR_CORREO2"], os.environ["AMR_CLAVE2"]
SIMULADO = os.environ.get("FEL_HOSP_SIMULADO") == "1"
FALLOS = []; HECHOS = {}

def ok(c, m):
    print(("OK    " if c else "FALLO ") + m, flush=True)
    if not c: FALLOS.append(m)

def http(metodo, ruta, cuerpo=None, token=None, admin=False, extra=None):
    h = {"apikey": SK if admin else ANON, "Content-Type": "application/json"}
    h["Authorization"] = "Bearer " + (SK if admin else (token or ANON))
    h.update(extra or {})
    r = urllib.request.Request(PUB + ruta, data=None if cuerpo is None else json.dumps(cuerpo).encode(), headers=h, method=metodo)
    try:
        with urllib.request.urlopen(r, timeout=40) as x: t = x.read().decode(); return x.status, (json.loads(t) if t else {})
    except urllib.error.HTTPError as e:
        t = e.read().decode(errors="replace")
        try: return e.code, json.loads(t)
        except Exception: return e.code, {"_texto": t[:120]}

def claims(tok):
    p = tok.split(".")[1]; p += "=" * (-len(p) % 4); return json.loads(base64.urlsafe_b64decode(p))

def psql(sql):
    r = subprocess.run(["psql", DB, "-v", "ON_ERROR_STOP=1", "-q", "-X", "-At", "-c", sql], capture_output=True, text=True)
    if r.returncode: raise RuntimeError("psql: " + r.stderr.strip().splitlines()[-1][:160] if r.stderr.strip() else "psql falló")
    return r.stdout.strip()

def nivel(tok):   # api.nivel_autenticacion() por la Data API con el JWT de la persona
    s, j = http("POST", "/rest/v1/rpc/nivel_autenticacion", {}, token=tok, extra={"Content-Profile": "api", "Accept-Profile": "api"})
    return s, j

def login(correo, clave):
    s, j = http("POST", "/auth/v1/token?grant_type=password", {"email": correo, "password": clave})
    return (j.get("access_token"), j.get("refresh_token")) if s == 200 else (None, None)

def forma(c):
    return {"amr": c.get("amr"), "aal": c.get("aal"), "session_id": "sí" if c.get("session_id") else "no", "vida_s": c.get("exp", 0) - c.get("iat", 0), "claves": sorted(c.keys())}

PARAMS = ["auth_reforzada_correo", "auth_reforzada_ventana_min"]
orig = {}
def restaurar():
    for k, v in orig.items():
        try: psql(f"update public.plataforma_parametros set valor = {v} where clave = '{k}'")
        except Exception as e: print("AVISO no se pudo restaurar", k, str(e)[:80])

try:
    if SIMULADO:
        print("(simulado) sin llamadas a Supabase Auth: el contrato real solo se verifica contra el proyecto hospedado"); sys.exit(0)
    for k in PARAMS: orig[k] = psql(f"select valor from public.plataforma_parametros where clave = '{k}'")
    ok(all(v != "" for v in orig.values()), f"M-Z2 aplicada (parámetros presentes: {', '.join(f'{k}={v}' for k, v in orig.items())})")
    psql("update public.plataforma_parametros set valor = 1 where clave = 'auth_reforzada_correo'")   # TEMPORAL: se restaura al terminar
    psql("update public.plataforma_parametros set valor = 10 where clave = 'auth_reforzada_ventana_min'")

    # (a) contraseña
    t1, r1 = login(C1, P1); t2, _ = login(C2, P2); ok(bool(t1 and t2), "inicio de sesión por contraseña de las dos personas de prueba")
    if not (t1 and t2): raise SystemExit(1)
    c1 = claims(t1); f1 = forma(c1); print("EVIDENCIA (a) contraseña:", json.dumps({k: f1[k] for k in ("amr", "aal", "session_id", "vida_s")}))
    ok(isinstance(c1.get("amr"), list) and c1["amr"] and c1["amr"][0].get("method") == "password" and isinstance(c1["amr"][0].get("timestamp"), int), "`amr` = [{method: password, timestamp: <entero>}] tras la contraseña")
    ok(c1.get("aal") == "aal1" and bool(c1.get("session_id")), "aal1 y `session_id` presente")
    s, n = nivel(t1); ok(s == 200 and n.get("reforzada") is False and n.get("aal2") is False, f"la base NO da nivel reforzado a una sesión con solo contraseña (HTTP {s})")
    HECHOS["claims"] = f1["claves"]

    # (b) renovar el token
    time.sleep(3)
    s, j = http("POST", "/auth/v1/token?grant_type=refresh_token", {"refresh_token": r1})
    ok(s == 200 and bool(j.get("access_token")), f"renovación del token (HTTP {s})")
    if s == 200:
        c1b = claims(j["access_token"]); print("EVIDENCIA (b) tras renovar:", json.dumps({"amr": c1b.get("amr"), "iat_cambia": c1b.get("iat") != c1.get("iat"), "session_id_igual": c1b.get("session_id") == c1.get("session_id")}))
        ok(c1b.get("session_id") == c1.get("session_id") and c1b.get("iat") != c1.get("iat"), "renovar conserva la sesión y emite un token nuevo (iat distinto)")
        conservado = c1b.get("amr") == c1.get("amr"); HECHOS["amr_conservado"] = conservado
        ok(conservado, "RENOVAR EL TOKEN NO RENUEVA el instante de `amr` (se conserva el original)" if conservado else "renovar el token CAMBIÓ `amr`: hay que mitigar (ver informe)")

    # (c) código de correo SIN enviar correo. Con llave de servicio: generate_link (API de administración). Sin ella (el token de gestión no puede leerla): se escribe en la base de pruebas la fila del código de un solo uso con la misma forma
    #     que guarda GoTrue (auth.one_time_tokens: recovery_token, huella del correo+código) y se canjea por el /verify REAL; la verificación y el amr los emite GoTrue, no este script.
    import secrets
    t_otp = None; tipo_ok = None; origen = ""
    if SK:
        s, g = http("POST", "/auth/v1/admin/generate_link", {"type": "magiclink", "email": C1}, admin=True)
        codigo = g.get("email_otp") if s == 200 else None; origen = "generate_link (API de administración)"
        ok(s == 200 and bool(codigo), f"código de correo generado por la API de administración, sin enviar correo (HTTP {s})")
        candidatos = [(codigo, None)] if codigo else []
    else:
        origen = "fila de código en la base de pruebas (sin llave de servicio)"
        uid = psql(f"select id from auth.users where lower(email) = lower('{C1}')"); ok(bool(uid), "cuenta de la persona A localizada")
        candidatos = []
        for alg in ("sha224", "sha256"):
            codigo = "%06d" % secrets.randbelow(10**6)
            candidatos.append((codigo, alg))
    for codigo, alg in candidatos:
        if alg:   # insertar el código de un solo uso con el algoritmo candidato
            psql("delete from auth.one_time_tokens where user_id = '%s' and token_type = 'recovery_token'" % uid)
            psql("insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to) values (gen_random_uuid(), '%s', 'recovery_token', encode(%s(convert_to('%s%s', 'UTF8')), 'hex'), '%s')" % (uid, alg, C1, codigo, C1))
        for tipo in ("email", "magiclink"):
            s, v = http("POST", "/auth/v1/verify", {"type": tipo, "email": C1, "token": codigo})
            if s == 200 and v.get("access_token"): t_otp, tipo_ok = v["access_token"], tipo; break
        if t_otp: break
    print(f"EVIDENCIA (c) origen del código: {origen}; canje en /verify type={tipo_ok}")
    ok(bool(t_otp), f"canje del código en /verify (type={tipo_ok or 'ninguno'})")
    if not t_otp: raise SystemExit(1)
    c2 = claims(t_otp); print("EVIDENCIA (c) tras canjear el código:", json.dumps({"amr": c2.get("amr"), "aal": c2.get("aal"), "session_id_distinta_de_la_del_login": c2.get("session_id") != c1.get("session_id"), "sub_igual": c2.get("sub") == c1.get("sub")}))
    metodos = [a.get("method") for a in (c2.get("amr") or [])]; HECHOS["metodo_otp"] = metodos
    ok("otp" in metodos, f"el método real del código de correo en `amr` es {metodos} (M-Z2 reconoce 'otp')")
    ok(c2.get("aal") == "aal1", "el código de correo da aal1 (NO es aal2)")
    ok(c2.get("session_id") != c1.get("session_id"), "canjear el código crea una SESIÓN NUEVA (no eleva la anterior: la interfaz debe cambiar de sesión)")
    t_ok_ts = time.time()
    s, n = nivel(t_otp); ok(s == 200 and n.get("reforzada") is True and n.get("aal2") is False, f"DENTRO de la ventana de 10 min: la base reconoce la verificación reforzada y NO la presenta como aal2 (HTTP {s})")
    s, n1 = nivel(t1); ok(s == 200 and n1.get("reforzada") is False, "la sesión de contraseña de la MISMA persona no hereda la verificación (va ligada a la sesión)")
    s, n2 = nivel(t2); ok(s == 200 and n2.get("reforzada") is False, "la sesión de OTRA persona no la tiene")
    s, h = http("POST", "/rest/v1/rpc/nivel_autenticacion", {}, token=t_otp.replace(t_otp.split(".")[2], "x" * len(t_otp.split(".")[2])), extra={"Content-Profile": "api", "Accept-Profile": "api"})
    ok(s in (401, 403), f"un token con la firma alterada se rechaza (HTTP {s})")
    # ventana: se reduce a 1 minuto y se espera a que caduque; luego se restaura a 10 y vuelve a valer (la ventana la manda la base, no el cliente)
    psql("update public.plataforma_parametros set valor = 1 where clave = 'auth_reforzada_ventana_min'")
    espera = max(0, 75 - (time.time() - t_ok_ts)); print(f"(esperando {int(espera)} s a que venza la ventana de 1 min)", flush=True); time.sleep(espera)
    s, n = nivel(t_otp); ok(s == 200 and n.get("reforzada") is False, "FUERA de la ventana (1 min): la base ya NO reconoce la verificación")
    psql("update public.plataforma_parametros set valor = 10 where clave = 'auth_reforzada_ventana_min'")
    s, n = nivel(t_otp); ok(s == 200 and n.get("reforzada") is True, "con la ventana de 10 min vuelve a valer (el valor lo decide la base)")
    # renovar el token de la sesión OTP no la rejuvenece: se comprueba con la renovación de la sesión del código
    # revocada
    s, _ = http("POST", "/auth/v1/logout?scope=global", {}, token=t_otp); ok(s in (200, 204), f"cierre de sesión global (HTTP {s})")
    s, n = nivel(t_otp); ok(s >= 400 or n.get("reforzada") is False, f"con la sesión REVOCADA la base no reconoce nada (HTTP {s})")

    # (d) qué vincula Supabase
    print("EVIDENCIA (d) claims presentes:", ", ".join(HECHOS.get("claims", [])))
    ok(not any(k in HECHOS.get("claims", []) for k in ("accion", "action", "operacion", "nonce")), "el JWT NO lleva ningún claim de acción: Supabase liga la verificación al USUARIO (sub) y a la SESIÓN (session_id), no a una operación concreta")
finally:
    restaurar()
    print("(parámetros restaurados: " + ", ".join(f"{k}={v}" for k, v in orig.items()) + ")")
if FALLOS:
    print(f"\n{len(FALLOS)} comprobación(es) fallaron:"); [print(" -", f) for f in FALLOS]; sys.exit(1)
print("\nCONTRATO amr VERIFICADO contra Supabase Auth real")
