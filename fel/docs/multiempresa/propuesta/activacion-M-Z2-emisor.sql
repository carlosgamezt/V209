-- ACTIVACIÓN de la excepción del emisor (M-Z2): decisión del propietario; NO se ejecuta sola. Se ejecuta en UNA transacción: `psql --single-transaction -v ON_ERROR_STOP=1 -f activacion-M-Z2-emisor.sql`.
-- Concede `fiscal.certificar` al rol emisor y enciende `auth_emisor_certifica_aal1`. Efecto: el emisor puede certificar (y declarar el consentimiento TEST del correo) con aal1 y NO está obligado a inscribir TOTP.
-- Nada más cambia: las demás operaciones sensibles siguen exigiendo aal2 real o reforzada de administrador.
do $$ begin if to_regprocedure('public.fel__exigir_nivel(text)') is null then raise exception 'M-Z2 no está aplicada'; end if; end $$;
update public.plataforma_parametros set valor = 1 where clave = 'auth_emisor_certifica_aal1';
insert into public.rol_permisos (rol, permiso) values ('emisor', 'fiscal.certificar') on conflict do nothing;
