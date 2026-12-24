"""Permite arrancar VesMove desde la raíz sin duplicar los módulos de cloud."""
from pathlib import Path

__path__ = [str(Path(__file__).resolve().parents[1] / "cloud" / __name__)]
