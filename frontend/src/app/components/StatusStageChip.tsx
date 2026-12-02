import { getStageColor, getStageLabel, getStatusStage } from '../data/clientStatuses';

interface Props {
  status: string;
  className?: string;
}

/**
 * Этап дела — цветной чип рядом со статусом. Нужен, чтобы админ с ходу видел,
 * где дело: в суде, в реструктуризации или уже в реализации.
 */
export default function StatusStageChip({ status, className = '' }: Props) {
  const stage = getStatusStage(status);
  if (!stage) return null;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-600 ${className}`}
    >
      <span
        className="h-1.5 w-1.5 flex-none rounded-full"
        style={{ backgroundColor: getStageColor(stage) }}
      />
      {getStageLabel(stage)}
    </span>
  );
}
