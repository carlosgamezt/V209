// Entrada desde NEXA CORE (FEL como módulo remoto, solo con Supabase Auth): CORE entrega al navegador un PASE de un solo uso y el VERIFICADOR secreto del propio navegador, que llegan en el FRAGMENTO de la dirección
// (`#/core?p=<pase>&v=<verificador>`: el fragmento no viaja al servidor ni queda en registros). Aquí se leen, se QUITAN de la barra de direcciones y del historial en cuanto se leen, y se presentan al servidor de FEL, que los canjea con CORE.
// Este código nunca recibe tokens: si el pase vale, el servidor deja las cookies HttpOnly de la sesión (las mismas del inicio de sesión) y la persona entra SIN contraseña.
import { h, boton, poner } from "/app/js/ui.js";
import { llamar } from "./api.js";

export async function pantallaPaseCore(raiz, params, alEntrar, alLogin) {
  const pase = params.get("p") ?? "", verificador = params.get("v") ?? "";
  history.replaceState(null, "", "#/");   // ni el pase ni el verificador se quedan en la barra de direcciones ni en el historial
  const estado = h("p", { class: "mut", role: "status", id: "core-estado" }, "Comprobando tu acceso desde NEXA…");
  const volver = boton("Entrar con mi correo", { tipo: "sec", id: "core-volver", onclick: () => alLogin() }); volver.hidden = true;
  poner(raiz, h("section", { class: "pantalla", id: "core-pase", style: "max-width:520px;margin:12vh auto;padding:24px" }, h("h1", { class: "card-t" }, "NEXA FEL"), estado, volver));
  if (pase.length < 16 || verificador.length < 8) { estado.className = "err"; estado.setAttribute("role", "alert"); estado.textContent = "El enlace de NEXA no es válido. Vuelve a abrir NEXA FEL desde NEXA."; volver.hidden = false; return; }
  try { await llamar("POST", "/api/core/pase", { pase, verificador }); await alEntrar(); }
  catch (e) { estado.className = "err"; estado.setAttribute("role", "alert"); estado.textContent = e?.message || "No se pudo abrir la sesión desde NEXA."; volver.hidden = false; }
}
