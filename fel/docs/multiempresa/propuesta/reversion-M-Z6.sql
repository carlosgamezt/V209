-- Reversión de M-Z6: el emisor vuelve a no revisar ni reenviar por correo (lo suyo de antes). Solo filas del rol emisor; las personas con permisos_extra no se tocan.
delete from public.rol_permisos where rol = 'emisor' and permiso in ('borradores.revisar', 'correos.reenviar');
