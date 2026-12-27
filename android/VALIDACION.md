# Validación de VesMove en Android

Con JDK 25, la plataforma Android 37.0 y Build Tools 36.0.0 instalados, ejecuta desde la carpeta `android`

```sh
bash gradlew -Pvesmove.local=true :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
```

En Windows usa `gradlew.bat`. El APK se genera en `app/build/outputs/apk/debug/app-debug.apk`. Para habilitar la prueba de integración entre clientes, arranca la API con una base de pruebas, define `VESMOVE_TEST_URL=http://127.0.0.1:8765` y agrega `--rerun-tasks`. Esa prueba crea dos cuentas y comprueba el aislamiento de los historiales.

## Conexión

En la carpeta que contiene ambos proyectos, ejecuta `python iniciar.py --android` con un emulador o teléfono conectado mediante USB. Comprueba `adb reverse --list`. El APK de depuración local usa la dirección `http://127.0.0.1:8765`. Para comprobar el servicio en el navegador, abre esa dirección en la computadora.

El APK de depuración predeterminado se llama VesMove 2.1 y conecta con https://vesmove-ecosistema.onrender.com. Se instala junto al APK local con el identificador com.example.vesmove.online.v21. Para usar la red local por USB, compila con -Pvesmove.local=true. Puedes pasar las siguientes propiedades a Gradle al generar el APK.

| Propiedad | Uso |
| --- | --- |
| `-Pvesmove.local=true` | Conexión local por USB en depuración. Tiene prioridad sobre la URL de tráfico. |
| `-Pvesmove.trafficUrl=https://tu-servidor.example` | API compartida de cuentas, historial, rutas y simulación. |
| `-Pvesmove.osrmUrl=https://tu-osrm.example` | Respaldo para calcular rutas ordinarias directamente con OSRM. |

Las dos propiedades de URL aceptan HTTPS sin credenciales, parámetros ni fragmentos. No incluyas secretos. El mapa de Villa El Salvador y los índices locales están en el APK. La navegación usa ubicación de Google Play con una alternativa del sistema Android. Calcular un recorrido requiere una conexión al servicio de rutas.

## Pruebas de aceptación

Usa Android 8 o posterior. Para las pruebas de GPS utiliza ubicaciones simuladas o un dispositivo detenido.

1. Sin sesión, intenta entrar al simulador desde la cabecera y desde la demostración. Comprueba que se pide iniciar sesión y que cancelar devuelve al mapa.
2. Registra una cuenta en la web. En Android inicia sesión con el mismo correo. Completa la demostración de Pastor Sevilla a velocidad ×60 y actualiza el panel **Simuladas** en la web. La entrada debe aparecer una sola vez y llevar la etiqueta Android.
3. Confirma un recorrido GPS en la web. Comprueba en **Historial → Realizadas** del teléfono que figura la etiqueta Web. Reutiliza sus puntos y comprueba que detener y descartar no crea otra entrada.
4. Cierra sesión. Prueba otra cuenta y comprueba que ambos paneles están vacíos. Al volver al primer correo, comprueba que los recorridos continúan allí. Elimina una entrada y actualiza el historial en el otro dispositivo.
5. Concede solo ubicación aproximada. Verifica que se explica el requisito de precisión y que se permite calcular la ruta con un origen manual.
6. Elige un destino, borra el texto y pulsa Cómo llegar. Debe pedir otro destino. Al editar el origen debe conservar el destino. Cambia un punto mientras se calcula una ruta y comprueba que solo se presenta el resultado vigente.
7. En el simulador configura un horario, añade semáforos y comienza un recorrido. Prueba pausar, reanudar y girar la pantalla. Cambiar el destino debe borrar el vehículo y la ruta en curso.
8. Desconecta la red después de iniciar la reproducción y termina el recorrido. Vuelve a conectar el teléfono y abre el historial de esa cuenta. Comprueba que se sincroniza una sola vez.

La sesión en memoria conserva el recorrido al rotar. Tras la terminación del proceso Android puede restaurar los puntos y semáforos del estado guardado. Para volver a navegar hay que calcular de nuevo la ruta.


## Prueba de tráfico mixto

En Navegación elige dos puntos de Villa El Salvador. Revisa la duración y las proporciones en Ruta encontrada. Si una fuente carece de cobertura, su porcentaje se omite. Una línea continua en color indica Mapbox y una discontinua indica un perfil horario. Los tramos sin datos se ven grises. Cambia el tema, gira la pantalla y recalcula. Comprueba que los colores sigan la ruta nueva y desaparezcan al quitarla. Al simular deben conservarse los controles de reproducción y los semáforos.
