"""Resumen sin secretos de las llaves de firma de Auth (stdin = respuesta de /config/auth/signing-keys)."""
import json, sys
d = json.load(sys.stdin)
d = d.get("keys", d) if isinstance(d, dict) else d
print("INFO  llaves de firma de Auth:", "; ".join(f"{x.get('algorithm', '?')}={x.get('status', '?')}" for x in d) or "ninguna")
