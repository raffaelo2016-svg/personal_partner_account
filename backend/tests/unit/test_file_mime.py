from app.validation.files import normalize_mime_type


def test_телефон_не_сообщил_тип_файла_принимаем_по_расширению():
    assert normalize_mime_type("паспорт.pdf", None) == "application/pdf"
    assert normalize_mime_type("паспорт.pdf", "") == "application/pdf"
    assert normalize_mime_type("паспорт.pdf", "application/octet-stream") == "application/pdf"


def test_фото_без_типа_получает_канонический_mime():
    assert normalize_mime_type("IMG_0001.jpg", "application/octet-stream") == "image/jpeg"
    assert normalize_mime_type("сканирование.png", None) == "image/png"


def test_документы_word_без_типа_принимаются():
    assert (
        normalize_mime_type("договор.docx", None)
        == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    assert normalize_mime_type("акт.doc", "application/octet-stream") == "application/msword"


def test_неверный_тип_по_прежнему_отклоняется():
    assert normalize_mime_type("паспорт.pdf", "text/plain") is None
    assert normalize_mime_type("паспорт.pdf", "image/jpeg") is None


def test_неизвестное_расширение_без_типа_отклоняется():
    assert normalize_mime_type("virus.exe", "application/octet-stream") is None
