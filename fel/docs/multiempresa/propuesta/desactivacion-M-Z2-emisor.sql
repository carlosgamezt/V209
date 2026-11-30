-- DESACTIVACIÓN de la excepción del emisor (M-Z2): `psql --single-transaction -v ON_ERROR_STOP=1 -f desactivacion-M-Z2-emisor.sql`. Apaga `auth_emisor_certifica_aal1` y retira `fiscal.certificar` del rol emisor (vuelve a su origen: solo fiscal.ver).
-- Las membresías con permisos_extra no se tocan.
update public.plataforma_parametros set valor = 0 where clave = 'auth_emisor_certifica_aal1';
delete from public.rol_permisos where rol = 'emisor' and permiso = 'fiscal.certificar';
