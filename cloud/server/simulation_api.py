from typing import Literal

from fastapi import Depends
from pydantic import BaseModel, Field
from server.accounts import Account, current_account, database


class Selection(BaseModel):
    activo: bool = True
    dia: Literal['laboral', 'sabado', 'domingo'] = 'laboral'
    hora: int = Field(ge=0, le=23)


def schedule(app, user_id):
    with database(app.state.db) as db:
        row = db.execute("SELECT activo, dia, hora FROM schedules WHERE user_id=?", (user_id,)).fetchone()
    active, day, hour = row or (False, 'laboral', 7)
    return {'activo': bool(active), 'dia': day, 'hora': hour, 'tramos': len(app.state.profiles.edges),
            'fuente': 'perfil_simulado'}


def profile_for(app, user_id):
    selection = schedule(app, user_id)
    if not selection['activo']:
        return None
    with database(app.state.traffic_db) as db:
        return dict(db.execute("SELECT edge_id,speed FROM traffic_profiles WHERE dia=? AND hora=?",
                               (selection['dia'], selection['hora'])))


def install_simulation(app):
    @app.get('/simulation/status')
    def status(account: Account = Depends(current_account)):
        return schedule(app, account.id)

    @app.post('/simulation/select')
    def select(body: Selection, account: Account = Depends(current_account)):
        with database(app.state.db) as db:
            db.execute("""INSERT INTO schedules VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE
                          SET activo=excluded.activo, dia=excluded.dia, hora=excluded.hora""",
                       (account.id, int(body.activo), body.dia, body.hora))
        return schedule(app, account.id)
