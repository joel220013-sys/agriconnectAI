"""Promote a registered user to admin (admins cannot self-register).

Usage:  python scripts/make_admin.py 9876543210
The user must have logged in once with that mobile number.
"""
import os
import pathlib
import sys

import psycopg
from dotenv import load_dotenv

load_dotenv(pathlib.Path(__file__).resolve().parent.parent / ".env")
phone = "91" + sys.argv[1].replace("+", "").replace(" ", "")[-10:]
with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
    row = conn.execute("""update public.profiles p set role = 'admin' from auth.users u
                          where u.id = p.id and u.phone = %s returning p.id, p.full_name""", (phone,)).fetchone()
    conn.commit()
print(f"admin: {row[1] or row[0]}" if row else f"no user with phone +{phone} (log in once first)")
