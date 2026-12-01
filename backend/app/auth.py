"""Verify Supabase access tokens (ES256, public JWKS — no secret needed)."""
from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from . import config
from .db import service_tx

_jwks = jwt.PyJWKClient(f"{config.SUPABASE_URL}/auth/v1/.well-known/jwks.json", cache_keys=True, lifespan=3600)
_bearer = HTTPBearer(auto_error=False)


@dataclass
class User:
    id: str
    role: str            # farmer | buyer | admin
    full_name: str
    language: str


def _decode(token: str) -> dict:
    try:
        key = _jwks.get_signing_key_from_jwt(token).key
        return jwt.decode(token, key, algorithms=["ES256", "RS256"], audience="authenticated")
    except jwt.PyJWTError as e:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, f"Invalid token: {e}") from e


def current_user(creds: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    claims = _decode(creds.credentials)
    with service_tx() as cur:
        cur.execute("select role::text, full_name, preferred_language, is_suspended from profiles where id = %s",
                    (claims["sub"],))
        row = cur.fetchone()
    if not row:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Profile not found")
    if row["is_suspended"]:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Account suspended")
    return User(id=claims["sub"], role=row["role"], full_name=row["full_name"], language=row["preferred_language"])


def optional_user_id(creds: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> str | None:
    """The caller's id when they are logged in; None otherwise (for pages that also work without login)."""
    if creds is None:
        return None
    try:
        return _decode(creds.credentials)["sub"]
    except (HTTPException, KeyError):
        return None


def require_role(*roles: str):
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in roles and user.role != "admin":
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Only for {', '.join(roles)}")
        return user
    return dep
