"""Postgres access.

`user_tx(uid)` runs queries AS the logged-in user (role `authenticated` with
their JWT claims), so Row Level Security applies exactly as in the frontend.
`service_tx()` runs as the service owner and is used only for trusted backend
operations (e.g. crediting a verified payment).
"""
import contextlib
import json

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from . import config

pool = ConnectionPool(
    config.DATABASE_URL,
    min_size=1,
    max_size=10,
    open=False,
    # transaction pooler (Supavisor) does not support prepared statements
    kwargs={"prepare_threshold": None, "row_factory": dict_row, "autocommit": False},
)


@contextlib.contextmanager
def user_tx(uid: str):
    with pool.connection() as conn:
        with conn.transaction():
            cur = conn.cursor()
            cur.execute("select set_config('request.jwt.claims', %s, true)",
                        (json.dumps({"sub": uid, "role": "authenticated"}),))
            cur.execute("set local role authenticated")
            yield cur


@contextlib.contextmanager
def service_tx():
    with pool.connection() as conn:
        with conn.transaction():
            yield conn.cursor()


@contextlib.contextmanager
def public_tx():
    """Read-only public data (role anon)."""
    with pool.connection() as conn:
        with conn.transaction():
            cur = conn.cursor()
            cur.execute("set local role anon")
            yield cur
