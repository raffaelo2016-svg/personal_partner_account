"""Уборка журнала изменений и просроченных снимков.

Журнал хранится ``INTEGRATION_CHANGE_RETENTION_DAYS`` (90 дней). Срок объявлен в
``/capabilities``, поэтому после уборки курсор, который указывает раньше самой
старой оставшейся записи, получает ``410 CURSOR_EXPIRED`` — молча продолжать
выдачу с середины нельзя.
"""

import structlog
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.celery_app import celery
from app.config import settings

logger = structlog.get_logger()


@celery.task(autoretry_for=(Exception,), max_retries=3, default_retry_delay=300)
def prune_integration_journal():
    sync_url = settings.DATABASE_URL.replace("+asyncpg", "+psycopg2")
    engine = create_engine(sync_url)

    with Session(engine) as session:
        changes = session.execute(
            text(
                "DELETE FROM client_changes "
                "WHERE created_at < now() - make_interval(days => :days)"
            ),
            {"days": settings.INTEGRATION_CHANGE_RETENTION_DAYS},
        ).rowcount
        snapshots = session.execute(
            text("DELETE FROM client_snapshots WHERE expires_at < now()")
        ).rowcount
        session.commit()

    logger.info(
        "integration_journal_pruned",
        changes=changes,
        snapshots=snapshots,
        retention_days=settings.INTEGRATION_CHANGE_RETENTION_DAYS,
    )
    return {"changes": changes, "snapshots": snapshots}
