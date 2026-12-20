import {
  addAccount,
  apiGet,
  apiPost,
  confirmTransfer,
  createPortfolio,
  expect,
  getPortfolio,
  test,
} from './fixtures.mjs';

test('a later insurance amendment preserves the prepayment account and invalidates obsolete previews', async ({
  user,
}) => {
  const { api } = user;
  const { id } = await createPortfolio(api, { name: 'Страховка и досрочный платёж' });
  const account = (name, base, balance) => addAccount(api, id, { name, base, balance });
  const source = await account('Основной', 'CASH', '1000');
  const reserve = await account('Резерв', 'SAVINGS', '1200');
  const loan = await account('Кредит', 'LOAN', '-1200');
  const path = '/api/portfolios/' + id + '/loans/' + loan.id;
  const post = (suffix, body) => apiPost(api, path + suffix, body);
  const date = '2026-12-12';
  const base = {
    sourceId: source.id,
    revision: 0,
    reason: 'Исходный график',
    terms: {
      mode: 'quick',
      method: 'ANNUITY',
      annual: '0',
      basis: '365',
      weekend: 'KEEP',
      rounding: 'HALF_UP',
      start: date,
      amount: '1200',
      firstDue: '2027-01-12',
      months: '4',
      payment: '',
      original: '',
      issued: '',
      history: '',
      rates: '',
    },
    rows: [1, 2, 3, 4].map((month) => ({
      due: '2027-0' + month + '-12',
      principal: '30000',
      interest: '0',
      fee: '0',
    })),
  };
  const apply = async (proposal) => {
    const { token } = await post('/preview', proposal);
    await post('/apply', { ...proposal, token });
  };
  await apply(base);
  const insurance = {
    ...base,
    revision: 1,
    amendment: { kind: 'INSURANCE', effective: '2027-01-01', amount: '500' },
  };
  const stale = await post('/preview', insurance);
  const extra = { sourceId: reserve.id, date, amount: '60000' };
  const review = await post('/prepayment/preview', extra);
  await post('/prepayment/apply', { ...extra, token: review.token, strategy: 'term' });
  const conflict = await api.post(path + '/apply', { data: { ...insurance, token: stale.token } });
  expect(conflict.status()).toBe(409);
  await apply({ ...insurance, revision: 2 });
  const plan = await apiGet(api, path);
  expect(plan.rows.map((r) => r.fee)).toEqual(['0', '500', '0']);
  const payments = (await getPortfolio(api, id)).rows.filter(
    (r) => r.date === date && r.transfer === 'LOAN_PAYMENT',
  );
  expect(payments).toHaveLength(1);
  await confirmTransfer(api, payments[0].group, { date, amount: '600' });
  const after = await getPortfolio(api, id);
  const balance = (account) => after.accounts.find((a) => a.id === account.id).balance;
  expect(balance(reserve)).toBe('60000');
  expect(balance(source)).toBe('100000');
  expect(balance(loan)).toBe('-60000');
});
