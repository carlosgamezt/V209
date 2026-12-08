"""Últimos registros de nexa-api/nexa-sys en CORE (solo lectura, por la API de gestión), SIN datos sensibles: el repositorio es público.
Imprime solicitudes (hora, método, ruta sin consulta, estado) y mensajes de la función con correos, UUID, JWT, NIT y números largos ocultos."""
import json, os, re, sys, urllib.parse, urllib.request, urllib.error, datetime
ref, tok = os.environ["FEL_PROD_REF"], os.environ["FEL_PROD_ACCESS_TOKEN"]
fin = datetime.datetime.now(datetime.timezone.utc); ini = fin - datetime.timedelta(minutes=int(os.environ.get("FEL_REG_MIN", "40")))
oc = lambda t: re.sub(r"\b\d{6,}\b", "<num>", re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", "<uuid>", re.sub(r"eyJ[\w.-]+", "<jwt>", re.sub(r"[\w.+-]+@[\w-]+\.[\w.-]+", "<correo>", str(t)))), flags=re.I)
def q(sql):
    u = f"https://api.supabase.com/v1/projects/{ref}/analytics/endpoints/logs?" + urllib.parse.urlencode({"sql": sql, "iso_timestamp_start": ini.strftime("%Y-%m-%dT%H:%M:%SZ"), "iso_timestamp_end": fin.strftime("%Y-%m-%dT%H:%M:%SZ")})
    r = urllib.request.Request(u, headers={"Authorization": f"Bearer {tok}", "User-Agent": "nexa-fel-cadena"})
    try:
        with urllib.request.urlopen(r, timeout=60) as x: d = json.load(x)
    except urllib.error.HTTPError as e: print("AVISO registros: HTTP", e.code, oc(e.read()[:300])); return []
    if d.get("error"): print("AVISO registros:", str(d["error"])[:300]); return []
    return d.get("result") or []
hora = lambda t: (datetime.datetime.fromtimestamp(int(t) / 1e6, datetime.timezone.utc).strftime("%H:%M:%S") if str(t).isdigit() else str(t)[11:19])
for f in q("select timestamp, log_attributes['request.method'] as m, log_attributes['request.pathname'] as p, log_attributes['response.status_code'] as s from logs where source_name = 'function_edge_logs' order by timestamp desc limit 60"):
    print("REQ  ", hora(f.get("timestamp")), f.get("m"), oc(f.get("p")), f.get("s"))
for f in q("select timestamp, event_message from logs where source_name = 'function_logs' order by timestamp desc limit 80"):
    print("LOG  ", hora(f.get("timestamp")), oc(f.get("event_message", "")).replace("\n", " ")[:300])
