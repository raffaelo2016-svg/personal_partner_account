import { useEffect, useMemo, useState } from 'react';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-lg',
  xl: 'h-24 w-24 text-2xl',
};

const DOT_CLASSES: Record<AvatarSize, string> = {
  xs: 'h-1.5 w-1.5 border',
  sm: 'h-2 w-2 border',
  md: 'h-2.5 w-2.5 border-2',
  lg: 'h-3 w-3 border-2',
  xl: 'h-4 w-4 border-2',
};

export interface AvatarProps {
  /** URL аватара. Если пусто или картинка не загрузилась — инициалы. */
  src?: string | null;
  name?: string | null;
  /** Запасной текст для инициалов (почта, название компании). */
  fallbackText?: string | null;
  size?: AvatarSize;
  /** Зелёная точка «онлайн». */
  online?: boolean;
  className?: string;
  alt?: string;
}

export function getInitials(name?: string | null, fallbackText?: string | null): string {
  const source = (name ?? '').trim();
  if (source) {
    const parts = source.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  const fallback = (fallbackText ?? '').trim();
  if (fallback) return fallback.slice(0, 2).toUpperCase();
  return '?';
}

/**
 * Единый аватар кабинета: фото, а без фото — инициалы на фирменном градиенте.
 */
export default function Avatar({
  src,
  name,
  fallbackText,
  size = 'md',
  online = false,
  className = '',
  alt,
}: AvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initials = useMemo(() => getInitials(name, fallbackText), [name, fallbackText]);
  const showImage = Boolean(src) && !failed;

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-blue-600 font-semibold leading-none text-white ${SIZE_CLASSES[size]} ${className}`}
    >
      {showImage ? (
        <img
          src={src as string}
          alt={alt ?? (name?.trim() ? `Аватар: ${name.trim()}` : 'Аватар')}
          className="h-full w-full rounded-full object-cover"
          onError={() => setFailed(true)}
          draggable={false}
        />
      ) : (
        <span aria-hidden="true" className="select-none">
          {initials}
        </span>
      )}
      {online && (
        <span
          aria-hidden="true"
          className={`absolute bottom-0 right-0 rounded-full border-white bg-emerald-500 ${DOT_CLASSES[size]}`}
        />
      )}
    </span>
  );
}
