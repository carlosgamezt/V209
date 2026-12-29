# Motor de Digifact de NEXA FEL — COPIA LITERAL (no editar aquí)

Origen: rama `fel-finalizacion-20261129` de este repositorio, commit `3c37db4` (punto de restauración de FEL en TEST `084906d` + documentación), carpeta `fel/proveedores/src/`.
Son los mismos archivos que certifican hoy en Digifact TEST desde NEXA FEL. NEXA Hotel los usa sin cambios: lo propio de Hotel está en `../almacen.ts`, `../entorno.ts` y `../handler.ts`.
Para actualizar: copiar de nuevo desde la rama de FEL, regenerar `SHA256SUMS` y correr `pruebas/hotel/suite_hotel_fel.sh`. La suite comprueba que estos archivos no se modificaron.

## Única diferencia con el origen (v731, 29-dic-2026)
El motor de FEL solo admitía IVA. Para la factura de hospedaje se agregó aquí el impuesto **TURISMO HOSPEDAJE** (código de unidad gravable 1, 10 %), en dos archivos:
- `nuc_gt.ts`: el validador lo admite, comprueba el IVA sin contar el turismo y lo suma en `TotalTaxes`.
- `felgt_servicio.ts`: línea con `turismo` opcional y `desgloseTurismo()`.
Una línea sin `turismo` produce el NUC de siempre, byte a byte (lo usan igual Pisos, POS, Restaurantes y STG). Al volver a copiar desde FEL hay que conservar esto o llevarlo antes a la rama de FEL.
