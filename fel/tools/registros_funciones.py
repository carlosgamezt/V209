"""Últimos registros de nexa-api/nexa-sys en CORE (solo lectura, por la API de gestión), SIN datos sensibles: el repositorio es público.
Imprime solicitudes (hora, método, ruta sin consulta, estado) y mensajes de la función con correos, UUID, JWT, NIT y números largos ocultos."""
import json, os, re, sys, urllib.parse, urllib.request, datetime
ref, tok = os.environ["FEL_PROD_REF"], os.environ["FEL_PROD_ACCESS_TOKEN"]
fin = datetime.datetime.now(datetime.timezone.utc); ini = fin - datetime.timedelta(minutes=int(os.environ.get("FEL_REG_MIN", "40")))
def q(sql):
    u = f"https://api.supabase.com/v1/projects/{ref}/analytics/endpoints/logs.all?" + urllib.parse.urlencode({"sql": sql, "iso_timestamp_start": ini.isoformat(), "iso_timestamp_end": fin.isoformat()})
    r = urllib.request.Request(u, headers={"Authorization": f"Bearer {tok}", "User-Agent": "nexa-fel-cadena"})
    with urllib.request.urlopen(r, timeout=60) as x: d = json.load(x)
    if d.get("error"): print("AVISO registros:", str(d["error"])[:300]); return []
    return d.get("result") or []
oc = lambda t: re.sub(r"\b\d{6,}\b", "<num>", re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", "<uuid>", re.sub(r"eyJ[\w.-]+", "<jwt>", re.sub(r"[\w.+-]+@[\w-]+\.[\w.-]+", "<correo>", str(t)))), flags=re.I)
for f in q("select timestamp, request.method as m, request.pathname as p, response.status_code as s from function_edge_logs cross join unnest(metadata) as md cross join unnest(md.request) as request cross join unnest(md.response) as response where request.pathname like '%/nexa-%' order by timestamp desc limit 60"):
    print("REQ  ", datetime.datetime.fromtimestamp(int(f["timestamp"]) / 1e6, datetime.timezone.utc).strftime("%H:%M:%S"), f.get("m"), oc(f.get("p")), f.get("s"))
for f in q("select timestamp, event_message from function_logs order by timestamp desc limit 80"):
    m = oc(f.get("event_message", "")).replace("\n", " ")[:300]
    print("LOG  ", datetime.datetime.fromtimestamp(int(f["timestamp"]) / 1e6, datetime.timezone.utc).strftime("%H:%M:%S"), m)
