"""Sign up, sign in (JWT) and load or save each user's chart data."""
import json
import logging
import os
import secrets
import time
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .db import Session, User

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY:
    if os.getenv("RAILWAY_ENVIRONMENT"):
        raise RuntimeError("Set the SECRET_KEY variable")
    SECRET_KEY = secrets.token_hex(32)
    logging.warning("SECRET_KEY not set: sign-ins will end when the server restarts")

TOKEN_DAYS = 30
MAX_DATA_BYTES = 500_000
MAX_FAILURES, FAILURE_WINDOW = 10, 300  # per email, in seconds

router = APIRouter(prefix="/api")
bearer = HTTPBearer(auto_error=False)
_failures: dict[str, list[float]] = {}


class Credentials(BaseModel):
    email: str = Field(max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=8)

    @field_validator("email")
    @classmethod
    def lowercase(cls, value):
        return value.lower()

    @field_validator("password")
    @classmethod
    def fits_bcrypt(cls, value):
        if len(value.encode()) > 72:
            raise ValueError("Password is too long")
        return value


class ChartData(BaseModel):
    revision: int  # the revision this change was based on
    data: dict


def make_token(user_id: int) -> str:
    expires = datetime.now(timezone.utc) + timedelta(days=TOKEN_DAYS)
    return jwt.encode({"sub": str(user_id), "exp": expires}, SECRET_KEY, algorithm="HS256")


def current_user_id(auth: HTTPAuthorizationCredentials | None = Depends(bearer)) -> int:
    try:
        return int(jwt.decode(auth.credentials, SECRET_KEY, algorithms=["HS256"])["sub"])
    except (AttributeError, jwt.InvalidTokenError, KeyError, ValueError):
        raise HTTPException(401, "Please sign in")


@router.post("/register", status_code=201)
def register(body: Credentials):
    hashed = bcrypt.hashpw(body.password.encode(), bcrypt.gensalt()).decode()
    with Session() as session:
        user = User(email=body.email, password_hash=hashed)
        session.add(user)
        try:
            session.commit()
        except IntegrityError:
            raise HTTPException(409, "That email already has an account")
        return {"token": make_token(user.id), "email": user.email}


@router.post("/login")
def login(body: Credentials):
    now = time.monotonic()
    recent = [t for t in _failures.get(body.email, []) if now - t < FAILURE_WINDOW]
    if len(recent) >= MAX_FAILURES:
        raise HTTPException(429, "Too many attempts. Try again in a few minutes")
    with Session() as session:
        user = session.scalar(select(User).where(User.email == body.email))
    if not user or not bcrypt.checkpw(body.password.encode(), user.password_hash.encode()):
        _failures[body.email] = recent + [now]
        raise HTTPException(401, "Wrong email or password")
    _failures.pop(body.email, None)
    return {"token": make_token(user.id), "email": user.email}


@router.get("/me/data")
def load_data(user_id: int = Depends(current_user_id)):
    with Session() as session:
        user = session.get(User, user_id)
        if not user:
            raise HTTPException(401, "Please sign in")
        return {"revision": user.revision, "data": user.data}


@router.put("/me/data")
def save_data(body: ChartData, user_id: int = Depends(current_user_id)):
    if len(json.dumps(body.data)) > MAX_DATA_BYTES:
        raise HTTPException(413, "Too many drawings to save. Clear a few")
    # Only write if nobody else has saved since this device last loaded.
    with Session() as session:
        result = session.execute(
            update(User)
            .where(User.id == user_id, User.revision == body.revision)
            .values(data=body.data, revision=body.revision + 1)
        )
        session.commit()
    if result.rowcount != 1:
        raise HTTPException(409, "Changed on another device")
    return {"revision": body.revision + 1}
