import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, Smile } from 'lucide-react';
import { useEmojiCatalog } from '../hooks/useEmoji';
import {
  STANDARD_EMOJI,
  STANDARD_EMOJI_CATEGORIES,
  matchesStandardEmoji,
  type StandardEmoji,
} from '../data/standardEmoji';
import { readRecentEmoji, rememberRecentEmoji } from '../utils/emoji';

type EmojiTab = 'custom' | 'standard';

interface EmojiPickerProps {
  /** Токен для вставки: юникод-эмодзи или :code:. */
  onPick: (token: string) => void;
  disabled?: boolean;
}

export default function EmojiPicker({ onPick, disabled = false }: EmojiPickerProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<EmojiTab>('custom');
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const { data: customEmoji = [], isLoading, isError, refetch } = useEmojiCatalog();

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setRecent(readRecentEmoji());
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const filtered = useMemo(
    () => STANDARD_EMOJI.filter((emoji) => matchesStandardEmoji(emoji, query)),
    [query],
  );

  const recentEmoji = useMemo(
    () =>
      recent
        .map((char) => STANDARD_EMOJI.find((emoji) => emoji.char === char))
        .filter((emoji): emoji is StandardEmoji => Boolean(emoji)),
    [recent],
  );

  const groups = useMemo(
    () =>
      STANDARD_EMOJI_CATEGORIES.map((category) => ({
        ...category,
        items: STANDARD_EMOJI.filter((emoji) => emoji.category === category.id),
      })),
    [],
  );

  const isSearching = query.trim().length > 0;

  const pickStandard = (emoji: StandardEmoji) => {
    setRecent(rememberRecentEmoji(emoji.char));
    onPick(emoji.char);
    setOpen(false);
  };

  const pickCustom = (code: string) => {
    onPick(`:${code}:`);
    setOpen(false);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    // Enter в поиске не должен отправлять сообщение из формы чата.
    event.preventDefault();
    const first = filtered[0];
    if (first) pickStandard(first);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        title="Эмодзи"
        aria-label="Вставить эмодзи"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
        className={`p-3 border rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          open
            ? 'border-blue-300 bg-blue-50 text-blue-700'
            : 'border-gray-300 text-gray-600 hover:bg-gray-50'
        }`}
      >
        <Smile className="w-5 h-5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Выбор эмодзи"
          className="absolute bottom-full left-0 z-50 mb-2 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl"
        >
          <div className="flex gap-1 border-b border-gray-100 bg-gray-50 p-2" role="tablist" aria-label="Набор эмодзи">
            {([
              ['custom', 'ЮРИТЕХ'],
              ['standard', 'Эмодзи'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                onClick={() => setTab(value)}
                className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  tab === value ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'custom' ? (
            <div>
              {isLoading ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
                </div>
              ) : isError ? (
                <div className="px-4 py-8 text-center">
                  <p className="text-sm text-gray-600">Не удалось загрузить набор ЮРИТЕХ.</p>
                  <button
                    type="button"
                    onClick={() => void refetch()}
                    className="mt-3 text-sm font-medium text-blue-600 hover:text-blue-700"
                  >
                    Повторить
                  </button>
                </div>
              ) : customEmoji.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="text-sm text-gray-600">Набор ЮРИТЕХ пока пуст.</p>
                  <p className="mt-1 text-xs text-gray-400">Администратор добавит фирменные эмодзи в разделе «Эмодзи».</p>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto p-2">
                  <div className="grid grid-cols-6 gap-1">
                    {customEmoji.map((emoji) => (
                      <button
                        key={emoji.id}
                        type="button"
                        title={`:${emoji.code}: — ${emoji.name}`}
                        aria-label={emoji.name}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => pickCustom(emoji.code)}
                        className="grid h-11 w-11 place-items-center rounded-lg hover:bg-gray-100"
                      >
                        <img
                          src={emoji.url}
                          alt={emoji.name}
                          loading="lazy"
                          draggable={false}
                          className="h-7 w-7 object-contain"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <p className="border-t border-gray-100 px-3 py-2 text-[11px] text-gray-400">
                Фирменный набор настраивают администраторы.
              </p>
            </div>
          ) : (
            <div>
              <div className="border-b border-gray-100 p-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Поиск эмодзи..."
                    aria-label="Поиск эмодзи"
                    className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto p-2">
                {isSearching ? (
                  filtered.length === 0 ? (
                    <p className="py-8 text-center text-sm text-gray-500">Ничего не найдено.</p>
                  ) : (
                    <div className="grid grid-cols-8 gap-1">
                      {filtered.map((emoji) => (
                        <StandardEmojiButton key={emoji.char} emoji={emoji} onPick={pickStandard} />
                      ))}
                    </div>
                  )
                ) : (
                  <div className="space-y-2">
                    {recentEmoji.length > 0 && (
                      <section>
                        <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                          Часто используемые
                        </p>
                        <div className="grid grid-cols-8 gap-1">
                          {recentEmoji.map((emoji) => (
                            <StandardEmojiButton key={`recent-${emoji.char}`} emoji={emoji} onPick={pickStandard} />
                          ))}
                        </div>
                      </section>
                    )}
                    {groups.map((group) => (
                      <section key={group.id}>
                        <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                          {group.label}
                        </p>
                        <div className="grid grid-cols-8 gap-1">
                          {group.items.map((emoji) => (
                            <StandardEmojiButton key={emoji.char} emoji={emoji} onPick={pickStandard} />
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StandardEmojiButton({
  emoji,
  onPick,
}: {
  emoji: StandardEmoji;
  onPick: (emoji: StandardEmoji) => void;
}) {
  return (
    <button
      type="button"
      title={emoji.name}
      aria-label={emoji.name}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(emoji)}
      className="grid h-8 w-8 place-items-center rounded-lg text-lg leading-none hover:bg-gray-100"
    >
      {emoji.char}
    </button>
  );
}
