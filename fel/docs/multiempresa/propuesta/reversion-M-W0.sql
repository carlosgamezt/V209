-- Reversión de M-W0: retira api.mi_persona(). (Sin ella, el servidor con FEL_AUTH=supabase no puede identificar a la persona: apagar FEL_AUTH antes.)
drop function if exists api.mi_persona();
