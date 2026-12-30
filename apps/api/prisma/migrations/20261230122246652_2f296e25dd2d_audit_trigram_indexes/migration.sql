-- Поиск по журналу действий и имени устройства использует ILIKE '%...%'.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "AuditEvent_action_idx" ON "AuditEvent" USING GIN ("action" gin_trgm_ops);
CREATE INDEX "AuditEvent_category_idx" ON "AuditEvent" USING GIN ("category" gin_trgm_ops);
CREATE INDEX "AuditEvent_entityId_idx" ON "AuditEvent" USING GIN ("entityId" gin_trgm_ops);
CREATE INDEX "AuditEvent_ip_idx" ON "AuditEvent" USING GIN ("ip" gin_trgm_ops);
CREATE INDEX "AuditEvent_userAgent_idx" ON "AuditEvent" USING GIN ("userAgent" gin_trgm_ops);
CREATE INDEX "Device_name_idx" ON "Device" USING GIN (name gin_trgm_ops);
