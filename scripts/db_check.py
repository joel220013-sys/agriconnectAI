"""Quick connectivity + state check for the Supabase database."""
import os
import psycopg
from dotenv import load_dotenv

load_dotenv()
url = os.environ["DATABASE_URL_SESSION"]
with psycopg.connect(url, connect_timeout=15) as conn:
    cur = conn.cursor()
    cur.execute("select version()")
    print(cur.fetchone()[0])
    cur.execute("""select table_schema, table_name from information_schema.tables
                   where table_schema in ('public') order by 1,2""")
    rows = cur.fetchall()
    print("public tables:", rows or "none")
    cur.execute("select id, name, public from storage.buckets")
    print("buckets:", cur.fetchall() or "none")
    cur.execute("select pubname from pg_publication")
    print("publications:", cur.fetchall())
