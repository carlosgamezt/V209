// Ambiente REAL del certificador de este despliegue (lo informa el servidor en /api/digifact/estado; main.js lo guarda en globalThis.__felAmbienteDigifact).
// En PRODUCCIÓN los textos de la pantalla no dicen «TEST» ni «pruebas»: `tAmb(textoDePruebas, textoDeProduccion)`.
export const enProduccion = () => globalThis.__felAmbienteDigifact === "PRODUCCION";
export const tAmb = (prueba, real) => (enProduccion() ? real : prueba);
