# Crear el cliente OAuth de Google de un entorno

ADR-0027 deja el cliente OAuth y su pantalla de consentimiento como excepción a «nada creado a mano», con este procedimiento escrito. **Un cliente por entorno** (`dev` y `prod`): `dev` nunca acepta la cuenta que da acceso a `prod`. Atlas usa la vía c: la Lambda es el cliente, canjea el código por el ID token y lo verifica; la web nunca ve el token (`docs/api.md` §3).

**Dos reglas:** nada de esto va al repositorio (ni el identificador del cliente, ni el secreto, ni el subdominio, ni capturas), y el secreto no se le pasa a nadie, tampoco a un asistente. El subdominio de cada entorno está en su `terraform.tfvars`, fuera del repositorio.

**Qué se ha comprobado:** la regla de los seis meses, en la política oficial de Google (<https://developers.google.com/identity/protocols/oauth2/policies>). **Qué no:** los nombres exactos de los menús de la consola de Google Cloud, que cambian; este procedimiento no se ha ejecutado contra ella. Si un menú no coincide, busca el más parecido.

## Antes

- Una cuenta de Google con la [verificación en dos pasos](google-2-step-verification.md) activada: es la que irá a la lista permitida.
- El subdominio del entorno decidido (el de su `terraform.tfvars`). El cliente se puede crear antes de desplegar; **no se puede probar el inicio de sesión hasta que la distribución del entorno esté activa** (`dev` la tiene apagada hasta que un despliegue la enciende).

## Pasos

1. En la consola de Google Cloud (<https://console.cloud.google.com>), crea o elige un proyecto para Atlas. Sirve el mismo para los dos entornos si quieres, con dos clientes.
2. **Pantalla de consentimiento** (*Google Auth Platform*, antes «Pantalla de consentimiento de OAuth»): tipo de usuario **externo**, nombre de la aplicación y correo de contacto a tu gusto. Ámbitos: solo `openid` y `email`, que no son sensibles y no piden verificación. Publícala **en producción**: en modo de prueba solo entran las cuentas que añadas como usuarios de prueba.
3. **Clientes** (antes «Credenciales» → «Crear credenciales» → «ID de cliente de OAuth»): tipo **Aplicación web**, con un nombre que diga el entorno (`atlas-dev`, `atlas-prod`).
4. **Orígenes de JavaScript autorizados:** ninguno. El intercambio lo hace la Lambda, no el navegador.
5. **URI de redireccionamiento autorizados:** exactamente uno, `https://<subdominio del entorno>/api/auth/callback`. Es la ruta de `docs/api.md` §3; un carácter distinto y Google rechaza la vuelta con `redirect_uri_mismatch`.
6. Crea el cliente. Google muestra el **identificador** y el **secreto**. Déjalos en el portapapeles o en una pestaña, no en un fichero.
7. Guárdalos en SSM con [`atlas admin secrets`](atlas-admin-secrets.md) del entorno: `auth/google-client-id` y `auth/google-client-secret`. El identificador es el que la API compara con el `aud` del ID token, así que **el de `dev` y el de `prod` no se mezclan**.
8. Cierra la pestaña de Google. El secreto solo se ve entero al crearlo; si se pierde, se crea uno nuevo en el mismo cliente y se rota con el paso 7.

## Comprobarlo

Con la distribución del entorno activa, abre su subdominio, entra con tu cuenta de Google y comprueba que la web te deja pasar. Si ves la página de acceso denegado, el cliente funciona y falta tu `{sub, email}` en `auth/allow-list`; si ves `redirect_uri_mismatch`, revisa el paso 5.

## Google borra el cliente que no se usa

Google se reserva borrar un cliente sin intercambios de token ni cambios de configuración durante **seis meses** (ADR-0027). El correo mensual de Atlas dice cuántos días lleva sin iniciarse sesión y avisa antes (`scheduled-warnings.md`): entra en la web antes de la fecha que diga.

Si el cliente se borró de todos modos: la consola permite restaurarlo durante unos 30 días (según la política de Google; no probado aquí). Pasado ese plazo, repite los pasos 3 a 7: es un cliente nuevo, con identificador y secreto nuevos, y no hay que reconstruir la web.
