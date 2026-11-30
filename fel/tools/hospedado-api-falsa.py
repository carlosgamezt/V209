#!/usr/bin/env python3
"""Servidor FALSO (solo 127.0.0.1) de la API de gestión de Supabase y del JWKS del proyecto, para probar las fases hospedadas con --simulado sin red. Estado en memoria; no guarda ni imprime tokens.
Uso: python3 tools/hospedado-api-falsa.py <puerto> <ref> [--sin-asimetricas] [--debil]   (imprime «LISTO» al arrancar; se detiene con SIGTERM)"""
import json, sys, http.server
puerto, ref = int(sys.argv[1]), sys.argv[2]; asim = "--sin-asimetricas" not in sys.argv; debil = "--debil" in sys.argv
pg = {"db_schema": "public,graphql_public", "db_extra_search_path": "public, extensions", "max_rows": 1000}   # proyecto NUEVO: Data API por omisión; la fase auth la fija a api tras las migraciones
auth = {"site_url": "http://localhost:3000", "uri_allow_list": "", "jwt_exp": 3600, "disable_signup": False if debil else False, "mfa_totp_enroll_enabled": False, "mfa_totp_verify_enabled": False, "refresh_token_rotation_enabled": False,
        "security_refresh_token_reuse_interval": 0, "password_min_length": 6, "password_required_characters": "", "security_update_password_require_reauthentication": False, "mailer_autoconfirm": False, "external_email_enabled": True, "external_google_enabled": False}
secretos = set(); funciones = {}
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _r(self, c, o=None):
        b = json.dumps(o if o is not None else {}).encode(); self.send_response(c); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def _cuerpo(self):
        n = int(self.headers.get("content-length") or 0); return json.loads(self.rfile.read(n) or b"{}")
    def do_GET(self):
        p = self.path.split("?")[0]
        if not self.headers.get("authorization", "").startswith("Bearer ") and p.startswith("/v1/"): return self._r(401, {"message": "sin token"})
        if p == f"/v1/projects/{ref}": return self._r(200, {"id": ref, "name": "nexa-fel-test", "status": "ACTIVE_HEALTHY", "region": "us-east-1"})
        if p == f"/v1/projects/{ref}/config/auth": return self._r(200, auth)
        if p == f"/v1/projects/{ref}/postgrest": return self._r(200, pg)
        if p == f"/v1/projects/{ref}/api-keys": return self._r(200, [{"name": "anon", "api_key": "anon-publica-falsa"}, {"name": "service_role", "api_key": "NO-SE-USA"}])
        if p == f"/v1/projects/{ref}/secrets": return self._r(200, [{"name": n} for n in sorted(secretos)])
        if p == f"/v1/projects/{ref}/functions": return self._r(200, [{"slug": s, "status": "ACTIVE"} for s in sorted(funciones)])
        if p.startswith("/accounts/") and "/pages/projects/" in p:   # API de Cloudflare Pages FALSA: el proyecto «existe» (el subdominio es su nombre); exige el token de prueba
            if self.headers.get("authorization") != "Bearer cf-token-falso": return self._r(403, {"success": False})
            n = p.rsplit("/", 1)[1]; return self._r(200, {"success": True, "result": {"name": n, "subdomain": n + ".pages.dev"}})
        if p == "/auth/v1/.well-known/jwks.json": return self._r(200, {"keys": [{"kty": "EC", "crv": "P-256", "alg": "ES256", "kid": "k1", "x": "x", "y": "y"}] if asim else [{"kty": "oct", "alg": "HS256", "kid": "h1"}]})
        self._r(404)
    def do_PATCH(self):
        if self.path == f"/v1/projects/{ref}/postgrest": pg.update(self._cuerpo()); return self._r(200, pg)
        if self.path == f"/v1/projects/{ref}/config/auth": auth.update(self._cuerpo()); return self._r(200, auth)
        self._r(404)
    def do_POST(self):
        if self.path == f"/v1/projects/{ref}/secrets":
            for s in self._cuerpo(): secretos.add(s["name"])
            return self._r(201)
        self._r(404)
    def do_DELETE(self):
        if self.path.startswith("/accounts/") and "/pages/projects/" in self.path: return self._r(200, {"success": True})
        if self.path == f"/v1/projects/{ref}/secrets":
            for n in self._cuerpo(): secretos.discard(n)
            return self._r(200)
        self._r(404)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", puerto), H); print("LISTO", flush=True); srv.serve_forever()
