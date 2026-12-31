#!/usr/bin/env python3
"""Arma nexa/velocidad.html con la cabecera/estilo de whatsapp-monitor.html + estilos propios + app.js."""
import pathlib
R = pathlib.Path(__file__).resolve().parents[2]
mon = (R / 'nexa/whatsapp-monitor.html').read_text()
head = mon[:mon.index('</style>')].replace('<title>Monitor de WhatsApp · Nexa</title>', '<title>Velocidad · Nexa</title>')
css = """
.filt{margin-bottom:12px}
.seg{display:inline-flex;background:var(--xgh);border-radius:10px;padding:2px}
.seg button{border:0;background:none;font:inherit;font-size:13px;font-weight:500;color:var(--tinta);padding:6px 12px;border-radius:8px;cursor:pointer;min-height:32px}
.seg button.on{background:var(--card);box-shadow:0 1px 3px rgba(0,0,0,.12);font-weight:600}
.nota.top{margin:-4px 0 10px}
table.xg td.c-ok{background:var(--okb)}table.xg td.c-am{background:var(--warnb)}table.xg td.c-ro{background:var(--badb)}
table.xg td small{color:var(--gris);font-size:11px;margin-left:5px}table.xg td.vac{color:var(--gris)}
.ley{display:flex;gap:10px;flex-wrap:wrap;font-size:12.5px;color:var(--gris);margin-top:10px;align-items:center}
.dos{display:grid;grid-template-columns:1.1fr .9fr;gap:12px}.dos .card{margin:0 0 12px}
.lin{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 2px;border-bottom:1px solid var(--linea)}.lin:last-child{border-bottom:0}
.lin .t{font-weight:600}.lin .s{font-size:12.5px;color:var(--gris)}.lin .m{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}
.ok{color:var(--ok)}.am{color:var(--warn)}.ro{color:var(--bad)}
.barras{display:flex;flex-direction:column;gap:8px}
.br{display:grid;grid-template-columns:110px minmax(0,1fr) 52px;align-items:center;gap:10px;font-size:13px}
.br .tr{height:10px;background:var(--xgh);border-radius:5px;overflow:hidden}.br .tr i{display:block;height:100%;border-radius:5px}
.br .n{text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
.b-ok{background:var(--ok)}.b-am{background:var(--warn)}.b-ro{background:var(--bad)}.b-{background:var(--gris)}
.aviso{background:var(--warnb)}
@media (max-width:820px){.dos{grid-template-columns:1fr}}
"""
body = '</style>\n</head>\n<body>\n<div class="app" id="app"><div class="gate"><p>Cargando…</p></div></div>\n<div class="toast" id="toast" role="status"></div>\n<script src="config.js"></script><script src="supabase.js"></script>\n<script>\n' + (R / 'pruebas/velocidad/app.js').read_text() + '</script>\n</body>\n</html>\n'
(R / 'nexa/velocidad.html').write_text(head + css + body)
print('ok')
