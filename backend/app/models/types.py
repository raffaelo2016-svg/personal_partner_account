from datetime import UTC, datetime

from sqlalchemy.types import DateTime as SQLDateTime
from sqlalchemy.types import TypeDecorator, UserDefinedType


class UTCDateTime(TypeDecorator):
    """TIMESTAMP WITHOUT TIME ZONE, интерпретируемый как UTC на границе ORM.

    На чтение добавляет tzinfo=UTC к naive-значениям из БД — Pydantic
    тогда сериализует ISO с offset (`+00:00`), и JS-клиент парсит время
    корректно без дочитки 'Z'. На запись aware-datetime конвертируется в
    UTC и сбрасывает tzinfo, чтобы класть в существующие колонки
    TIMESTAMP (без TZ) без Alembic-миграции.
    """

    impl = SQLDateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if isinstance(value, datetime) and value.tzinfo is not None:
            return value.astimezone(UTC).replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if isinstance(value, datetime) and value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value


class XID8(UserDefinedType):
    """Полный 64-битный номер транзакции PostgreSQL (``pg_current_xact_id()``).

    Нужен журналу изменений: по нему вычисляется подтверждённая граница выдачи
    (``pg_snapshot_xmin(pg_current_snapshot())``), поэтому чтение идёт в порядке
    ``txid``, а не обычного ``id``. Доступен с PostgreSQL 13.
    """

    cache_ok = True

    def get_col_spec(self, **kw: object) -> str:
        return "xid8"

    def bind_processor(self, dialect):
        """asyncpg ждёт целое число для xid8, а в коде номер живёт строкой."""

        def process(value):
            return int(value) if value is not None else None

        return process

    def result_processor(self, dialect, coltype):
        """Наружу отдаём строку: номер не помещается в JavaScript-число."""

        def process(value):
            return str(value) if value is not None else None

        return process
