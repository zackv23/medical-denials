from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

from .config import settings

engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    connect_args={"check_same_thread": False} if settings.database_url.startswith("sqlite") else {},
)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Account(Base):
    """Billing state per owner (clinic). Card is saved through Stripe Checkout setup mode."""
    __tablename__ = "accounts"
    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    clinic_name: Mapped[str] = mapped_column(String(255), default="")
    email: Mapped[str] = mapped_column(String(255), default="")
    providers: Mapped[int] = mapped_column(Integer, default=1)
    stripe_customer_id: Mapped[str] = mapped_column(String(64), default="")
    payment_method: Mapped[str] = mapped_column(String(64), default="")
    billing_status: Mapped[str] = mapped_column(String(16), default="none")  # none | pending | active
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class Batch(Base):
    __tablename__ = "batches"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(128), index=True)
    kind: Mapped[str] = mapped_column(String(8), default="pre")  # pre (837) | post (835)
    filename: Mapped[str] = mapped_column(String(255))
    payer_name: Mapped[str] = mapped_column(String(255), default="")
    denied_total: Mapped[float] = mapped_column(Float, default=0)
    paid_total: Mapped[float] = mapped_column(Float, default=0)
    form: Mapped[str] = mapped_column(String(8))
    version: Mapped[str] = mapped_column(String(32))
    test_file: Mapped[bool] = mapped_column(default=False)
    claim_count: Mapped[int] = mapped_column(Integer, default=0)
    flagged_count: Mapped[int] = mapped_column(Integer, default=0)
    total_charge: Mapped[float] = mapped_column(Float, default=0)
    estimated_recovery: Mapped[float] = mapped_column(Float, default=0)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    claims: Mapped[list["Claim"]] = relationship(back_populates="batch", cascade="all, delete-orphan")


class Claim(Base):
    __tablename__ = "claims"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("batches.id", ondelete="CASCADE"), index=True)
    owner_id: Mapped[str] = mapped_column(String(128), index=True)
    kind: Mapped[str] = mapped_column(String(8), default="pre", index=True)
    claim_id: Mapped[str] = mapped_column(String(64))
    paid: Mapped[float] = mapped_column(Float, default=0)
    denied: Mapped[float] = mapped_column(Float, default=0)
    deadline: Mapped[str] = mapped_column(String(10), default="")
    form: Mapped[str] = mapped_column(String(8))
    payer_name: Mapped[str] = mapped_column(String(255), default="")
    payer_id: Mapped[str] = mapped_column(String(64), default="")
    payer_type: Mapped[str] = mapped_column(String(64), default="")
    patient_name: Mapped[str] = mapped_column(String(255), default="")
    service_date: Mapped[str] = mapped_column(String(10), default="")
    total_charge: Mapped[float] = mapped_column(Float, default=0)
    estimated_recovery: Mapped[float] = mapped_column(Float, default=0)
    denial_risk: Mapped[float] = mapped_column(Float, default=0)
    risk_level: Mapped[str] = mapped_column(String(8), default="clean")
    finding_count: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(16), default="open")  # open | fixed | submitted
    detail: Mapped[dict] = mapped_column(JSON)
    findings: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    batch: Mapped[Batch] = relationship(back_populates="claims")


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(128), index=True)
    action: Mapped[str] = mapped_column(String(64))
    target: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


def init_db() -> None:
    Base.metadata.create_all(engine)
