"""Unit-тесты: справочник статусов, STATUS_TRANSITIONS, этапы, прогресс — без БД."""

from itertools import pairwise

import pytest

from app.models.enums import ClientStage, ClientStatus
from app.services.progress_service import LINEAR_STATUS_ORDER, STAGES, _get_stage_index, _get_status_index
from app.services.status_catalog import (
    COMMENT_REQUIRED,
    LEGACY_STATUS_ALIASES,
    STAGE_LABELS,
    STAGE_ORDER,
    STATUS_DESCRIPTIONS,
    STATUS_FLAG,
    STATUS_LABELS,
    STATUS_ORDER,
    STATUS_STAGE,
    STATUS_TRANSITIONS,
    is_comment_required,
    normalize_status,
    stage_of,
    status_flag,
    statuses_of_stage,
)
from app.services.status_machine import STAGE_ORDER as MACHINE_STAGE_ORDER
from app.services.status_machine import STATUS_TRANSITIONS as MACHINE_TRANSITIONS


class TestStatusTransitionsMap:
    """Таблица переходов: полнота, непротиворечивость, точное соответствие ТЗ."""

    def test_all_statuses_have_transitions(self):
        """Каждый статус из enum есть в таблице, лишних ключей нет."""
        assert set(STATUS_TRANSITIONS) == set(ClientStatus)

    def test_all_targets_are_valid_statuses(self):
        for status, targets in STATUS_TRANSITIONS.items():
            for target in targets:
                assert isinstance(target, ClientStatus), f"Invalid target {target} from {status}"

    def test_no_self_transitions(self):
        for status, targets in STATUS_TRANSITIONS.items():
            assert status not in targets, f"{status} can transition to itself"

    def test_targets_have_no_duplicates(self):
        for status, targets in STATUS_TRANSITIONS.items():
            assert len(targets) == len(set(targets)), f"Duplicate targets in {status}"

    def test_each_status_has_at_least_one_target(self):
        for status, targets in STATUS_TRANSITIONS.items():
            assert len(targets) >= 1, f"{status} has no transitions"

    def test_status_machine_reuses_catalog(self):
        """Статус-машина не дублирует таблицу переходов и порядок этапов."""
        assert MACHINE_TRANSITIONS is STATUS_TRANSITIONS
        assert MACHINE_STAGE_ORDER is STAGE_ORDER

    @pytest.mark.parametrize(
        "from_s,to_s",
        [
            # Таблица переходов docs/STATUSES_17.md, строка за строкой.
            (ClientStatus.DOCUMENTS_COLLECTION, ClientStatus.DOCUMENTS_FORMATION),
            (ClientStatus.DOCUMENTS_FORMATION, ClientStatus.SENT_TO_COURT),
            (ClientStatus.DOCUMENTS_FORMATION, ClientStatus.DOCUMENTS_COLLECTION),
            (ClientStatus.SENT_TO_COURT, ClientStatus.CASE_NUMBER_ASSIGNED),
            (ClientStatus.SENT_TO_COURT, ClientStatus.APPLICATION_RETURNED),
            (ClientStatus.SENT_TO_COURT, ClientStatus.DOCUMENTS_FORMATION),
            (ClientStatus.CASE_NUMBER_ASSIGNED, ClientStatus.LEFT_WITHOUT_MOTION),
            (ClientStatus.CASE_NUMBER_ASSIGNED, ClientStatus.APPLICATION_RETURNED),
            (ClientStatus.CASE_NUMBER_ASSIGNED, ClientStatus.WAITING_HEARING),
            (ClientStatus.CASE_NUMBER_ASSIGNED, ClientStatus.PROCEEDINGS_TERMINATED),
            (ClientStatus.LEFT_WITHOUT_MOTION, ClientStatus.CASE_NUMBER_ASSIGNED),
            (ClientStatus.LEFT_WITHOUT_MOTION, ClientStatus.APPLICATION_RETURNED),
            (ClientStatus.APPLICATION_RETURNED, ClientStatus.SENT_TO_COURT),
            (ClientStatus.APPLICATION_RETURNED, ClientStatus.CASE_NUMBER_ASSIGNED),
            (ClientStatus.WAITING_HEARING, ClientStatus.HEARING_POSTPONED),
            (ClientStatus.WAITING_HEARING, ClientStatus.LOCAL_SETTLEMENT),
            (ClientStatus.WAITING_HEARING, ClientStatus.CREDITORS_PLANS_APPROVED),
            (ClientStatus.WAITING_HEARING, ClientStatus.CREDITORS_TO_REALIZATION),
            (ClientStatus.WAITING_HEARING, ClientStatus.PROCEEDINGS_TERMINATED),
            (ClientStatus.HEARING_POSTPONED, ClientStatus.WAITING_HEARING),
            (ClientStatus.HEARING_POSTPONED, ClientStatus.LOCAL_SETTLEMENT),
            (ClientStatus.LOCAL_SETTLEMENT, ClientStatus.WAITING_HEARING),
            (ClientStatus.LOCAL_SETTLEMENT, ClientStatus.CREDITORS_PLANS_APPROVED),
            (ClientStatus.LOCAL_SETTLEMENT, ClientStatus.CREDITORS_TO_REALIZATION),
            (ClientStatus.PROCEEDINGS_TERMINATED, ClientStatus.SENT_TO_COURT),
            (ClientStatus.CREDITORS_PLANS_APPROVED, ClientStatus.PLAN_APPROVED_BY_COURT),
            (ClientStatus.CREDITORS_PLANS_APPROVED, ClientStatus.CREDITORS_TO_REALIZATION),
            (ClientStatus.CREDITORS_PLANS_APPROVED, ClientStatus.PROCEEDINGS_TERMINATED),
            (ClientStatus.PLAN_APPROVED_BY_COURT, ClientStatus.PLAN_EXECUTION),
            (ClientStatus.PLAN_APPROVED_BY_COURT, ClientStatus.CREDITORS_TO_REALIZATION),
            (ClientStatus.PLAN_APPROVED_BY_COURT, ClientStatus.PROCEEDINGS_TERMINATED),
            (ClientStatus.PLAN_EXECUTION, ClientStatus.CREDITORS_TO_REALIZATION),
            (ClientStatus.PLAN_EXECUTION, ClientStatus.COMPLETED),
            (ClientStatus.CREDITORS_TO_REALIZATION, ClientStatus.EXCLUDED_FROM_MASS),
            (ClientStatus.CREDITORS_TO_REALIZATION, ClientStatus.AUCTION),
            (ClientStatus.CREDITORS_TO_REALIZATION, ClientStatus.COMPLETED),
            (ClientStatus.EXCLUDED_FROM_MASS, ClientStatus.AUCTION),
            (ClientStatus.EXCLUDED_FROM_MASS, ClientStatus.COMPLETED),
            (ClientStatus.AUCTION, ClientStatus.COMPLETED),
            (ClientStatus.AUCTION, ClientStatus.EXCLUDED_FROM_MASS),
            (ClientStatus.AUCTION, ClientStatus.CREDITORS_TO_REALIZATION),
            (ClientStatus.COMPLETED, ClientStatus.AUCTION),
            (ClientStatus.COMPLETED, ClientStatus.PLAN_EXECUTION),
        ],
    )
    def test_valid_transition_exists(self, from_s, to_s):
        assert to_s in STATUS_TRANSITIONS[from_s]

    @pytest.mark.parametrize(
        "from_s,to_s",
        [
            (ClientStatus.DOCUMENTS_COLLECTION, ClientStatus.SENT_TO_COURT),
            (ClientStatus.DOCUMENTS_COLLECTION, ClientStatus.CASE_NUMBER_ASSIGNED),
            (ClientStatus.DOCUMENTS_COLLECTION, ClientStatus.COMPLETED),
            (ClientStatus.DOCUMENTS_FORMATION, ClientStatus.CASE_NUMBER_ASSIGNED),
            (ClientStatus.SENT_TO_COURT, ClientStatus.WAITING_HEARING),
            (ClientStatus.SENT_TO_COURT, ClientStatus.AUCTION),
            (ClientStatus.CASE_NUMBER_ASSIGNED, ClientStatus.CREDITORS_PLANS_APPROVED),
            (ClientStatus.WAITING_HEARING, ClientStatus.PLAN_EXECUTION),
            (ClientStatus.AUCTION, ClientStatus.DOCUMENTS_COLLECTION),
            (ClientStatus.COMPLETED, ClientStatus.DOCUMENTS_COLLECTION),
            (ClientStatus.COMPLETED, ClientStatus.CREDITORS_PLANS_APPROVED),
        ],
    )
    def test_invalid_transition_not_exists(self, from_s, to_s):
        assert to_s not in STATUS_TRANSITIONS[from_s]

    def test_restructuring_flows_into_realization(self):
        """Штатный путь: реструктуризация переходит в реализацию."""
        assert ClientStatus.CREDITORS_TO_REALIZATION in STATUS_TRANSITIONS[ClientStatus.PLAN_EXECUTION]
        assert ClientStatus.CREDITORS_TO_REALIZATION in STATUS_TRANSITIONS[ClientStatus.CREDITORS_PLANS_APPROVED]
        assert ClientStatus.CREDITORS_TO_REALIZATION in STATUS_TRANSITIONS[ClientStatus.PLAN_APPROVED_BY_COURT]

    def test_completed_can_reopen(self):
        """Из финала можно переоткрыть дело."""
        assert STATUS_TRANSITIONS[ClientStatus.COMPLETED] == [
            ClientStatus.AUCTION,
            ClientStatus.PLAN_EXECUTION,
            ClientStatus.REALIZATION,
        ]

    def test_documents_collection_only_forward(self):
        assert STATUS_TRANSITIONS[ClientStatus.DOCUMENTS_COLLECTION] == [ClientStatus.DOCUMENTS_FORMATION]

    def test_forward_path_exists(self):
        """Можно пройти от первого статуса до последнего только вперёд."""
        chain = [
            ClientStatus.DOCUMENTS_COLLECTION,
            ClientStatus.DOCUMENTS_FORMATION,
            ClientStatus.SENT_TO_COURT,
            ClientStatus.CASE_NUMBER_ASSIGNED,
            ClientStatus.WAITING_HEARING,
            ClientStatus.CREDITORS_PLANS_APPROVED,
            ClientStatus.PLAN_APPROVED_BY_COURT,
            ClientStatus.PLAN_EXECUTION,
            ClientStatus.COMPLETED,
        ]
        for current, target in pairwise(chain):
            assert target in STATUS_TRANSITIONS[current], f"Нет пути {current} -> {target}"

    def test_graph_is_connected(self):
        """Из первого статуса достижимы все остальные хотя бы вперёд."""
        start = ClientStatus.DOCUMENTS_COLLECTION
        seen = {start}
        queue = [start]
        while queue:
            for target in STATUS_TRANSITIONS[queue.pop(0)]:
                if target not in seen:
                    seen.add(target)
                    queue.append(target)
        assert seen == set(ClientStatus)


class TestStageCatalog:
    """Пять этапов: порядок, подписи, покрытие статусов."""

    def test_stage_order_has_five_stages(self):
        assert len(STAGE_ORDER) == 5
        assert STAGE_ORDER == [
            ClientStage.BEFORE_COURT,
            ClientStage.COURT,
            ClientStage.RESTRUCTURING,
            ClientStage.REALIZATION,
            ClientStage.COMPLETED,
        ]

    def test_stage_labels(self):
        assert [STAGE_LABELS[stage] for stage in STAGE_ORDER] == [
            "До суда",
            "В суде",
            "Реструктуризация",
            "Реализация",
            "Завершено",
        ]

    def test_every_status_has_stage(self):
        assert set(STATUS_STAGE) == set(ClientStatus)
        for status in ClientStatus:
            assert STATUS_STAGE[status] in STAGE_ORDER

    def test_stage_of_accepts_str_and_enum(self):
        assert stage_of("auction") is ClientStage.REALIZATION
        assert stage_of(ClientStatus.AUCTION) is ClientStage.REALIZATION
        assert stage_of("nonexistent") is None

    def test_statuses_of_stage_partition_statuses(self):
        covered: list[ClientStatus] = []
        for stage in STAGE_ORDER:
            covered.extend(statuses_of_stage(stage))
        assert covered == STATUS_ORDER

    def test_statuses_of_stage_counts(self):
        assert len(statuses_of_stage(ClientStage.BEFORE_COURT)) == 3
        assert len(statuses_of_stage(ClientStage.COURT)) == 8
        assert len(statuses_of_stage(ClientStage.RESTRUCTURING)) == 4
        assert len(statuses_of_stage(ClientStage.REALIZATION)) == 4
        assert statuses_of_stage(ClientStage.COMPLETED) == [
            ClientStatus.COMPLETED,
            ClientStatus.OTHER_AU_FINISHED,
            ClientStatus.CLIENT_REFUSED,
            ClientStatus.DUPLICATE,
            ClientStatus.WRONGLY_ADDED,
        ]

    def test_stages_match_linear_order(self):
        """Порядок этапов в прогресс-баре совпадает с LINEAR_STATUS_ORDER."""
        stage_keys = [stage["status_key"] for stage in STAGES]
        assert stage_keys == [statuses_of_stage(stage)[0] for stage in STAGE_ORDER]
        positions = [LINEAR_STATUS_ORDER.index(key) for key in stage_keys]
        assert positions == sorted(positions)

    def test_stages_have_sequential_ids(self):
        ids = [stage["id"] for stage in STAGES]
        assert ids == list(range(1, len(STAGES) + 1))

    def test_stages_all_have_titles(self):
        for stage in STAGES:
            assert isinstance(stage["title"], str)
            assert stage["title"]
        assert [stage["title"] for stage in STAGES] == [STAGE_LABELS[s] for s in STAGE_ORDER]

    def test_completed_is_after_all_progress_stages(self):
        """Для статуса «Завершено» все этапы считаются пройденными."""
        assert _get_stage_index("completed") == len(STAGES) - 1


class TestStatusCatalog:
    """Справочник целиком: 24 статуса, подписи, пояснения, пометки, алиасы."""

    def test_seventeen_statuses(self):
        assert len(ClientStatus) == 24
        assert len(STATUS_ORDER) == 24
        assert len(set(STATUS_ORDER)) == 24

    def test_status_order_covers_enum(self):
        assert set(STATUS_ORDER) == set(ClientStatus)
        assert STATUS_ORDER[0] is ClientStatus.DOCUMENTS_COLLECTION
        assert STATUS_ORDER[-1] is ClientStatus.WRONGLY_ADDED

    def test_every_status_is_fully_described(self):
        assert set(STATUS_LABELS) == set(ClientStatus)
        assert set(STATUS_DESCRIPTIONS) == set(ClientStatus)
        assert set(STATUS_FLAG) == set(ClientStatus)
        for status in ClientStatus:
            assert STATUS_LABELS[status].strip()
            assert STATUS_DESCRIPTIONS[status].strip()

    def test_waiting_hearing_label_changed(self):
        """Код прежний, подпись новая."""
        assert ClientStatus.WAITING_HEARING.value == "waiting_hearing"
        assert STATUS_LABELS[ClientStatus.WAITING_HEARING] == "Назначено заседание"

    def test_flags(self):
        assert STATUS_FLAG[ClientStatus.LEFT_WITHOUT_MOTION] == "action"
        assert STATUS_FLAG[ClientStatus.APPLICATION_RETURNED] == "action"
        assert STATUS_FLAG[ClientStatus.HEARING_POSTPONED] == "action"
        assert STATUS_FLAG[ClientStatus.PROCEEDINGS_TERMINATED] == "stop"
        assert STATUS_FLAG[ClientStatus.COMPLETED] == "final"
        assert STATUS_FLAG[ClientStatus.DOCUMENTS_COLLECTION] is None
        assert {flag for flag in STATUS_FLAG.values()} <= {"action", "stop", "final", None}

    def test_status_flag_helper(self):
        assert status_flag("completed") == "final"
        assert status_flag(ClientStatus.AUCTION) is None
        assert status_flag("nonexistent") is None

    def test_comment_required(self):
        assert set(COMMENT_REQUIRED) == {
            ClientStatus.PROCEEDINGS_TERMINATED,
            ClientStatus.APPLICATION_RETURNED,
            ClientStatus.LEFT_WITHOUT_MOTION,
        }
        assert is_comment_required("proceedings_terminated") is True
        assert is_comment_required(ClientStatus.LEFT_WITHOUT_MOTION) is True
        assert is_comment_required("waiting_hearing") is False
        assert is_comment_required("nonexistent") is False

    def test_comment_requirement_text(self):
        assert COMMENT_REQUIRED[ClientStatus.PROCEEDINGS_TERMINATED] == "Укажите причину прекращения"
        assert COMMENT_REQUIRED[ClientStatus.APPLICATION_RETURNED] == "Опишите требования суда"

    def test_legacy_aliases(self):
        # ``restructuring`` и ``realization`` вернулись как статусы, поэтому
        # алиас остался только для выведенного кода.
        assert LEGACY_STATUS_ALIASES == {"documents_decision": ClientStatus.CASE_NUMBER_ASSIGNED}
        for old_code in LEGACY_STATUS_ALIASES:
            assert old_code not in {status.value for status in ClientStatus}

    def test_normalize_status(self):
        assert normalize_status("documents_decision") is ClientStatus.CASE_NUMBER_ASSIGNED
        # Эти коды снова живые статусы, а не алиасы.
        assert normalize_status("restructuring") is ClientStatus.RESTRUCTURING
        assert normalize_status("realization") is ClientStatus.REALIZATION
        assert normalize_status("auction") is ClientStatus.AUCTION
        assert normalize_status(ClientStatus.COMPLETED) is ClientStatus.COMPLETED
        assert normalize_status("  waiting_hearing  ") is ClientStatus.WAITING_HEARING
        assert normalize_status("nonexistent") is None
        assert normalize_status("") is None
        assert normalize_status(None) is None

    def test_all_statuses_are_known_lowercase_codes(self):
        for status in ClientStatus:
            assert status.value == status.value.lower()
            assert normalize_status(status.value) is status


class TestGetStatusIndex:
    """_get_status_index — pure function, индекс в LINEAR_STATUS_ORDER."""

    def test_first_status(self):
        assert _get_status_index("documents_collection") == 0

    def test_last_status(self):
        assert _get_status_index("completed") == 18

    def test_middle_status(self):
        assert _get_status_index("waiting_hearing") == 6

    def test_legacy_alias(self):
        assert _get_status_index("documents_decision") == _get_status_index("case_number_assigned")

    def test_invalid_status(self):
        assert _get_status_index("nonexistent") == -1

    def test_empty_string(self):
        assert _get_status_index("") == -1

    def test_monotonic(self):
        indices = [_get_status_index(status.value) for status in LINEAR_STATUS_ORDER]
        assert indices == list(range(19))


class TestClientStatusEnum:
    """Enum corner cases."""

    def test_all_values_lowercase(self):
        for status in ClientStatus:
            assert status.value == status.value.lower()

    def test_from_string(self):
        assert ClientStatus("documents_collection") == ClientStatus.DOCUMENTS_COLLECTION

    def test_invalid_string_raises(self):
        with pytest.raises(ValueError):
            ClientStatus("invalid")

    def test_old_codes_removed(self):
        # ``documents_decision`` выведен; ``restructuring``/``realization`` снова в строю.
        with pytest.raises(ValueError):
            ClientStatus("documents_decision")

    def test_count(self):
        assert len(ClientStatus) == 24

    def test_stage_count(self):
        assert len(ClientStage) == 5

    def test_client_type_count(self):
        from app.models.enums import ClientType

        assert len(ClientType) == 2
        assert set(ClientType) == {ClientType.BEFORE_COURT, ClientType.IN_COURT}
