"""Arranca web y API locales con un solo comando en Windows, macOS o Linux."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import venv


def main():
    parser = argparse.ArgumentParser(description="VesMove · servidor local en el puerto 8765")
    parser.add_argument("--actualizar", action="store_true", help="Reinstala o actualiza dependencias")
    parser.add_argument("--android", action="store_true", help="Conecta el dispositivo por USB mediante adb reverse")
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    cloud = root / "cloud"
    env = cloud / ".venv"
    python = env / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
    if sys.version_info < (3, 10):
        sys.exit("Usa Python 3.12.")
    if not python.exists():
        venv.create(env, with_pip=True)
    if args.actualizar or not (env / ".ready").exists():
        subprocess.run([python, "-m", "pip", "install", "-r", "requirements-cloud.txt"], cwd=cloud, check=True)
        (env / ".ready").touch()
    if args.android:
        adb = shutil.which("adb")
        if adb:
            if subprocess.run([adb, "reverse", "tcp:8765", "tcp:8765"]).returncode:
                print("Comprueba el cable, la autorización de depuración USB y la salida de adb devices.")
        else:
            print("Instala Android Platform Tools y agrega adb al PATH para conectar el APK por USB.")
    print("VesMove en http://127.0.0.1:8765 · Ctrl+C para detener", flush=True)
    try:
        return subprocess.call([python, "-m", "uvicorn", "server.main:app",
                                "--host", "127.0.0.1", "--port", "8765"], cwd=cloud)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
