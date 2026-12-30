-- Индексы для внешних ключей, каскадных операций, очистки и фильтров журнала.
CREATE INDEX "AuditEvent_portfolioIds_idx" ON "AuditEvent" USING GIN ("portfolioIds");
CREATE INDEX "TelegramDelivery_portfolioId_idx" ON "TelegramDelivery"("portfolioId");
CREATE INDEX "TelegramDelivery_createdAt_idx" ON "TelegramDelivery"("createdAt");
CREATE INDEX "TelegramLoginRequest_userId_idx" ON "TelegramLoginRequest"("userId");
CREATE INDEX "Operation_accountId_idx" ON "Operation"("accountId");
CREATE INDEX "Operation_categoryId_idx" ON "Operation"("categoryId");
CREATE INDEX "Operation_authorId_idx" ON "Operation"("authorId");
CREATE INDEX "RecurringSeries_authorId_idx" ON "RecurringSeries"("authorId");
CREATE INDEX "OperationChange_authorId_idx" ON "OperationChange"("authorId");
CREATE INDEX "CategorySplit_categoryId_idx" ON "CategorySplit"("categoryId");
CREATE INDEX "Payment_authorId_idx" ON "Payment"("authorId");
CREATE INDEX "PasswordReset_userId_idx" ON "PasswordReset"("userId");
CREATE INDEX "ImportProfile_accountId_idx" ON "ImportProfile"("accountId");
CREATE INDEX "Notification_operationId_idx" ON "Notification"("operationId");
CREATE INDEX "ChannelDelivery_portfolioId_idx" ON "ChannelDelivery"("portfolioId");
CREATE INDEX "ChannelDelivery_occurredAt_idx" ON "ChannelDelivery"("occurredAt");
CREATE INDEX "SyncCommand_createdAt_idx" ON "SyncCommand"("createdAt");
