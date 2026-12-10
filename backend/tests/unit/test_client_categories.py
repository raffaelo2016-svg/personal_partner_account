"""Unit-тесты: категоризация клиентов, BEFORE_COURT/IN_COURT статусы."""

import pytest

from app.models.enums import ClientStage, ClientStatus
from app.services.client_service import BEFORE_COURT_STATUSES, COMPLETED_STATUSES, IN_COURT_STATUSES
from app.services.status_catalog import STAGE_ORDER, STATUS_ORDER, stage_of, statuses_of_stage


class TestStatusCategories:
    """Категории для фильтров и аналитики: до суда, в работе (суд + процедуры), завершено.

    «В суде» — широкий разрез: сам суд, реструктуризация и реализация. Иначе
    клиенты в процедурах выпадали бы из всех трёх групп дашборда.
    """

    def test_before_court_statuses(self):
        expected = {"documents_collection", "documents_formation", "sent_to_court", "vns"}
        assert set(BEFORE_COURT_STATUSES) == expected

    def test_in_court_statuses(self):
        expected = {
            "case_number_assigned",
            "left_without_motion",
            "application_returned",
            "waiting_hearing",
            "hearing_postponed",
            "local_settlement",
            "proceedings_terminated",
            "restructuring",
            "creditors_plans_approved",
            "plan_approved_by_court",
            "plan_execution",
            "creditors_to_realization",
            "realization",
            "excluded_from_mass",
            "auction",
        }
        assert set(IN_COURT_STATUSES) == expected

    def test_completed_statuses(self):
        assert COMPLETED_STATUSES == [
            "completed",
            "other_au_finished",
            "client_refused",
            "duplicate",
            "wrongly_added",
        ]

    def test_categories_match_catalog_stages(self):
        assert [s.value for s in statuses_of_stage(ClientStage.BEFORE_COURT)] == BEFORE_COURT_STATUSES
        expected_in_court = [
            s.value
            for stage in (ClientStage.COURT, ClientStage.RESTRUCTURING, ClientStage.REALIZATION)
            for s in statuses_of_stage(stage)
        ]
        assert expected_in_court == IN_COURT_STATUSES
        assert [s.value for s in statuses_of_stage(ClientStage.COMPLETED)] == COMPLETED_STATUSES

    def test_no_overlap(self):
        """Категории не пересекаются между собой."""
        assert set(BEFORE_COURT_STATUSES).isdisjoint(set(IN_COURT_STATUSES))
        assert set(BEFORE_COURT_STATUSES).isdisjoint(set(COMPLETED_STATUSES))
        assert set(IN_COURT_STATUSES).isdisjoint(set(COMPLETED_STATUSES))

    def test_categories_keep_status_order(self):
        """Порядок внутри категории — как в таблице статусов."""
        for category in (BEFORE_COURT_STATUSES, IN_COURT_STATUSES, COMPLETED_STATUSES):
            positions = [STATUS_ORDER.index(ClientStatus(code)) for code in category]
            assert positions == sorted(positions)

    def test_procedure_stages_are_in_work(self):
        """Реструктуризация и реализация входят в «В суде» как продолжающаяся работа."""
        for stage in (ClientStage.RESTRUCTURING, ClientStage.REALIZATION):
            for status in statuses_of_stage(stage):
                assert status.value in IN_COURT_STATUSES
                assert status.value not in BEFORE_COURT_STATUSES
                assert status.value not in COMPLETED_STATUSES

    def test_all_statuses_have_stage(self):
        """Каждый статус покрыт каталогом и попадает ровно в один этап."""
        for status in ClientStatus:
            assert stage_of(status) in STAGE_ORDER

        other_stages = (ClientStage.RESTRUCTURING, ClientStage.REALIZATION)
        categorized = set(BEFORE_COURT_STATUSES) | set(IN_COURT_STATUSES) | set(COMPLETED_STATUSES)
        categorized |= {status.value for stage in other_stages for status in statuses_of_stage(stage)}
        assert categorized == {status.value for status in ClientStatus}

    @pytest.mark.parametrize(
        "status,category",
        [
            ("documents_collection", "before_court"),
            ("documents_formation", "before_court"),
            ("sent_to_court", "before_court"),
            ("case_number_assigned", "in_court"),
            ("left_without_motion", "in_court"),
            ("application_returned", "in_court"),
            ("waiting_hearing", "in_court"),
            ("hearing_postponed", "in_court"),
            ("local_settlement", "in_court"),
            ("proceedings_terminated", "in_court"),
            ("completed", "completed"),
        ],
    )
    def test_each_status_category(self, status, category):
        if category == "before_court":
            assert status in BEFORE_COURT_STATUSES
        elif category == "in_court":
            assert status in IN_COURT_STATUSES
        else:
            assert status in COMPLETED_STATUSES


class TestProgressPercent:
    """Расчёт процента прогресса по пяти этапам — чистая логика."""

    TOTAL_STAGES = len(STAGE_ORDER)

    @staticmethod
    def calc_percent(completed: int, total: int = len(STAGE_ORDER)) -> int:
        return round((completed / total) * 100) if total > 0 else 0

    def test_five_stages(self):
        assert self.TOTAL_STAGES == 5

    def test_zero_completed(self):
        assert self.calc_percent(0) == 0

    def test_all_completed(self):
        assert self.calc_percent(5) == 100

    def test_half_completed(self):
        assert self.calc_percent(2) == 40
        assert self.calc_percent(3) == 60

    def test_one_completed(self):
        assert self.calc_percent(1) == 20

    def test_four_completed(self):
        assert self.calc_percent(4) == 80

    def test_monotonic(self):
        values = [self.calc_percent(i) for i in range(6)]
        for i in range(1, len(values)):
            assert values[i] >= values[i - 1]
