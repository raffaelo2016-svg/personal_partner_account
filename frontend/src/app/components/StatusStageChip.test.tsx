import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import StatusStageChip from './StatusStageChip';
import { getStageLabel, getStatusStage } from '../data/clientStatuses';

afterEach(cleanup);

describe('StatusStageChip', () => {
  it('показывает этап по статусу', () => {
    render(<StatusStageChip status="plan_execution" />);
    expect(screen.getByText(getStageLabel('restructuring'))).toBeInTheDocument();
  });

  it('показывает этап «В суде» для остановок', () => {
    render(<StatusStageChip status="left_without_motion" />);
    expect(screen.getByText('В суде')).toBeInTheDocument();
  });

  it('понимает старый код статуса', () => {
    render(<StatusStageChip status="realization" />);
    expect(screen.getByText('Реализация')).toBeInTheDocument();
  });

  it('ничего не рисует для неизвестного статуса', () => {
    const { container } = render(<StatusStageChip status="unknown_status" />);
    expect(container).toBeEmptyDOMElement();
    expect(getStatusStage('unknown_status')).toBeNull();
  });
});
