/** Подготовка фото профиля: проверка файла и центр-кроп в квадрат 512×512 JPEG. */

export const AVATAR_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_OUTPUT_SIZE = 512;

export function isAllowedAvatarType(file: File): boolean {
  return (AVATAR_ALLOWED_TYPES as readonly string[]).includes(file.type);
}

export function validateAvatarFile(file: File): string | null {
  if (!isAllowedAvatarType(file)) return 'Можно загрузить JPEG, PNG или WebP';
  if (file.size > AVATAR_MAX_BYTES) return 'Файл больше 5 МБ';
  return null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Не удалось прочитать изображение'));
    image.src = src;
  });
}

/**
 * Обрезает изображение по центру до квадрата и отдаёт JPEG нужного размера.
 */
export async function centerCropSquareJpeg(
  file: File,
  size: number = AVATAR_OUTPUT_SIZE,
  quality = 0.9,
): Promise<Blob> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    if (!sourceWidth || !sourceHeight) throw new Error('Не удалось прочитать изображение');

    const side = Math.min(sourceWidth, sourceHeight);
    const sourceX = Math.floor((sourceWidth - side) / 2);
    const sourceY = Math.floor((sourceHeight - side) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Браузер не поддерживает обработку изображений');

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, sourceX, sourceY, side, side, 0, 0, size, size);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', quality);
    });
    if (!blob) throw new Error('Не удалось подготовить фото');
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function squareJpegFile(blob: Blob): File {
  return new File([blob], 'avatar.jpg', { type: 'image/jpeg' });
}
