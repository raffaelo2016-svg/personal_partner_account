"""Ошибки API интеграции в формате application/problem+json (RFC 9457)."""

from __future__ import annotations

from dataclasses import dataclass, field

PROBLEM_JSON = "application/problem+json"


@dataclass
class IntegrationApiError(Exception):
    """Ошибка с машинным кодом; отдаётся как problem+json с request_id."""

    status: int
    code: str
    title: str
    detail: str = ""
    headers: dict[str, str] = field(default_factory=dict)

    def __str__(self) -> str:  # pragma: no cover - для логов
        return f"{self.status} {self.code}: {self.title}"
