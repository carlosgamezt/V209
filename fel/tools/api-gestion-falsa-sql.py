#!/usr/bin/env python3
"""API de gestión FALSA para ensayar en local la producción dentro de CORE (solo pruebas; escucha en 127.0.0.1).
POST /v1/projects/<ref>/database/query → ejecuta el texto con el protocolo simple en un PostgreSQL local (como el rol postgres) y devuelve las filas de la ÚLTIMA sentencia.
GET  /v1/projects/<ref>/config/database/pooler → host local.   Uso: api-gestion-falsa-sql.py PUERTO DSN"""
import json, sys, decimal, datetime, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import psycopg2
PUERTO, DSN = int(sys.argv[1]), sys.argv[2]
def conv(v):
    if isinstance(v, (decimal.Decimal,)): return float(v) if v % 1 else int(v)
    if isinstance(v, (datetime.date, datetime.datetime, datetime.time, uuid.UUID)): return str(v)
    if isinstance(v, memoryview): return v.tobytes().hex()
    return v
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def responder(self, code, cuerpo):
        b = json.dumps(cuerpo, default=str).encode(); self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path.endswith("/config/database/pooler"): return self.responder(200, [{"database_type": "PRIMARY", "db_host": "127.0.0.1", "db_port": 6543}])
        self.responder(404, {"message": "no"})
    def do_POST(self):
        if not self.path.endswith("/database/query") or not self.headers.get("authorization", "").startswith("Bearer "): return self.responder(404, {"message": "no"})
        q = json.loads(self.rfile.read(int(self.headers["content-length"])))["query"]
        c = psycopg2.connect(DSN); c.autocommit = True
        try:
            with c.cursor() as k:
                k.execute(q)
                filas = [dict(zip([d.name for d in k.description], [conv(x) for x in r])) for r in k.fetchall()] if k.description else []
            self.responder(201, filas)
        except Exception as e: self.responder(400, {"message": str(e).strip()})
        finally: c.close()
ThreadingHTTPServer(("127.0.0.1", PUERTO), H).serve_forever()
