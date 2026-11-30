/**
 * Курируемый набор стандартных эмодзи для чата кабинета.
 * Категории и подписи — на русском, поиск идёт по названию и ключевым словам.
 */

export type StandardEmojiCategoryId = 'smileys' | 'gestures' | 'documents' | 'money' | 'time';

export interface StandardEmoji {
  char: string;
  name: string;
  keywords: readonly string[];
  category: StandardEmojiCategoryId;
}

export interface StandardEmojiCategory {
  id: StandardEmojiCategoryId;
  label: string;
}

export const STANDARD_EMOJI_CATEGORIES: readonly StandardEmojiCategory[] = [
  { id: 'smileys', label: 'Смайлы' },
  { id: 'gestures', label: 'Жесты' },
  { id: 'documents', label: 'Документы' },
  { id: 'money', label: 'Деньги' },
  { id: 'time', label: 'Время' },
];

export const STANDARD_EMOJI: readonly StandardEmoji[] = [
  // Смайлы
  { char: '😀', name: 'Улыбка', keywords: ['смайл', 'радость', 'хорошо'], category: 'smileys' },
  { char: '😄', name: 'Смех', keywords: ['весело', 'радость', 'шутка'], category: 'smileys' },
  { char: '😊', name: 'Добрая улыбка', keywords: ['спасибо', 'приятно', 'мило'], category: 'smileys' },
  { char: '🙂', name: 'Спокойствие', keywords: ['нормально', 'улыбка', 'ок'], category: 'smileys' },
  { char: '😉', name: 'Подмигивание', keywords: ['шутка', 'намёк', 'игриво'], category: 'smileys' },
  { char: '😍', name: 'Восторг', keywords: ['любовь', 'нравится', 'сердце'], category: 'smileys' },
  { char: '🤔', name: 'Размышление', keywords: ['думаю', 'вопрос', 'сомнение'], category: 'smileys' },
  { char: '😅', name: 'Неловкость', keywords: ['смех', 'пот', 'неудобно'], category: 'smileys' },
  { char: '😢', name: 'Грусть', keywords: ['слеза', 'жаль', 'печаль'], category: 'smileys' },
  { char: '😭', name: 'Плач', keywords: ['слёзы', 'рыдаю', 'грусть'], category: 'smileys' },
  { char: '😡', name: 'Злость', keywords: ['гнев', 'недоволен', 'красный'], category: 'smileys' },
  { char: '😴', name: 'Сон', keywords: ['устал', 'спать', 'ночь'], category: 'smileys' },
  { char: '🤯', name: 'Шок', keywords: ['взрыв', 'мозг', 'удивление'], category: 'smileys' },
  { char: '😎', name: 'Уверенность', keywords: ['очки', 'круто', 'спокойно'], category: 'smileys' },
  { char: '🥳', name: 'Праздник', keywords: ['успех', 'поздравляю', 'победа'], category: 'smileys' },
  { char: '🤗', name: 'Обнимаю', keywords: ['поддержка', 'тепло', 'спасибо'], category: 'smileys' },
  { char: '😌', name: 'Облегчение', keywords: ['спокойствие', 'выдох', 'хорошо'], category: 'smileys' },
  { char: '🙃', name: 'Ирония', keywords: ['перевёрнутая улыбка', 'сарказм', 'шутка'], category: 'smileys' },

  // Жесты
  { char: '👍', name: 'Палец вверх', keywords: ['отлично', 'ок', 'согласен'], category: 'gestures' },
  { char: '👎', name: 'Палец вниз', keywords: ['против', 'не согласен', 'плохо'], category: 'gestures' },
  { char: '👏', name: 'Аплодисменты', keywords: ['браво', 'молодец', 'хлопаю'], category: 'gestures' },
  { char: '🙌', name: 'Руки вверх', keywords: ['ура', 'получилось', 'радость'], category: 'gestures' },
  { char: '🙏', name: 'Спасибо', keywords: ['благодарю', 'прошу', 'пожалуйста'], category: 'gestures' },
  { char: '🤝', name: 'Рукопожатие', keywords: ['договорились', 'партнёры', 'сделка'], category: 'gestures' },
  { char: '✌️', name: 'Виктория', keywords: ['мир', 'победа', 'привет'], category: 'gestures' },
  { char: '👌', name: 'Ок', keywords: ['отлично', 'точно', 'согласен'], category: 'gestures' },
  { char: '💪', name: 'Сила', keywords: ['держись', 'справимся', 'мышца'], category: 'gestures' },
  { char: '🫡', name: 'Честь', keywords: ['принято', 'слушаюсь', 'есть'], category: 'gestures' },
  { char: '🤙', name: 'Позвони', keywords: ['связь', 'телефон', 'перезвони'], category: 'gestures' },
  { char: '👋', name: 'Привет', keywords: ['пока', 'здравствуйте', 'рука'], category: 'gestures' },

  // Документы
  { char: '📄', name: 'Документ', keywords: ['файл', 'лист', 'бумага'], category: 'documents' },
  { char: '📑', name: 'Страницы', keywords: ['закладка', 'файл', 'документ'], category: 'documents' },
  { char: '📋', name: 'Список', keywords: ['план', 'чек-лист', 'перечень'], category: 'documents' },
  { char: '📌', name: 'Закрепить', keywords: ['важно', 'канцелярская кнопка', 'метка'], category: 'documents' },
  { char: '📎', name: 'Скрепка', keywords: ['вложение', 'файл', 'прикрепить'], category: 'documents' },
  { char: '✍️', name: 'Подпись', keywords: ['подписать', 'письмо', 'рука'], category: 'documents' },
  { char: '🖊️', name: 'Ручка', keywords: ['заполнить', 'подпись', 'бланк'], category: 'documents' },
  { char: '🖋️', name: 'Перо', keywords: ['договор', 'подпись', 'контракт'], category: 'documents' },
  { char: '📝', name: 'Заметка', keywords: ['записи', 'пометка', 'блокнот'], category: 'documents' },
  { char: '📊', name: 'График', keywords: ['аналитика', 'отчёт', 'диаграмма'], category: 'documents' },
  { char: '📈', name: 'Рост', keywords: ['динамика', 'вверх', 'успех'], category: 'documents' },
  { char: '📉', name: 'Падение', keywords: ['снижение', 'вниз', 'динамика'], category: 'documents' },
  { char: '🗂️', name: 'Архив', keywords: ['папки', 'каталог', 'дела'], category: 'documents' },
  { char: '📁', name: 'Папка', keywords: ['файлы', 'каталог', 'архив'], category: 'documents' },
  { char: '📂', name: 'Открытая папка', keywords: ['документы', 'файлы', 'каталог'], category: 'documents' },
  { char: '⚖️', name: 'Весы', keywords: ['закон', 'юстиция', 'суд', 'право'], category: 'documents' },
  { char: '🏛️', name: 'Суд', keywords: ['здание', 'госорган', 'заседание'], category: 'documents' },
  { char: '🔍', name: 'Поиск', keywords: ['проверка', 'лупа', 'найти'], category: 'documents' },
  { char: '✅', name: 'Готово', keywords: ['галочка', 'выполнено', 'ок'], category: 'documents' },
  { char: '❌', name: 'Отмена', keywords: ['крестик', 'нет', 'ошибка'], category: 'documents' },
  { char: '⚠️', name: 'Внимание', keywords: ['предупреждение', 'важно', 'риск'], category: 'documents' },
  { char: '📞', name: 'Звонок', keywords: ['телефон', 'связь', 'позвонить'], category: 'documents' },
  { char: '🖨️', name: 'Печать', keywords: ['принтер', 'распечатать', 'копия'], category: 'documents' },

  // Деньги
  { char: '💰', name: 'Деньги', keywords: ['мешок', 'доход', 'оплата'], category: 'money' },
  { char: '💸', name: 'Расходы', keywords: ['платёж', 'списание', 'деньги'], category: 'money' },
  { char: '💵', name: 'Наличные', keywords: ['деньги', 'купюра', 'оплата'], category: 'money' },
  { char: '💳', name: 'Карта', keywords: ['оплата', 'банк', 'платёж'], category: 'money' },
  { char: '🏦', name: 'Банк', keywords: ['финансы', 'отделение', 'счёт'], category: 'money' },
  { char: '💎', name: 'Ценность', keywords: ['премиум', 'дорого', 'качество'], category: 'money' },
  { char: '🪙', name: 'Монета', keywords: ['финансы', 'деньги', 'рубль'], category: 'money' },
  { char: '🧾', name: 'Чек', keywords: ['квитанция', 'оплата', 'расход'], category: 'money' },
  { char: '💼', name: 'Работа', keywords: ['бизнес', 'портфель', 'офис'], category: 'money' },
  { char: '🤑', name: 'Прибыль', keywords: ['выгода', 'доход', 'деньги'], category: 'money' },
  { char: '💶', name: 'Евро', keywords: ['валюта', 'деньги', 'оплата'], category: 'money' },
  { char: '📤', name: 'Отправить', keywords: ['платёж', 'перевод', 'загрузить'], category: 'money' },

  // Время
  { char: '⏰', name: 'Будильник', keywords: ['срочно', 'дедлайн', 'время'], category: 'time' },
  { char: '⏳', name: 'Ожидание', keywords: ['время', 'песочные часы', 'подождите'], category: 'time' },
  { char: '⌛', name: 'Песочные часы', keywords: ['срок', 'время', 'ожидание'], category: 'time' },
  { char: '⏱️', name: 'Секундомер', keywords: ['быстро', 'время', 'замер'], category: 'time' },
  { char: '🕐', name: 'Час', keywords: ['время', 'часы', 'ровно'], category: 'time' },
  { char: '🕒', name: 'Три часа', keywords: ['время', 'часы', 'встреча'], category: 'time' },
  { char: '📅', name: 'Календарь', keywords: ['дата', 'срок', 'день'], category: 'time' },
  { char: '📆', name: 'Календарь на месяц', keywords: ['график', 'дата', 'план'], category: 'time' },
  { char: '🗓️', name: 'Расписание', keywords: ['дата', 'план', 'календарь'], category: 'time' },
  { char: '🔔', name: 'Уведомление', keywords: ['напоминание', 'звонок', 'важно'], category: 'time' },
  { char: '🚀', name: 'Быстро', keywords: ['старт', 'запуск', 'ракета'], category: 'time' },
  { char: '⚡', name: 'Срочно', keywords: ['молния', 'быстро', 'энергия'], category: 'time' },
  { char: '🔄', name: 'Обновление', keywords: ['повтор', 'цикл', 'заново'], category: 'time' },
  { char: '🌙', name: 'Ночь', keywords: ['вечер', 'луна', 'поздно'], category: 'time' },
  { char: '☀️', name: 'День', keywords: ['утро', 'солнце', 'светло'], category: 'time' },
];

/** Поиск по названию, ключевым словам и самому символу. */
export function matchesStandardEmoji(emoji: StandardEmoji, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  if (emoji.char === query.trim()) return true;
  if (emoji.name.toLowerCase().includes(normalized)) return true;
  return emoji.keywords.some((keyword) => keyword.toLowerCase().includes(normalized));
}
