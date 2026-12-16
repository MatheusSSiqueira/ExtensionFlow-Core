from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.models import ConsentRecord, Student
from app.db.session import get_db
from app.services.auth import get_current_student


router = APIRouter()


class ConsentResponse(BaseModel):
    id: UUID
    versao_politica: str
    aceito_em: datetime
    revogado_em: datetime | None


def _hash_ip(request: Request) -> str | None:
    client = request.client
    if client is None:
        return None
    value = f"{settings.CONSENT_IP_HASH_SALT}:{client.host}".encode("utf-8")
    return hashlib.sha256(value).hexdigest()


@router.post("/consent", response_model=ConsentResponse, status_code=status.HTTP_201_CREATED)
async def register_consent(
    request: Request,
    student: Student = Depends(get_current_student),
    db: AsyncSession = Depends(get_db),
) -> ConsentResponse:
    active_records = await db.scalars(
        select(ConsentRecord).where(
            ConsentRecord.student_id == student.id,
            ConsentRecord.versao_politica == settings.CONSENT_POLICY_VERSION,
            ConsentRecord.revogado_em.is_(None),
        )
    )
    now = datetime.now(timezone.utc)
    for record in active_records:
        record.revogado_em = now

    consent = ConsentRecord(
        student_id=student.id,
        versao_politica=settings.CONSENT_POLICY_VERSION,
        aceito_em=now,
        ip_hash=_hash_ip(request),
    )
    db.add(consent)
    await db.commit()
    await db.refresh(consent)
    return ConsentResponse.model_validate(consent, from_attributes=True)


@router.delete("/consent", response_model=ConsentResponse)
async def revoke_consent(
    student: Student = Depends(get_current_student),
    db: AsyncSession = Depends(get_db),
) -> ConsentResponse:
    consent = await db.scalar(
        select(ConsentRecord)
        .where(
            ConsentRecord.student_id == student.id,
            ConsentRecord.versao_politica == settings.CONSENT_POLICY_VERSION,
            ConsentRecord.revogado_em.is_(None),
        )
        .order_by(ConsentRecord.aceito_em.desc())
    )
    if consent is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Nenhum consentimento ativo encontrado",
        )

    consent.revogado_em = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(consent)
    return ConsentResponse.model_validate(consent, from_attributes=True)
