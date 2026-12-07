-- Reversión del paso 54: retira la función de solo lectura. No toca datos.
drop function if exists public.fel_sys_whatsapp_certificacion(uuid, uuid);
