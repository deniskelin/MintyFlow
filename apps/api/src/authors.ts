export const ANONYMOUS_AUTHOR = 'Удалённый участник';

export const authorSelect = {
  select: { email: true, telegramAccount: { select: { username: true } } },
} as const;

type AuthorUser = {
  email: string | null;
  telegramAccount: { username: string | null } | null;
} | null;

export function authorLabel(user: AuthorUser) {
  if (!user) return ANONYMOUS_AUTHOR;
  return user.email ?? (user.telegramAccount?.username ? '@' + user.telegramAccount.username : 'Telegram');
}
