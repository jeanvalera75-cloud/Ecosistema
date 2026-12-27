# Conectar VesMove con Supabase PostgreSQL

## 1. Crear las tablas
En el proyecto de Supabase abre SQL Editor y ejecuta el contenido de [la migración](cloud/supabase/migrations/202612230001_vesmove.sql) con el propietario de la base. Si ya hay un esquema vesmove de otra aplicación, revísalo antes de ejecutar la migración.

El esquema privado vesmove contiene accounts, sessions, auth_attempts, schedules y trips. FastAPI emite las sesiones de VesMove. Con Auth configurado, los registros nuevos se verifican en Supabase y se vinculan a la tabla privada de cuentas al iniciar sesión con correo confirmado. No expongas el esquema en la API pública de Supabase. La migración no importa cuentas de SQLite. El ZIP de origen no contenía una base con usuarios.

Para comprobar el resultado, ejecuta esta consulta. Debe mostrar cinco tablas con rowsecurity activo.

```sql
select tablename, rowsecurity from pg_tables
where schemaname = 'vesmove' order by tablename;
```

## 2. Configurar el servidor
En Supabase abre Connect y copia la URI de Session pooler, puerto 5432. Completa la contraseña de la base en privado, codificando los caracteres especiales para una URL. Usa la identidad del propietario de las tablas. Guarda la URI solo como secreto del backend. Evita colocarla en GitHub, en el navegador y en el APK.

En el servicio web de Render selecciona la rama main del repositorio Ecosistema. Usa estos valores para un despliegue manual.

| Campo | Valor |
| --- | --- |
| Root Directory | Vacío o cloud |
| Build Command | pip install -r requirements-cloud.txt |
| Start Command | python -m uvicorn server.main:app --host 0.0.0.0 --port $PORT |
| Health Check Path | /health |
| VESMOVE_DATABASE_URL | URI privada de PostgreSQL |
| VESMOVE_REQUIRE_POSTGRES | 1 |
| VESMOVE_AUTH_URL | URL HTTPS pública del proyecto de Supabase |
| VESMOVE_AUTH_PUBLIC_KEY | Clave publicable de Auth con prefijo sb_publishable_ |
| VESMOVE_PUBLIC_URL | Origen HTTPS de la web, por defecto https://vesmove-ecosistema.onrender.com |
| VESMOVE_MAPBOX_TOKEN | Token en el servidor con acceso a Directions, opcional |
| VESMOVE_ADMIN_IDS | Identificadores internos de administradores, separados por comas, opcional |

En **Authentication → URL Configuration** permite la URL de retorno del servicio con barra final. Mantén las demás URL que requieras. Habilita la verificación de correo y el proveedor Google. El navegador solo necesita el dominio público y la clave publicable de Auth. Evita las claves secretas o service_role. Si cambias variables en Render, guarda y despliega la última versión. En producción se bloquea el alta si faltan las variables de verificación y se exige PostgreSQL.

Para comprobar Mapbox, abre una ruta con salida actual. La etiqueta de tráfico actual aparece únicamente si la consulta recibió datos de congestión. La simulación por horario está disponible aunque la variable de Mapbox esté vacía.

El archivo cloud/render.yaml corresponde al modo SQLite con disco de pago. Para PostgreSQL usa la configuración manual anterior. Los perfiles y muestras experimentales de tráfico siguen en SQLite local. Sin disco persistente pueden perderse muestras temporales al reiniciar. Los perfiles se regeneran desde los archivos del repositorio. Si ya usabas SQLite, respalda el archivo antes de cambiar de modo.

## 3. Verificar web y Android
Abre /health en tu dominio. El campo cuentas debe indicar postgresql. El campo sqlite sigue activo para el tráfico. Abre la web en la raíz del mismo dominio, crea una cuenta de prueba y guarda una simulación. En Windows abre la terminal dentro de android y usa tu dirección HTTPS real.

```powershell
.\gradlew.bat -Pvesmove.trafficUrl=https://tu-servicio.onrender.com :app:assembleDebug
```

Instala el APK generado, entra con la misma cuenta y revisa Historial. El APK local del ZIP original sigue dependiendo del emulador o del USB.

Para pruebas locales sin Supabase, deja ambas variables sin definir y usa `python iniciar.py --actualizar` desde la raíz. La prueba opcional de PostgreSQL solo admite una base local desechable y vacía en 127.0.0.1 indicada mediante VESMOVE_TEST_PG.
