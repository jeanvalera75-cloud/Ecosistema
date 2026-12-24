# VesMove · Web y Android

La web y la aplicación Android usan una API FastAPI compartida. El servidor gestiona las cuentas, las sesiones, los horarios y el historial. Se puede configurar con [Supabase PostgreSQL](SUPABASE.md) o probar en local con SQLite. El tráfico simulado se calcula con los datos incluidos en cloud.

## Empezar

El repositorio contiene las fuentes y las pruebas. El APK local y las capturas pertenecen al paquete de prueba original. Para instalar en el teléfono desde este repositorio, compila primero el APK según el apartado Compilar Android. Para configurar el servidor público, sigue [SUPABASE.md](SUPABASE.md).

## Probar los dos clientes en una computadora

Usa Python 3.12 y Android SDK Platform Tools. Para la primera instalación necesitas conexión a Internet. El servidor local escucha solo en la propia computadora.

1. Descomprime el paquete. Abre una terminal en la carpeta que contiene `iniciar.py`.
2. Para la web sola, ejecuta `python iniciar.py` y abre **http://127.0.0.1:8765** en un navegador con WebGL. En macOS o Linux puedes usar `python3` y en Windows `py -3.12`.
3. Para añadir Android, conecta un dispositivo Android 8 o posterior con depuración USB autorizada o inicia un emulador. Con un único dispositivo en `adb devices`, ejecuta `python iniciar.py --android` en lugar del paso anterior. Si el servidor ya está activo, basta con ejecutar `adb reverse tcp:8765 tcp:8765` en otra terminal.
4. Instala el APK de prueba con `adb install -r VesMove-local.apk` en una segunda terminal abierta en la carpeta descomprimida. También puedes compilar el código como se indica más abajo. El APK local depende de la conexión USB o el emulador y del servidor de la computadora. Repite el comando de redirección si desconectas el teléfono.
5. Registra un correo en la web y usa **Iniciar sesión** con el mismo correo en Android. El registro crea la cuenta y abre la sesión. Una segunda cuenta debe tener un historial vacío.

El lanzador crea un entorno aislado en `cloud/.venv`. Para actualizar las dependencias usa `python iniciar.py --actualizar`. Para detener el servicio pulsa Ctrl+C. La base permanece en `cloud/data/storage/vesmove.sqlite3`. En caso de conflicto con la firma de un APK anterior, usa la misma clave que lo firmó o un dispositivo de prueba distinto. Desinstalar una app elimina sus datos locales.

## Recorridos y privacidad

- El mapa, la búsqueda y el cálculo preliminar están disponibles sin cuenta. Para iniciar la navegación con historial o entrar al simulador, incluida la demostración de Pastor Sevilla, se necesita una sesión válida.
- En **Rutas**, elige tu ubicación como origen, calcula la ruta e inicia la navegación. Al llegar al destino se guarda en **Historial → Realizadas**. También puedes finalizar y confirmar que completaste el recorrido. Descartarlo o cambiar los puntos no cuenta como viaje hecho.
- En **Simulador**, elige día y hora, marca puntos o abre la demostración. En Android entra en **Mapa → Configurar horario** para cambiar el perfil. Puedes añadir semáforos, pausar y acelerar. Solo una reproducción que llega al final se registra en **Historial → Simuladas**. Se guarda el tiempo virtual.
- El historial incluye origen, destino, distancia de la ruta calculada, duración, fecha y plataforma. No guarda un rastreo continuo del GPS. Se pueden reutilizar los puntos y eliminar entradas. Los cambios se ven al volver a abrir el panel o pulsar su botón de actualización. Al cerrar sesión en la web se limpian los paneles de las demás pestañas del mismo navegador.
- Si la red falla al guardar, Android conserva el recorrido cifrado y vuelve a intentar el envío al abrir el historial de esa cuenta. En la web, mantén abierta la pestaña hasta que el servidor confirme el guardado. Los envíos web pendientes se conservan en memoria y se reintentan al recuperar la red o abrir el historial.
- Los perfiles horarios y ciclos son experimentales. El tráfico y los tiempos son estimaciones. La cartografía local se limita a Villa El Salvador. Para calcular rutas, los extremos se envían a OSRM. Si este servicio falla, el simulador puede usar los tramos dirigidos de la propia API y marca el resultado como **mapa local**. Ambos puntos deben estar a 100 m o menos de un nodo y debe existir una conexión. Esta alternativa omite las restricciones de giro y solo se utiliza para simular. La navegación GPS necesita OSRM. El GPS y la conectividad pueden variar. Haz las pruebas en un lugar seguro.

## Publicar en un servidor propio

Esta entrega no publica el servicio, no modifica el servidor de Render y no crea recursos de pago. Para utilizar el teléfono sin USB, despliega `cloud` con HTTPS y almacenamiento duradero y compila Android con esa dirección. La web utiliza automáticamente el origen que la sirve.

Desde `cloud`, con un entorno Python activado, instala y arranca el servidor con

```sh
python -m pip install -r requirements-cloud.txt
python -m uvicorn server.main:app --host 0.0.0.0 --port 8765
```

Usa un proxy HTTPS delante de Uvicorn. Configura `VESMOVE_DB_PATH` con la ruta completa del archivo SQLite en un volumen persistente, accesible para el proceso y fuera de `web`. Usa una sola instancia y respalda la base antes de las actualizaciones. La inicialización añade tablas sin eliminar los datos de tráfico existentes. El estado global de simulación antiguo no se asigna a usuarios nuevos.

Para SQLite, el archivo `cloud/render.yaml` es un ejemplo opcional con disco de 1 GB y plan Starter **de pago**. El sistema de archivos efímero de un plan gratuito puede perder las cuentas y rutas al reiniciar. Si el repositorio contiene ambas carpetas y se usa ese Blueprint, establece `rootDir: cloud` en el servicio o publica únicamente la carpeta `cloud`. Comprueba `/health` y `/auth/status` antes de configurar el móvil. El servicio público de demostración de OSRM tiene límites de disponibilidad y uso.

## Compilar Android

Abre `android` en Android Studio. Usa JDK 25, SDK Platform 37.0 y Build Tools 36.0.0. Desde esa carpeta ejecuta

```sh
bash gradlew -Pvesmove.local=true :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
bash gradlew -Pvesmove.trafficUrl=https://tu-servidor.example :app:assembleDebug
```

En Windows usa `gradlew.bat`. El resultado se genera en `app/build/outputs/apk/debug/app-debug.apk`. Usa el primer comando para el APK local y el segundo para un servidor HTTPS que ya tenga esta versión de la API. El APK de depuración no es una versión firmada para distribución en tiendas. En depuración se utiliza el servidor de Render por defecto y la aplicación se llama VesMove Online. Para usar USB, compila con -Pvesmove.local=true. La opción local solo se aplica a depuración. Las configuraciones de producción deben usar HTTPS. Para producción configura explícitamente `vesmove.trafficUrl` o actualiza el servicio histórico de Render.

## Contrato y pruebas

FastAPI documenta los cuerpos en `/docs`. Las solicitudes que modifican datos usan JSON. El navegador usa una cookie HttpOnly con SameSite estricto. Android indica `X-VesMove-Client: android` al autenticarse y usa `Authorization: Bearer …` después. Las sesiones vencen a los 30 días. Cada dispositivo cierra su propia sesión. Se normalizan los correos y se almacenan contraseñas con Argon2id y tokens en forma de resumen. No se envían correos de verificación ni recuperación.

| Operación | Endpoint |
| --- | --- |
| Cuenta | POST /auth/register, POST /auth/login, GET /auth/session, POST /auth/logout |
| Calcular ruta | POST /routes/optimize |
| Simulador con sesión | GET /simulation/status, POST /simulation/select, GET /traffic-map, POST /simulation/trip |
| Registrar viaje una sola vez por cuenta e identificador | POST /history |
| Consultar historial con paginación | GET /history?kind=real o GET /history?kind=simulated |
| Borrar un viaje propio | DELETE /history/{id} |

Desde `cloud`, en un entorno de pruebas, instala `requirements-test.txt` y ejecuta `python -m pytest -q`. El archivo `tests/browser_flow.py` usa Playwright y requiere un servidor de prueba en el puerto 8765, Chromium y acceso a OSRM. Usa `python -m playwright install chromium` o indica la ruta del ejecutable en `CHROMIUM`. Para activar la prueba cruzada Kotlin, define `VESMOVE_TEST_URL=http://127.0.0.1:8765` y ejecuta las pruebas de Gradle con `--rerun-tasks`. Usa una base desechable distinta para estas pruebas porque crean cuentas y recorridos.

La cartografía y los índices se basan en datos © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL. Las fuentes, los iconos y MapLibre tienen sus licencias en `cloud/web/vendor` y `cloud/web/map`. Puedes regenerar la cartografía compartida con `python tools/district.py` desde `cloud`.
