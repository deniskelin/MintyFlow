import type { AuditDevice, AuditFilterOption, AuditOwnResponse, AuditPage, AuditRange } from '../contracts';
export type JournalFilterOption = AuditFilterOption;
import type { AuditFilterState } from '../audit-journal';
import type { PeriodRange } from '../period';

export type JournalActorType = 'user' | 'self' | 'admin' | 'system';

export type JournalEventActor = {
  type: JournalActorType;
  id?: string;
  label: string;
};

export type JournalEventAction = {
  code: string;
  label: string;
};

export type JournalEventCategory = {
  code: string;
  label: string;
};

export type JournalEventTarget = {
  type: string;
  label: string;
  id: string;
};

export type JournalEventPortfolio = {
  id: string;
  name: string;
};

export type JournalEventDevice = {
  label: string;
  forgotten: boolean;
};

export type JournalEventResult = {
  code: string;
  label: string;
};

export type JournalEventView = {
  id: string;
  occurredAt: string;
  actor: JournalEventActor;
  action: JournalEventAction;
  category: JournalEventCategory;
  target: JournalEventTarget | null;
  portfolios: JournalEventPortfolio[];
  device: JournalEventDevice;
  result: JournalEventResult;
  ip: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown> | null;
};

export type JournalPortfolioInput = {
  id: string;
  name: string;
};

export type JournalPortfolio = JournalPortfolioInput & {
  archived: boolean;
};

export type JournalProps = {
  userId: string;
  admin?: boolean | 'global';
  portfolios?: JournalPortfolioInput[];
  title?: string;
  hint?: string;
  reloadKey?: number | undefined;
};

export type JournalLabelContext = {
  global?: boolean;
  userId: string;
  portfolios: readonly JournalPortfolioInput[];
  devices: readonly AuditDevice[];
};

export type JournalTableProps = {
  events: JournalEventView[];
  onOpen: (event: JournalEventView) => void;
  selectedId?: string | null | undefined;
};

export type JournalDetailsProps = {
  event: JournalEventView | undefined;
  onClose: () => void;
};

export type JournalFilterState = AuditFilterState;
export type JournalData = AuditOwnResponse | AuditPage;
export type JournalRange = AuditRange | null | undefined;
export type JournalPeriod = PeriodRange;
