"""Apply SQL migrations in supabase/migrations in order (tracked in private.schema_migrations).

Usage:  python scripts/db_migrate.py
Needs DATABASE_URL_SESSION (session pooler, port 5432) in .env
"""
import os
import pathlib
import sys

import psycopg
from dotenv import load_dotenv

ROOT = pathlib.Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
MIGRATIONS = ROOT / "supabase" / "migrations"


def main() -> None:
    url = os.environ.get("DATABASE_URL_SESSION") or os.environ["DATABASE_URL"]
    with psycopg.connect(url, autocommit=True, connect_timeout=20) as conn:
        conn.execute("create schema if not exists private")
        conn.execute("""create table if not exists private.schema_migrations (
                          version text primary key, applied_at timestamptz not null default now())""")
        done = {r[0] for r in conn.execute("select version from private.schema_migrations")}
        for f in sorted(MIGRATIONS.glob("*.sql")):
            if f.stem in done:
                print(f"skip   {f.name}")
                continue
            print(f"apply  {f.name} ...", end=" ", flush=True)
            try:
                with conn.transaction():
                    conn.execute(f.read_text(encoding="utf-8"))
                    conn.execute("insert into private.schema_migrations (version) values (%s)", (f.stem,))
            except psycopg.Error as e:
                print("FAILED")
                print(e)
                sys.exit(1)
            print("ok")


if __name__ == "__main__":
    main()
