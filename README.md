# VesMove 2.2 · Web y Android

[Inicio](https://vesmove-ecosistema.onrender.com/#inicio) · [Mapa](https://vesmove-ecosistema.onrender.com/#mapa) · [Configuración de Supabase](SUPABASE.md)

La portada React y la aplicación nativa de Android comparten la API de FastAPI. En el teléfono se abre primero el mapa. En ambos clientes hay cinco apartados.

| Apartado | Cómo usarlo |
| --- | --- |
| Mapa | Busca un distrito, una dirección o un lugar de Lima. En Android pulsa **Explorar distritos** para ver el contorno y elegir cómo llegar. |
| Navegación | Elige origen y destino, revisa la duración estimada y activa el GPS para iniciar el recorrido. |
| Simulador | Prueba Pastor Sevilla o dos puntos. Cambia el día y la hora, coloca vehículos y semáforos y controla la reproducción. A ×100 se ven 100 segundos simulados en un segundo de reproducción. |
| Historial | Consulta por separado los viajes realizados y las simulaciones completadas con tu cuenta. |
| Perfil | Cambia el tema del mapa y gestiona tu sesión. El modo automático usa el mapa claro desde las 06:00 hasta las 19:00 de Lima. |

## Código y publicación

- `frontend` contiene la página principal basada en la versión de Vite. Para desarrollarla, inicia la API en el puerto 8765 y ejecuta `npm ci` y `npm run dev` desde esa carpeta. Abre `http://localhost:5173/#inicio`.
- `npm run build` genera la web en `cloud/site`. Publica esa carpeta junto con las fuentes para que Render sirva directamente el resultado. Revisa los cambios antes de subirlos. Toda variable VITE se considera pública.
- `cloud/server` y `cloud/engines` contienen la API y los cálculos. La carpeta histórica `cloud/web` conserva los catálogos y la versión previa. El sitio prioritario es `cloud/site`.
- `android` contiene el proyecto Kotlin para Android Studio. La compilación de prueba en línea se instala con el nombre VesMove 2.2. Conserva el identificador de la versión 2.1 para permitir su actualización con la misma firma. Las cuentas y los viajes ya sincronizados están asociados al servidor.
- Excluye de Git las contraseñas, claves privadas, archivos de entorno, APK, firmas, sesiones y bases locales.

## Acceso compartido

Para entrar por correo, confirma el enlace que llega a tu bandeja y vuelve a iniciar sesión. Para Google desde Android, abre el navegador desde la aplicación, elige tu cuenta, pulsa **Generar código para Android** e introduce el código en la app. Es válido durante dos minutos y se consume al utilizarlo. En la recuperación de contraseña abre el correo en el mismo navegador que usaste para solicitarlo.

Al crear una cuenta o intentar acceder con correo pendiente se solicita un enlace de confirmación. El plazo entre solicitudes para una dirección es de 60 segundos en ambos clientes. El enlace comprueba el correo sin iniciar una sesión automática. Google requiere un correo verificado por el propio proveedor y evita un segundo mensaje. Las cuentas antiguas con contraseña local deberán volver a iniciar sesión y demostrar que tienen acceso al correo. Al vincular por primera vez una identidad de Supabase verificada con el mismo correo, se conservan el identificador y los viajes. Se retira la contraseña anterior y se cierran las sesiones anteriores. A partir de ahí se usa el acceso de Supabase o la recuperación por correo.

## Los 43 distritos de Lima

Android y la web leen el catálogo de `cloud/data/catalog`. Conserva esa carpeta al compilar Android. El archivo `FUENTES-LIMA.txt` recoge la procedencia y las licencias. El catálogo incluye los contornos simplificados y puntos de referencia de la provincia de Lima. No incluye los distritos del Callao como parte de esos 43. Para una ubicación exacta busca la dirección con el distrito o marca el punto. Se reconocen abreviaturas como SJL, SJM, VES, SMP y VMT, además de Surco, Pueblo Libre, Chosica y Cercado de Lima.

En Android abre **Mapa → Explorar distritos** y selecciona un nombre. Para crear una ruta, pulsa **Cómo llegar al distrito**. En **Navegación** y **Simulador** puedes usar la misma búsqueda para ambos extremos. En la web abre **Herramientas del mapa**, selecciona un distrito y pulsa **Cómo llegar**. El acceso rápido a Pastor Sevilla sigue disponible.

El catálogo de distritos se puede consultar sin descargar datos en Android. Las calles de Lima se cargan con conexión a internet al mover el mapa. Android mantiene las capas locales de Villa El Salvador a partir del zoom 13. El fondo usa OpenStreetMap. Respeta las [condiciones del servidor de mapas](https://operations.osmfoundation.org/policies/tiles/) y dimensiona un proveedor adecuado antes de una distribución masiva.

## Tráfico y alcance

En **Navegación**, pulsa **Salir ahora** para actualizar el día y la hora de Lima. Al elegir otra hora, el cálculo usa los perfiles estimados. Las rutas se ordenan por tiempo final y cualquier cambio de alternativa actualiza las líneas y el desglose de cobertura por distancia.

| Marca en la ruta | Significado |
| --- | --- |
| Continua en color | Congestión disponible en Mapbox Directions. Un cero indica tráfico libre. |
| Discontinua en color | Estimación sintética de VesMove según el día y la franja de media hora. |
| Gris | Falta una observación y una coincidencia local fiable. Se conserva el tiempo del enrutador. |

El verde indica tráfico fluido, el naranja moderado, el rojo lento y el granate muy lento. El violeta identifica las alternativas en la web. La capa de calles del simulador sigue limitada al corredor de 300 m de la avenida Mariano Pastor Sevilla y utiliza únicamente perfiles simulados.

Para salidas actuales se solicita una sola respuesta a Mapbox con distancias, duraciones y congestión por segmento. Cuando falta el nivel de congestión, el servidor busca una vía local a un máximo de 12 m del punto medio, comprobando el sentido y descartando coincidencias ambiguas. En toda Villa El Salvador se consultan los perfiles horarios bajo demanda. Se conserva el tiempo de cada tramo cubierto. En un hueco con perfil solo se añade la diferencia positiva entre el tiempo estimado local y la duración de ese tramo en el proveedor. Así se conservan las maniobras y se evita sumar la misma demora dos veces. Es un modelo experimental conservador que puede sobreestimar los tiempos. Si no hay cobertura de Mapbox en ninguna alternativa, falta el token o hay un fallo de red, se usa OSRM con estimaciones horarias locales.

En `POST /routes/optimize`, omite `dia` y `hora` para salir ahora. Cada ruta incluye `tramos_trafico` con índices de vértices `desde` y `hasta` inclusivos, `fuente` y `estado`. Los porcentajes de distancia se llaman `cobertura_mapbox_pct`, `cobertura_horaria_pct` y `sin_datos_pct`. Para el origen del cálculo consulta `rutas[i].fuente_trafico`. El campo global anterior se mantiene para los clientes 2.0. En `/health` los indicadores de tráfico describen la configuración. La cobertura efectiva depende de cada consulta. La clave `VESMOVE_MAPBOX_TOKEN` se configura solo en el servidor.

El tiempo sirve para comparar las alternativas disponibles. Depende de la cobertura, los mapas y el GPS. Para uso masivo revisa los límites de Render, Mapbox, OSRM, las teselas de OpenStreetMap y el correo de Supabase. Antes de una distribución general valida la app en dispositivos y haz pruebas de carga.

## Probar los dos clientes en una computadora

Usa Python 3.12 y Android SDK Platform Tools. Para la primera instalación necesitas conexión a Internet. El servidor local escucha solo en la propia computadora.

1. Descomprime el paquete. Abre una terminal en la carpeta que contiene `iniciar.py`.
2. Para la web sola, ejecuta `python iniciar.py` y abre **http://127.0.0.1:8765** en un navegador con WebGL. En macOS o Linux puedes usar `python3` y en Windows `py -3.12`.
3. Para añadir Android, conecta un dispositivo Android 8 o posterior con depuración USB autorizada o inicia un emulador. Con un único dispositivo en `adb devices`, ejecuta `python iniciar.py --android` en lugar del paso anterior. Si el servidor ya está activo, basta con ejecutar `adb reverse tcp:8765 tcp:8765` en otra terminal.
4. Si descargas el código de GitHub, primero compila la versión local como se indica más abajo. Instala el APK de prueba con `adb install -r VesMove-local.apk` en una segunda terminal abierta en la carpeta descomprimida. También puedes compilar el código como se indica más abajo. El APK local depende de la conexión USB o el emulador y del servidor de la computadora. Repite el comando de redirección si desconectas el teléfono.
5. Registra un correo en la web y usa **Iniciar sesión** con el mismo correo en Android. En desarrollo sin Supabase Auth, el registro local crea la cuenta y abre la sesión. Una segunda cuenta debe tener un historial vacío.

El lanzador crea un entorno aislado en `cloud/.venv`. Para actualizar las dependencias usa `python iniciar.py --actualizar`. Para detener el servicio pulsa Ctrl+C. La base permanece en `cloud/data/storage/vesmove.sqlite3`. En caso de conflicto con la firma de un APK anterior, usa la misma clave que lo firmó o un dispositivo de prueba distinto. Desinstalar una app elimina sus datos locales.

## Recorridos y privacidad

- El mapa y la búsqueda están disponibles sin cuenta. Para iniciar la navegación con historial o entrar al simulador, incluida la demostración de Pastor Sevilla, se necesita una sesión válida.
- En **Rutas**, elige tu ubicación como origen, calcula la ruta e inicia la navegación. Al llegar al destino se guarda en **Historial → Realizadas**. Cambiar los puntos antes de la llegada interrumpe el viaje.
- En **Simulador**, elige día y hora, marca puntos o abre la demostración. En Android entra en **Mapa → Configurar horario** para cambiar el perfil. Puedes añadir semáforos, pausar y acelerar. Solo una reproducción que llega al final se registra en **Historial → Simuladas**. Se guarda el tiempo virtual.
- El historial incluye origen, destino, distancia de la ruta calculada, duración, fecha y plataforma. No guarda un rastreo continuo del GPS. Se pueden reutilizar los puntos y eliminar entradas. Los cambios se ven al volver a abrir el panel o pulsar su botón de actualización. Al cerrar sesión en la web se limpian los paneles de las demás pestañas del mismo navegador.
- Si la red falla al guardar, Android conserva el recorrido cifrado y vuelve a intentar el envío al abrir el historial de esa cuenta. En la web, mantén abierta la pestaña hasta que el servidor confirme el guardado. Ante un fallo de red la web vuelve a intentar el envío una vez con el mismo identificador.
- Los perfiles horarios y ciclos son experimentales. El tráfico y los tiempos son estimaciones. El grafo de simulación sin conexión y los perfiles sintéticos se limitan a Villa El Salvador. El resto de Lima usa la duración del proveedor donde falten datos de tráfico. Los puntos de la ruta se envían a Mapbox u OSRM. Las búsquedas externas pueden consultar Photon o el geocodificador del dispositivo. Si este servicio falla, el simulador puede usar los tramos dirigidos de la propia API y marca el resultado como **mapa local**. Ambos puntos deben estar a 100 m o menos de un nodo y debe existir una conexión. Esta alternativa omite las restricciones de giro y solo se utiliza para simular. La navegación GPS necesita un proveedor de rutas disponible. El GPS y la conectividad pueden variar. Haz las pruebas en un lugar seguro.

## Publicar en un servidor propio

Para utilizar el teléfono sin USB, despliega `cloud` con HTTPS y almacenamiento duradero y compila Android con esa dirección. La web utiliza automáticamente el origen que la sirve.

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

En Windows usa `gradlew.bat`. El resultado se genera en `app/build/outputs/apk/debug/app-debug.apk`. Usa el primer comando para el APK local y el segundo para un servidor HTTPS que ya tenga esta versión de la API. El APK de depuración no es una versión firmada para distribución en tiendas. En depuración se utiliza el servidor de Render por defecto y la aplicación se llama VesMove 2.2. Para usar USB, compila con -Pvesmove.local=true. La opción local solo se aplica a depuración. Las configuraciones de producción deben usar HTTPS. Para producción configura explícitamente `vesmove.trafficUrl` o actualiza el servicio histórico de Render.

## Contrato y pruebas

FastAPI documenta los cuerpos en `/docs`. Las solicitudes que modifican datos usan JSON. El navegador usa una cookie HttpOnly con SameSite estricto. Android indica `X-VesMove-Client: android` al autenticarse y usa `Authorization: Bearer …` después. Las sesiones vencen a los 30 días. Cada dispositivo cierra su propia sesión. Las contraseñas locales usan Argon2id. Cuando Supabase Auth está activo, gestiona la verificación, el acceso externo y la recuperación. Puedes cerrar todas las sesiones de VesMove desde Perfil.

| Operación | Endpoint |
| --- | --- |
| Cuenta | POST /auth/register, POST /auth/login, GET /auth/session, POST /auth/logout |
| Verificar y vincular | POST /auth/exchange, POST /auth/resend, POST /auth/mobile-code, POST /auth/mobile, POST /auth/logout-all |
| Buscar | GET /places, GET /mapa/catalogo |
| Calcular ruta | POST /routes/optimize |
| Simulador con sesión | GET /simulation/status, POST /simulation/select, GET /traffic-map, POST /simulation/trip |
| Registrar viaje una sola vez por cuenta e identificador | POST /history |
| Consultar historial con paginación | GET /history?kind=real o GET /history?kind=simulated |
| Borrar un viaje propio | DELETE /history/{id} |

Desde `cloud`, en un entorno de pruebas, instala `requirements-test.txt` y ejecuta `python -m pytest -q`. El archivo `tests/browser_flow.py` usa Playwright y requiere un servidor de prueba en el puerto 8765, Chromium y las fuentes web ya compiladas. Usa `python -m playwright install chromium` o indica la ruta del ejecutable en `CHROMIUM`. Para activar la prueba cruzada Kotlin, define `VESMOVE_TEST_URL=http://127.0.0.1:8765` y ejecuta las pruebas de Gradle con `--rerun-tasks`. Usa una base desechable distinta para estas pruebas porque crean cuentas y recorridos.

La cartografía y los índices se basan en datos © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL. Las fuentes, los iconos y MapLibre tienen sus licencias en `cloud/web/vendor` y `cloud/web/map`. Puedes regenerar la cartografía compartida con `python tools/district.py` desde `cloud`.
