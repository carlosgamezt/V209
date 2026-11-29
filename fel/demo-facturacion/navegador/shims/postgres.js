// «postgres» (cliente de PostgreSQL remoto) NO existe en el navegador y no debe usarse: esta variante solo usa PGlite local.
export default function postgres() { throw new Error("Conexion a PostgreSQL remoto no disponible en la demostracion del navegador"); }
