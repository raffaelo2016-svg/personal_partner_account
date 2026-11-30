import { useState } from 'react';
import { Loader2, Plus, Smile } from 'lucide-react';
import type { ChatReaction } from '../api/chat';
import { useEmojiCatalog } from '../hooks/useEmoji';
import { QUICK_REACTIONS, reactionLabel } from '../utils/reactions';
import type { ChatEmoji } from '../utils/chatText';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

interface ReactionBarProps {
  /** Агрегированные реакции сообщения; пустой список — показан только «+». */
  reactions?: readonly ChatReaction[] | null;
  /** Каталог ЮРИТЕХ для отрисовки `:code:` картинкой. */
  emojiByCode?: ReadonlyMap<string, ChatEmoji> | null;
  onToggle: (emoji: string) => void;
  /** Прижать панель к правому краю — для своих сообщений. */
  alignEnd?: boolean;
  disabled?: boolean;
}

const CUSTOM_EMOJI_TOKEN = /^:([a-z0-9_]{2,32}):$/;

const chipBase =
  'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Полоска реакций под пузырём сообщения: готовые чипы с количеством,
 * подсветка своей реакции и «+» с быстрым набором и каталогом ЮРИТЕХ.
 * Сетевую часть (оптимистичное переключение) делает экран через `onToggle`.
 */
export default function ReactionBar({
  reactions,
  emojiByCode,
  onToggle,
  alignEnd = false,
  disabled = false,
}: ReactionBarProps) {
  const list = reactions ?? [];
  const { data: customEmoji = [], isLoading, isError, refetch } = useEmojiCatalog();
  const [open, setOpen] = useState(false);
  const [showCustom, setShowCustom] = useState(false);

  const pick = (emoji: string) => {
    onToggle(emoji);
    setOpen(false);
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setShowCustom(false);
  };

  return (
    <div
      role="group"
      aria-label="Реакции на сообщение"
      className={`mt-1 flex flex-wrap items-center gap-1 ${alignEnd ? 'justify-end' : 'justify-start'}`}
    >
      {list.map((reaction) => (
        <button
          key={reaction.emoji}
          type="button"
          disabled={disabled}
          aria-pressed={reaction.me}
          aria-label={`Реакция ${reactionLabel(reaction.emoji)}, ${reaction.count}`}
          title={`Реакция ${reactionLabel(reaction.emoji)}`}
          onClick={() => pick(reaction.emoji)}
          className={`${chipBase} ${
            reaction.me
              ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
              : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
          }`}
        >
          <ReactionGlyph token={reaction.emoji} emojiByCode={emojiByCode} />
          <span className="text-[11px] font-medium tabular-nums">{reaction.count}</span>
        </button>
      ))}

      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label="Добавить реакцию"
            aria-haspopup="dialog"
            title="Добавить реакцию"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-gray-300 bg-white text-gray-400 transition-colors hover:border-gray-400 hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align={alignEnd ? 'end' : 'start'}
          side="top"
          sideOffset={6}
          aria-label="Добавить реакцию"
          className="w-64 border-gray-200 bg-white p-2 text-gray-900 shadow-xl"
        >
          <div className="flex items-center justify-between gap-1" role="group" aria-label="Быстрые реакции">
            {QUICK_REACTIONS.map(({ emoji, label }) => (
              <button
                key={emoji}
                type="button"
                title={label}
                aria-label={label}
                onClick={() => pick(emoji)}
                className="grid h-8 w-8 place-items-center rounded-lg text-lg leading-none transition-colors hover:bg-gray-100"
              >
                <span aria-hidden="true">{emoji}</span>
              </button>
            ))}
          </div>

          <div className="mt-1 border-t border-gray-100 pt-1">
            <button
              type="button"
              onClick={() => setShowCustom((value) => !value)}
              aria-expanded={showCustom}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-50"
            >
              <Smile className="h-4 w-4" />
              Эмодзи ЮРИТЕХ
            </button>

            {showCustom && (
              <div className="mt-1">
                {isLoading ? (
                  <div className="flex justify-center py-3">
                    <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
                  </div>
                ) : isError ? (
                  <div className="px-2 py-2 text-center">
                    <p className="text-xs text-gray-600">Не удалось загрузить набор ЮРИТЕХ.</p>
                    <button
                      type="button"
                      onClick={() => void refetch()}
                      className="mt-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      Повторить
                    </button>
                  </div>
                ) : customEmoji.length === 0 ? (
                  <p className="px-2 py-2 text-center text-xs text-gray-500">Набор ЮРИТЕХ пока пуст.</p>
                ) : (
                  <div className="max-h-40 overflow-y-auto">
                    <div className="grid grid-cols-6 gap-1">
                      {customEmoji.map((emoji) => (
                        <button
                          key={emoji.id}
                          type="button"
                          title={`:${emoji.code}: — ${emoji.name}`}
                          aria-label={emoji.name}
                          onClick={() => pick(`:${emoji.code}:`)}
                          className="grid h-8 w-8 place-items-center rounded-lg transition-colors hover:bg-gray-100"
                        >
                          <img
                            src={emoji.url}
                            alt={emoji.name}
                            loading="lazy"
                            draggable={false}
                            className="h-6 w-6 object-contain"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function ReactionGlyph({
  token,
  emojiByCode,
}: {
  token: string;
  emojiByCode?: ReadonlyMap<string, ChatEmoji> | null;
}) {
  const match = CUSTOM_EMOJI_TOKEN.exec(token);
  const custom = match ? emojiByCode?.get(match[1]) : undefined;
  if (custom) {
    return (
      <img
        src={custom.url}
        alt=""
        title={custom.name?.trim() || custom.code}
        draggable={false}
        className="h-4 w-4 object-contain"
      />
    );
  }
  return <span aria-hidden="true">{token}</span>;
}
