-- Индекс для внешнего ключа и выборок снимков уведомлений пользователя.
CREATE INDEX "NotificationSnapshot_userId_idx" ON "NotificationSnapshot"("userId");
