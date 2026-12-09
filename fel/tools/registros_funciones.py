"""Últimos registros de nexa-api/nexa-sys en CORE (solo lectura, por la API de gestión), SIN datos sensibles: el repositorio es público.
Imprime solicitudes (hora, método, ruta sin consulta, estado) y mensajes de la función con correos, UUID, JWT, NIT y números largos ocultos."""
import json, os, re, sys, urllib.parse, urllib.request, urllib.error, datetime
ref, tok = os.environ["FEL_PROD_REF"], os.environ["FEL_PROD_ACCESS_TOKEN"]
fin = datetime.datetime.now(datetime.timezone.utc); ini = fin - datetime.timedelta(minutes=int(os.environ.get("FEL_REG_MIN", "240")))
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
claves = [f.get("k") for f in q("select arrayJoin(mapKeys(log_attributes)) as k, count() as c from logs where source = 'function_edge_logs' group by k order by c desc limit 80")]
print("CLAVES", " ".join(str(k) for k in claves))
def cl(*ops): return next((f"log_attributes['{o}']" for o in ops if o in claves), "''")
ruta = cl("request.pathname", "request.path", "request.url", "url")
fn = cl("function_id", "metadata.function_id", "function_name")
for f in q(f"select timestamp, log_attributes['request.method'] as m, {ruta} as p, log_attributes['response.status_code'] as s, {fn} as fn, log_attributes['execution_id'] as ex from logs where source = 'function_edge_logs' and toInt32OrZero(log_attributes['response.status_code']) not in (200, 204) order by timestamp desc limit 40"):
    print("REQ  ", hora(f.get("timestamp")), f.get("m"), oc(re.sub(r"[?#].*", "", str(f.get("p") or ""))), f.get("s"), oc(f.get("fn"))[:12], str(f.get("ex") or "")[:8])
# webhooks de estados (WhatsApp/Meta, correo): TODAS las llamadas, también las 200, para ver si el aviso llegó
for f in q(f"select timestamp, log_attributes['request.method'] as m, {ruta} as p, log_attributes['response.status_code'] as s from logs where source = 'function_edge_logs' and {ruta} like '%webhook%' order by timestamp desc limit 30"):
    print("HOOK ", hora(f.get("timestamp")), f.get("m"), oc(re.sub(r"[?#].*", "", str(f.get("p") or ""))), f.get("s"))
for f in q("select timestamp, log_attributes['execution_id'] as ex, event_message from logs where source = 'function_logs' and event_message not like 'booted%' and event_message not like 'shutdown%' order by timestamp desc limit 80"):
    print("LOG  ", hora(f.get("timestamp")), str(f.get("ex") or "")[:8], oc(f.get("event_message", "")).replace("\n", " ")[:300])
# Data API (PostgREST) que la función llama por dentro: estado y ruta (sin consulta), y errores de Postgres (texto con datos ocultos).
for f in q("select timestamp, log_attributes['request.method'] as m, log_attributes['request.path'] as p, log_attributes['response.status_code'] as s from logs where source = 'edge_logs' and log_attributes['request.path'] like '/rest/v1/%' and toInt32OrZero(log_attributes['response.status_code']) >= 400 order by timestamp desc limit 30"):
    print("REST ", hora(f.get("timestamp")), f.get("m"), oc(re.sub(r"[?#].*", "", str(f.get("p") or ""))), f.get("s"))
for f in q("select timestamp, log_attributes['error_severity'] as sev, event_message from logs where source = 'postgres_logs' and log_attributes['error_severity'] in ('ERROR', 'FATAL') order by timestamp desc limit 30"):
    print("PG   ", hora(f.get("timestamp")), f.get("sev"), oc(f.get("event_message", "")).replace("\n", " ")[:220])
