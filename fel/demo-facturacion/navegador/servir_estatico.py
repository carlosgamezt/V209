#!/usr/bin/env python3
"""Servidor ESTATICO minimo para probar dist-navegador (sin backend, sin /api): solo entrega archivos.
Aplica el archivo `_headers` del propio dist (formato de Cloudflare Pages: ruta y cabeceras con sangria; comodines * y rutas exactas) para probar la CSP real.
Uso: python3 servir_estatico.py <carpeta> [puerto]   (escucha solo en 127.0.0.1; puerto 0 = libre; imprime «ESCUCHANDO <puerto>»)."""
import fnmatch, http.server, os, sys, socketserver

raiz = os.path.abspath(sys.argv[1]); puerto = int(sys.argv[2]) if len(sys.argv) > 2 else 0
reglas = []  # (patron, [(cabecera, valor)])
try:
    actual = None
    for linea in open(os.path.join(raiz, "_headers"), encoding="utf-8"):
        if not linea.strip() or linea.lstrip().startswith("#"): continue
        if not linea[0].isspace(): actual = (linea.strip(), []); reglas.append(actual)
        elif actual and ":" in linea: k, v = linea.strip().split(":", 1); actual[1].append((k.strip(), v.strip()))
except FileNotFoundError: pass

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=raiz, **k)
    def end_headers(self):
        ruta = self.path.split("?")[0]
        puestas = {}
        for patron, cabs in reglas:
            if fnmatch.fnmatchcase(ruta, patron) or (patron == "/*" ) or (ruta == "/" and patron in ("/", "/index.html")):
                for k, v in cabs: puestas[k] = puestas[k] + ", " + v if k in puestas else v   # como Pages: se combinan
        for k, v in puestas.items(): self.send_header(k, v)
        super().end_headers()
    def log_message(self, fmt, *a):
        reg = os.environ.get("FEL_ESTATICO_REGISTRO")   # opcional: archivo donde se anota cada solicitud (la prueba comprueba que NINGUNA fue a /api/)
        if reg:
            with open(reg, "a") as f: f.write(self.requestline.split(" ")[0] + " " + self.path + " " + str(a[1] if len(a) > 1 else "") + "\n")
    def guess_type(self, path):
        if path.endswith(".wasm"): return "application/wasm"
        if path.endswith(".webmanifest"): return "application/manifest+json"
        if path.endswith(".js"): return "text/javascript"
        return super().guess_type(path)

class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
with S(("127.0.0.1", puerto), H) as s:
    print("ESCUCHANDO", s.server_address[1], flush=True); s.serve_forever()
