import type { AdminAuditCategory } from './admin.js';

// Подписи журнала действий используются и в API (поиск по человекочитаемым
// названиям), и в веб-интерфейсе, чтобы словарь не расходился между клиентом и сервером.
export const auditCategoryLabels = {
  auth: 'Вход и аккаунт',
  security: 'Безопасность',
  admin: 'Администрирование',
  profile: 'Профиль',
  portfolio: 'Портфели',
  accounts: 'Счета',
  sharing: 'Участники',
  operations: 'Операции',
  series: 'Регулярные операции',
  credit: 'Кредитные счета',
  calendar: 'Календарь',
  exchange: 'Импорт и экспорт',
  telegram: 'Telegram',
  data: 'Архив данных',
} as const satisfies Record<AdminAuditCategory, string>;
export type AuditCategoryLabel = keyof typeof auditCategoryLabels;

export const auditActionLabels = {
  'auth.register': 'Регистрация аккаунта',
  'auth.login': 'Вход в аккаунт',
  'auth.logout': 'Выход из аккаунта',
  'auth.password_reset': 'Сброс пароля',
  'security.totp.enable': 'Включение второго фактора',
  'security.totp.disable': 'Отключение второго фактора',
  'security.recovery_codes': 'Новые резервные коды',
  'security.passkey.add': 'Добавление Passkey',
  'security.passkey.remove': 'Удаление Passkey',
  'security.device.trust': 'Доверие устройству',
  'security.device.update': 'Изменение устройства',
  'security.device.lock': 'Блокировка приложения',
  'security.device.unlock': 'Разблокировка по PIN',
  'security.device.revoke': 'Забывание устройства',
  'security.session.revoke': 'Завершение сеанса устройства',
  'account.credentials': 'Настройка email и пароля',
  'account.email': 'Смена адреса почты',
  'account.reset': 'Сброс данных аккаунта',
  'account.delete': 'Удаление аккаунта',
  'profile.timezone': 'Смена часового пояса',
  'data.export': 'Выгрузка архива данных',
  'data.import': 'Импорт архива данных',
  'admin.user.block': 'Блокировка пользователя',
  'admin.user.unblock': 'Разблокировка пользователя',
  'admin.user.revoke_sessions': 'Завершение всех сеансов',
  'admin.user.password_reset': 'Выдача кода сброса пароля',
  'admin.user.unlink_telegram': 'Отвязка Telegram',
  'admin.user.test_telegram': 'Тестовое сообщение Telegram',
  'admin.user.role': 'Изменение роли администратора',
  'admin.registration': 'Изменение свободной регистрации',
  'admin.demo.terminate': 'Завершение демо-сессии',
  'admin.demo.cleanup': 'Очистка просроченных демо-сессий',
  'portfolio.settings': 'Настройки портфеля',
  'portfolio.archive': 'Архивация портфеля',
  'portfolio.restore': 'Восстановление портфеля',
  'portfolio.trash': 'Портфель в корзину',
  'portfolio.purge': 'Удаление портфеля навсегда',
  'portfolio.lifecycle': 'Изменение жизненного цикла портфеля',
  'category.create': 'Создание категории',
  'category.update': 'Изменение категории',
  'category.archive': 'Архивация категории',
  'category.restore': 'Восстановление категории',
  'type.create': 'Создание типа счёта',
  'type.update': 'Изменение типа счёта',
  'bank.create': 'Создание банка',
  'bank.update': 'Изменение банка',
  'bank.remove': 'Удаление банка',
  'account.create': 'Создание счёта',
  'account.update': 'Изменение счёта',
  'account.reconcile': 'Сверка остатка счёта',
  'account.archive': 'Архивация счёта',
  'account.restore': 'Восстановление счёта',
  'operation.create': 'Создание операции',
  'operation.edit': 'Изменение операции',
  'operation.payer': 'Назначение ответственного за платёж',
  'operation.order': 'Изменение порядка операций',
  'operation.confirm': 'Подтверждение операции',
  'operation.cancel': 'Отмена операции',
  'operation.refund': 'Оформление возврата',
  'operation.trash': 'Операции в корзину',
  'operation.restore': 'Восстановление операций',
  'operation.batch': 'Массовое действие с операциями',
  'transfer.create': 'Создание перевода',
  'transfer.confirm': 'Подтверждение перевода',
  'template.create': 'Создание шаблона',
  'template.remove': 'Удаление шаблона',
  'operations.import': 'Импорт операций',
  'importProfile.create': 'Создание профиля импорта',
  'importRule.create': 'Создание правила импорта',
  'importProfile.update': 'Изменение профиля импорта',
  'importRule.update': 'Изменение правила импорта',
  'importRule.order': 'Изменение порядка правил импорта',
  'importProfile.remove': 'Удаление профиля импорта',
  'importRule.remove': 'Удаление правила импорта',
  'series.create': 'Создание регулярной операции',
  'series.change': 'Изменение регулярной операции',
  'series.link': 'Связывание подписки с серией',
  'series.subscription.dismiss': 'Отклонение возможной подписки',
  'series.subscription.restore': 'Возврат отклонённой подписки',
  'credit.save': 'Настройка кредитного счёта',
  'credit.reconcile': 'Сверка кредитного счёта',
  'credit.spend': 'Сверка трат по остатку',
  'calendar.seen': 'Отметка календаря',
  'calendar.dismiss': 'Отклонение предложения календаря',
  'calendar.load': 'Загрузка производственного календаря',
  'calendar.move': 'Перенос платежа',
  'calendar.move.undo': 'Отмена переноса платежа',
  'calendar.gapRepair': 'Устранение кассового разрыва',
  'telegram.link.request': 'Запрос привязки Telegram',
  'telegram.link': 'Привязка Telegram',
  'telegram.unlink': 'Отвязка Telegram',
  'telegram.settings': 'Настройки Telegram-уведомлений',
  'telegram.portfolio_settings': 'Настройки Telegram для портфеля',
  'invitation.create': 'Создание приглашения',
  'invitation.revoke': 'Отзыв приглашений',
  'invitation.accept': 'Принятие приглашения',
  'member.change': 'Изменение участника',
  'member.leave': 'Выход из портфеля',
  'snapshot.create': 'Создание снимка плана',
  'snapshot.remove': 'Удаление снимка плана',
  'loan.plan': 'Изменение графика займа',
  'loan.prepayment': 'Досрочное погашение займа',
  'loan.debtStrategy': 'Стратегия досрочного погашения',
  'scenario.create': 'Создание сценария',
  'scenario.update': 'Изменение сценария',
  'scenario.remove': 'Удаление сценария',
  'envelope.create': 'Создание бюджета-конверта',
  'envelope.update': 'Изменение бюджета-конверта',
  'envelope.remove': 'Удаление бюджета-конверта',
  'goal.create': 'Создание цели накоплений',
  'goal.update': 'Изменение цели накоплений',
  'goal.remove': 'Удаление цели накоплений',
  'family.pledge.create': 'Создание договорённости о взносе',
  'family.pledge.update': 'Изменение договорённости о взносе',
  'family.pledge.remove': 'Удаление договорённости о взносе',
  'family.link.create': 'Привязка зачисления к взносу',
  'family.link.update': 'Изменение привязки зачисления к взносу',
  'family.link.remove': 'Отвязка зачисления от взноса',
  'goal.schedule': 'План пополнений цели',
} as const satisfies Record<string, string>;
export type AuditActionLabel = keyof typeof auditActionLabels;

export const auditTargetTypes = {
  operation: 'Операция',
  account: 'Счёт',
  userAccount: 'Аккаунт',
  goal: 'Цель',
  envelope: 'Бюджет',
  scenario: 'Сценарий',
  snapshot: 'Снимок',
  template: 'Шаблон',
  series: 'Регулярная операция',
  credit: 'Кредитный счёт',
  loan: 'Заём',
  transfer: 'Перевод',
  device: 'Устройство',
  passkey: 'Ключ доступа',
  twoFactor: 'Двухфакторная защита',
  recoveryCodes: 'Резервные коды',
  invitation: 'Приглашение',
  member: 'Участник',
  type: 'Тип счёта',
  bank: 'Банк',
  category: 'Категория',
  portfolio: 'Портфель',
  calendar: 'Платёж календаря',
  user: 'Пользователь',
  registration: 'Регистрация',
  telegram: 'Telegram',
  profile: 'Профиль',
  import: 'Импорт операций',
  entity: 'Объект',
} as const;
export type AuditTargetTypeKey = keyof typeof auditTargetTypes;

const targetPrefixMap: Readonly<Record<string, AuditTargetTypeKey>> = {
  operation: 'operation',
  account: 'account',
  goal: 'goal',
  envelope: 'envelope',
  scenario: 'scenario',
  snapshot: 'snapshot',
  template: 'template',
  series: 'series',
  credit: 'credit',
  loan: 'loan',
  transfer: 'transfer',
  invitation: 'invitation',
  member: 'member',
  type: 'type',
  bank: 'bank',
  category: 'category',
  portfolio: 'portfolio',
  calendar: 'calendar',
};

export function auditTargetTypeKey(action: string): AuditTargetTypeKey {
  if (
    action === 'account.credentials' ||
    action === 'account.email' ||
    action === 'account.reset' ||
    action === 'account.delete'
  ) {
    return 'userAccount';
  }
  if (action.startsWith('admin.user.')) return 'user';
  if (action === 'admin.registration') return 'registration';
  if (action.startsWith('auth.')) return 'userAccount';
  if (action.startsWith('security.device.') || action === 'security.session.revoke') return 'device';
  if (action.startsWith('security.passkey.')) return 'passkey';
  if (action.startsWith('security.totp.')) return 'twoFactor';
  if (action === 'security.recovery_codes') return 'recoveryCodes';
  if (action === 'operations.import') return 'import';
  if (action.startsWith('profile.')) return 'profile';
  if (action.startsWith('telegram.')) return 'telegram';
  const separator = action.indexOf('.');
  const prefix = separator > 0 ? action.slice(0, separator) : action;
  return targetPrefixMap[prefix] ?? 'entity';
}

export function auditTargetTypeLabel(action: string): string {
  return auditTargetTypes[auditTargetTypeKey(action)];
}
