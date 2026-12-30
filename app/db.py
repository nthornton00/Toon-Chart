"""Database setup: PostgreSQL in production, a SQLite file for local use."""
import os

from sqlalchemy import JSON, String, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


def database_url() -> str:
    url = os.getenv("DATABASE_URL")
    if not url:
        if os.getenv("RAILWAY_ENVIRONMENT"):
            # A SQLite file would be wiped on every deploy.
            raise RuntimeError("Set DATABASE_URL (add a PostgreSQL database in Railway)")
        return "sqlite:///./charter.db"
    # Tell SQLAlchemy to use the psycopg 3 driver.
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(String(100))
    data: Mapped[dict] = mapped_column(JSON, default=dict)  # watch lists, drawings, settings
    revision: Mapped[int] = mapped_column(default=0)  # bumped on every save


url = database_url()
engine = create_engine(
    url,
    pool_pre_ping=True,
    connect_args={"check_same_thread": False} if url.startswith("sqlite") else {},
)
Session = sessionmaker(engine)


def create_tables():
    Base.metadata.create_all(engine)
