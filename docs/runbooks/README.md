# Procedimientos (runbooks)

Qué hacer, paso a paso y con las órdenes exactas, en las situaciones que no son el día a día. Cada procedimiento dice qué se ha probado y qué no.

| Procedimiento | Cuándo |
|---|---|
| [Verificación en dos pasos de Google](google-2-step-verification.md) | Antes de entrar en Atlas con tu cuenta de Google, y para revisarla (ADR-0027) |
| [Crear el cliente OAuth de Google de un entorno](google-oauth-client.md) | Antes del primer inicio de sesión en `dev` o `prod`, o si Google borra el cliente por falta de uso (ADR-0027) |
| [Clave de la fuente de precios](price-api-keys.md) | Para sacar y guardar la clave de EODHD (ADR-0031) |
| [Recuperar una cuenta de Google robada](stolen-google-account.md) | Alguien ha entrado en la cuenta de Google con la que entras en Atlas, o lo sospechas: cerrar todas las sesiones desde la web y cinco pasos, en orden (ADR-0037) |
| [Restaurar el libro de la nube](restore-the-ledger.md) | El libro de la nube está mal y quieres volver a una copia buena; también la subida inicial, la prueba anual, la pérdida de la cuenta de AWS y lo que necesita toda orden `atlas admin` (ADR-0032, ADR-0037) |
| [Qué hacer con cada correo de Atlas](scheduled-warnings.md) | Llega un correo de Atlas: qué dice cada aviso y qué hacer; también cómo comprobar un volcado mensual contra su registro (feature 016) |
| [El histórico del BCE en la nube](ecb-history-in-the-cloud.md) | El histórico del BCE de la nube dice algo que no es verdad: restaurar una generación buena o retirar la que miente (ADR-0029; feature 016) |
| [La correspondencia de símbolos y los presupuestos de la nube](cloud-symbols-and-budgets.md) | Cambias la correspondencia de símbolos en la consola, llega el aviso de correspondencias sin contrastar, o quieres cambiar las llamadas diarias de la nube (ADR-0031; feature 016) |
| [El destinatario de los correos y los importes](mail-recipient-and-amounts.md) | Quieres que los correos lleven los euros, o dejen de llevarlos, o que lleguen a otra dirección (ADR-0028, ADR-0034; feature 016) |
| [Crear y rotar los secretos de un entorno](atlas-admin-secrets.md) | Crear o rotar los secretos de un entorno con `atlas admin secrets` (ADR-0034, fila 21; feature 017) |
| [Aplicar el *bootstrap* y activar la CI de `infra/`](bootstrap-and-ci.md) | Primera vez, o cada vez que cambia `infra/bootstrap/` (ADR-0034, filas 5 y 20; feature 017) |
| [El plan de tarifa plana de CloudFront](flat-rate-plan.md) | Suscribir el plan de un entorno con el guion, hasta que el proveedor de Terraform lo traiga (ADR-0028, ADR-0034; feature 017) |
