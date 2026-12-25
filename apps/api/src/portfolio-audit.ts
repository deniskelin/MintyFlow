import { scrubAuditMetadata } from './audit.js';

export type PortfolioAuditEvent = {
  category: string;
  action: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  targetUserId?: string;
  deviceId?: string | null;
};

export type PortfolioAuditDeclaration = {
  declareAudit: (event: PortfolioAuditEvent) => void;
  declareNoAudit: () => void;
};

function nonEmpty(metadata: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (value !== undefined && value !== '') result[key] = value;
  }
  return result;
}

export function normalizePortfolioAudit(event: PortfolioAuditEvent): PortfolioAuditEvent {
  const result = { ...event };
  if (result.metadata) {
    const clean = scrubAuditMetadata(nonEmpty(result.metadata));
    if (Object.keys(clean).length) result.metadata = clean;
    else delete result.metadata;
  }
  return result;
}
