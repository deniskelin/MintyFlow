export type TourStepId = 'overview' | 'calendar' | 'accounts' | 'operation' | 'analytics';

export type TourStep = {
  id: TourStepId;
  target: string;
  placement: 'top' | 'bottom';
};

export const tourSteps: TourStep[] = [
  { id: 'overview', target: '[data-tour="overview"]', placement: 'bottom' },
  { id: 'calendar', target: '[data-tour="calendar"]', placement: 'bottom' },
  { id: 'accounts', target: '[data-tour="accounts"]', placement: 'bottom' },
  { id: 'operation', target: '[data-tour="add-operation"]', placement: 'bottom' },
  { id: 'analytics', target: '[data-tour="analytics"]', placement: 'bottom' },
];
