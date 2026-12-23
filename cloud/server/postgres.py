"""Adaptador de las consultas parametrizadas de cuentas e historial de VesMove."""
from dataclasses import dataclass, field

import psycopg
from psycopg.conninfo import conninfo_to_dict


@dataclass(frozen=True)
class Postgres:
    dsn: str = field(repr=False)

    def connect(self):
        options = conninfo_to_dict(self.dsn)
        host = options.get("host", "")
        if not host.startswith("/") and host not in ("localhost", "127.0.0.1", "::1"):
            if options.get("sslmode") not in ("verify-full", "verify-ca"):
                options["sslmode"] = "require"
        return psycopg.connect(**{**options, "connect_timeout": 10, "prepare_threshold": None})


class Queries:
    def __init__(self, conn):
        self.conn = conn
        conn.execute("SET LOCAL search_path TO pg_catalog, vesmove")

    def execute(self, statement, args=()):
        # SQL estático interno, parámetros enlazados por el controlador.
        return self.conn.execute(statement.replace("?", "%s"), args)
