import { expect, test } from 'vitest';
import { newsContent, type NewsAnnouncement } from '../../src/notification-news.js';

const signal = { id: 'release', topic: 'changes' } as const;
const schedule = { subscriptions: { features: false, changes: true, maintenance: false, recommendations: false } };
const item: NewsAnnouncement = {
  ...signal,
  title: 'Изменение',
  description: 'Настройка перенесена в профиль.',
  publishedAt: '2029-01-01T00:00:00Z',
};

test('центр берёт описание только из каталога и сверяет тему и актуальную подписку', () => {
  expect(newsContent(signal, schedule, [item])).toEqual({
    title: item.title,
    message: item.description,
    subscriptionReason: 'Вы подписаны на тему «Изменения интерфейса и поведения»',
  });
  expect(newsContent(signal, undefined, [item])).toBeNull();
  expect(newsContent(signal, { subscriptions: { changes: 'true' } }, [item])).toBeNull();
  expect(newsContent({ ...signal, description: 'Подмена' }, schedule, [item])).toBeNull();
  expect(newsContent(signal, schedule, [{ ...item, topic: 'features' }])).toBeNull();
  expect(newsContent(signal, schedule, [])).toBeNull();
});

test.each(['', ' ', '<b>текст</b>', 'https://example.org', 'текст\u202e', 'а'.repeat(2049)])(
  'не показываем небезопасное или пустое описание %#',
  (description) => {
    expect(newsContent(signal, schedule, [{ ...item, description }])).toBeNull();
  },
);
