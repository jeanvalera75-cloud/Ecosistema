"""Completed trips. The authenticated account owns both the write and the cursor."""
import json
import time
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from server.accounts import Account, current_account, database
from server.route_api import Point

router = APIRouter(prefix="/history", tags=["Historial"])
Kind = Literal["real", "simulated"]


class Place(Point):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=200)


class Trip(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    client_id: UUID
    kind: Kind
    origin: Place
    destination: Place
    distance_m: float = Field(gt=0, le=50_000_000)
    duration_s: float = Field(gt=0, le=31_536_000)
    source: Literal["web", "android"]
    completed_at: int = Field(gt=0, le=253402300799)


@router.post("")
def save(body: Trip, request: Request, account: Account = Depends(current_account)):
    payload = body.model_dump_json()
    key = (account.id, str(body.client_id))
    with database(request.app.state.db) as db:
        db.execute("""
            INSERT INTO trips(user_id,client_id,kind,created,payload) VALUES (?,?,?,?,?)
            ON CONFLICT(user_id,client_id) DO NOTHING
        """, (*key, body.kind, int(time.time()), payload))
        ident, saved = db.execute("SELECT id,payload FROM trips WHERE user_id=? AND client_id=?", key).fetchone()
        if json.loads(saved) != json.loads(payload):
            raise HTTPException(409, "El identificador ya corresponde a otro recorrido.")
    return {"id": ident}


@router.get("")
def list_trips(request: Request, kind: Kind, before: int | None = Query(None, gt=0, le=2**63-1),
               limit: int = Query(20, ge=1, le=50), account: Account = Depends(current_account)):
    with database(request.app.state.db) as db:
        rows = db.execute("""
            SELECT id,payload FROM trips WHERE user_id=? AND kind=? AND id < ?
            ORDER BY id DESC LIMIT ?
        """, (account.id, kind, before or 2**63-1, limit + 1)).fetchall()
    items = [{"id": ident, **json.loads(data)} for ident, data in rows[:limit]]
    return {"items": items, "next": items[-1]["id"] if len(rows) > limit else None}


@router.delete("/{trip_id}")
def delete(trip_id: int, request: Request, account: Account = Depends(current_account)):
    if not 0 < trip_id < 2**63:
        raise HTTPException(404, "Recorrido no encontrado.")
    with database(request.app.state.db) as db:
        count = db.execute("DELETE FROM trips WHERE user_id=? AND id=?", (account.id, trip_id)).rowcount
    if not count:
        raise HTTPException(404, "Recorrido no encontrado.")
    return {"ok": True}
