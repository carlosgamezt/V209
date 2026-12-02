#!/usr/bin/env python3
"""Genera hotel/plantilla/plantilla_hotel.xlsx: plantilla para que el creador de NEXA dé de alta un hotel completo con una sola importación.
Hojas y columnas = contrato de api.pla_hotel_importar (los límites copian los CHECK de H01–H05). Uso: python3 -B hotel/plantilla/generar_plantilla.py"""
import pathlib, datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.comments import Comment

R = pathlib.Path(__file__).resolve().parent
AZUL, GRIS, TINTA = "0071E3", "F5F5F7", "1D1D1F"
CAB = Font(name="Calibri", bold=True, color="FFFFFF", size=11)
FCAB = PatternFill("solid", fgColor=AZUL)
FEJ = PatternFill("solid", fgColor=GRIS)
BORDE = Border(bottom=Side(style="thin", color="D2D2D7"))

# (hoja, [(columna, ancho, ayuda, ejemplo_por_fila...)], validaciones)
MODULOS = [("Torre A", 3), ("Torre B", 2)]
TIPOS = [("doble", "Doble", 2, 450), ("triple", "Triple", 3, 600), ("suite", "Suite", 4, 950)]
HABS = [(f"{n}{i:02d}", "Torre A", n, "doble" if i <= 3 else "suite", "") for n in (1, 2, 3) for i in range(1, 5)] + [(f"B{n}{i:02d}", "Torre B", n, "triple", "Vista al jardín" if i == 1 else "") for n in (1, 2) for i in range(1, 3)]
TARIFAS = [("doble", 450, 550, 650), ("triple", 600, 720, 850), ("suite", 950, 1150, 1300)]
TEMPS = [("Semana Santa", "alta", datetime.date(2027, 3, 21), datetime.date(2027, 3, 28)), ("Fin de año", "feriado", datetime.date(2026, 12, 24), datetime.date(2027, 1, 1))]

def cab(ws, cols):
    for j, (t, ancho, ayuda) in enumerate(cols, 1):
        c = ws.cell(row=1, column=j, value=t); c.font = CAB; c.fill = FCAB; c.alignment = Alignment(vertical="center")
        c.comment = Comment(ayuda, "NEXA"); ws.column_dimensions[c.column_letter].width = ancho
    ws.row_dimensions[1].height = 22; ws.freeze_panes = "A2"

def filas(ws, datos, formatos=None):
    for i, f in enumerate(datos, 2):
        for j, v in enumerate(f, 1):
            c = ws.cell(row=i, column=j, value=v); c.fill = FEJ; c.border = BORDE
            if formatos and formatos.get(j): c.number_format = formatos[j]

def dv(ws, rango, **k):
    d = DataValidation(allow_blank=True, showErrorMessage=True, errorTitle="Valor no válido", **k); ws.add_data_validation(d); d.add(rango)

wb = Workbook()
ins = wb.active; ins.title = "Instrucciones"
texto = [
    ("Plantilla de alta de hotel · NEXA Hotel", True),
    ("Para el creador de NEXA: llena una plantilla por hotel y súbela en Administrar apps → Hotel → Importar Excel.", False),
    ("", False),
    ("Cómo llenarla", True),
    ("1. Hotel: datos generales y políticas (una sola fila de valores, columna B).", False),
    ("2. Módulos: edificios, torres o alas, con cuántos niveles tiene cada uno.", False),
    ("3. Tipos: tipos de habitación con su código corto (minúsculas, sin espacios), capacidad y precio base por noche.", False),
    ("4. Habitaciones: una fila por habitación. Módulo y Tipo deben existir en sus hojas; el nivel no puede pasar los niveles del módulo.", False),
    ("5. Tarifas (opcional): precio por noche en temporada baja, alta y feriados. Si la dejas vacía se usa el precio base.", False),
    ("6. Temporadas (opcional): fechas de temporada alta y feriados. No pueden traslaparse.", False),
    ("", False),
    ("Reglas", True),
    ("• Las filas grises son EJEMPLOS: bórralas o reemplázalas por los datos reales.", False),
    ("• Los precios incluyen impuestos. Los porcentajes van como número (12 = 12 %).", False),
    ("• Antes de guardar, NEXA muestra un resumen y los errores fila por fila. Si hay un error no se guarda nada.", False),
    ("• Importar crea solo la estructura (hotel, módulos, tipos, habitaciones, tarifas, temporadas y política). No incluye huéspedes ni reservas.", False),
    ("• Si el hotel ya existe con ese nombre en la empresa, la importación se detiene: no se mezcla ni se sobrescribe.", False),
]
for i, (t, b) in enumerate(texto, 1):
    c = ins.cell(row=i, column=1, value=t); c.font = Font(bold=b, size=14 if i == 1 else 11, color=AZUL if i == 1 else TINTA)
ins.column_dimensions["A"].width = 120

h = wb.create_sheet("Hotel")
h.column_dimensions["A"].width = 34; h.column_dimensions["B"].width = 46; h.column_dimensions["C"].width = 60
for j, t in enumerate(("Dato", "Valor", "Ayuda"), 1):
    c = h.cell(row=1, column=j, value=t); c.font = CAB; c.fill = FCAB
CAMPOS = [
    ("Nombre del hotel", "Hotel Ejemplo", "Obligatorio. 1 a 120 caracteres. Único dentro de la empresa."),
    ("Dirección", "6a. avenida 10-20, zona 1, Ciudad de Guatemala", "Opcional. Hasta 300 caracteres."),
    ("Zona horaria", "America/Guatemala", "Zona horaria del hotel (por omisión America/Guatemala)."),
    ("Hora de check-in", "15:00", "Formato HH:MM (24 h)."),
    ("Hora de check-out", "12:00", "Formato HH:MM (24 h)."),
    ("IVA (%)", 12, "0 a 50."),
    ("Impuesto de turismo (%)", 10, "0 a 50."),
    ("Anticipo sugerido (%)", 30, "0 a 100."),
    ("Recargo fin de semana (%)", 0, "0 a 100. Aplica a las noches de viernes y sábado."),
    ("Estadía larga desde (noches)", 7, "2 a 60."),
    ("Descuento estadía larga (%)", 0, "0 a 80."),
    ("Cancelación sin cargo hasta (horas antes)", 48, "0 a 720."),
    ("Texto de política de cancelación", "Sin cargo hasta 48 horas antes de la llegada; después se retiene el anticipo.", "Opcional. Hasta 500 caracteres."),
]
for i, (k, v, a) in enumerate(CAMPOS, 2):
    h.cell(row=i, column=1, value=k).font = Font(bold=True)
    c = h.cell(row=i, column=2, value=v); c.fill = FEJ
    h.cell(row=i, column=3, value=a).font = Font(color="6E6E73")
dv(h, "B7:B8", type="decimal", operator="between", formula1="0", formula2="50", error="Entre 0 y 50.")
dv(h, "B9:B10", type="decimal", operator="between", formula1="0", formula2="100", error="Entre 0 y 100.")
dv(h, "B11", type="whole", operator="between", formula1="2", formula2="60", error="Entre 2 y 60 noches.")
dv(h, "B12", type="decimal", operator="between", formula1="0", formula2="80", error="Entre 0 y 80.")
dv(h, "B13", type="whole", operator="between", formula1="0", formula2="720", error="Entre 0 y 720 horas.")

m = wb.create_sheet("Modulos"); cab(m, [("Módulo", 28, "Nombre del edificio, torre o ala. Único en el hotel."), ("Niveles", 12, "Cuántos niveles (pisos) tiene: 1 a 200.")]); filas(m, MODULOS)
dv(m, "B2:B500", type="whole", operator="between", formula1="1", formula2="200", error="Entre 1 y 200 niveles.")

t = wb.create_sheet("Tipos"); cab(t, [("Código", 16, "Minúsculas, números o _ (sin espacios). Ej.: doble, suite_vip."), ("Nombre", 26, "Como lo verá recepción."), ("Capacidad", 12, "Personas: 1 a 20."), ("Precio base", 14, "Precio por noche con impuestos (Q).")]); filas(t, TIPOS, {4: '"Q"#,##0.00'})
dv(t, "C2:C500", type="whole", operator="between", formula1="1", formula2="20", error="Entre 1 y 20 personas.")
dv(t, "D2:D500", type="decimal", operator="between", formula1="0", formula2="999999", error="Precio entre 0 y 999,999.")

hb = wb.create_sheet("Habitaciones"); cab(hb, [("Código", 14, "Número o código de la habitación (1 a 20 caracteres). Único en el hotel."), ("Módulo", 22, "Debe existir en la hoja Módulos."), ("Nivel", 10, "1 hasta los niveles del módulo."), ("Tipo", 16, "Código de la hoja Tipos."), ("Notas", 36, "Opcional.")]); filas(hb, HABS)
dv(hb, "B2:B5000", type="list", formula1="=Modulos!$A$2:$A$500", error="Elige un módulo de la hoja Módulos.")
dv(hb, "D2:D5000", type="list", formula1="=Tipos!$A$2:$A$500", error="Elige un código de la hoja Tipos.")
dv(hb, "C2:C5000", type="whole", operator="between", formula1="-5", formula2="200", error="Nivel no válido.")

tf = wb.create_sheet("Tarifas"); cab(tf, [("Tipo", 16, "Código de la hoja Tipos."), ("Baja", 12, "Precio por noche en temporada baja."), ("Alta", 12, "Precio por noche en temporada alta."), ("Feriado", 12, "Precio por noche en feriados.")]); filas(tf, TARIFAS, {2: '"Q"#,##0.00', 3: '"Q"#,##0.00', 4: '"Q"#,##0.00'})
dv(tf, "A2:A500", type="list", formula1="=Tipos!$A$2:$A$500", error="Elige un código de la hoja Tipos.")
dv(tf, "B2:D500", type="decimal", operator="between", formula1="0", formula2="999999", error="Precio entre 0 y 999,999.")

tp = wb.create_sheet("Temporadas"); cab(tp, [("Nombre", 24, "Ej.: Semana Santa."), ("Tipo", 12, "alta o feriado."), ("Desde", 14, "Fecha de la primera noche."), ("Hasta", 14, "Fecha de la última noche (máximo 365 días).")]); filas(tp, TEMPS, {3: "dd/mm/yyyy", 4: "dd/mm/yyyy"})
dv(tp, "B2:B500", type="list", formula1='"alta,feriado"', error="Escribe alta o feriado.")
dv(tp, "C2:D500", type="date", operator="greaterThan", formula1="DATE(2020,1,1)", error="Fecha no válida.")

wb.properties.title = "Plantilla de alta de hotel · NEXA Hotel"; wb.properties.creator = "NEXA"
salida = R / "plantilla_hotel.xlsx"; wb.save(salida); import shutil; shutil.copy(salida, R.parents[1] / "nexa/plantillas/plantilla_hotel.xlsx"); print("generado", salida, "y nexa/plantillas/plantilla_hotel.xlsx")
