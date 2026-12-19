import { useEffect, useState, type FormEvent } from 'react';
import { adminUsersSchema, type AdminUser, type AdminUsers } from './contracts';
import { AccountRequestError, accountRequest } from './account-request';
import { ru } from './ru';

type Pending = { user: AdminUser; next: boolean };

function userLabel(user: AdminUser) {
  return user.email ?? (user.telegramUsername ? '@' + user.telegramUsername : ru.telegramAccount);
}

function requestError(error: unknown, fallback: string) {
  if (error instanceof AccountRequestError) {
    if (error.status === 429) return ru.tooMany;
    if (error.status === 401) return ru.confirmError;
    if (error.status === 409) return error.message || ru.dangerAdminDemoteLast;
    if (error.status === 403) return error.message || ru.connectionError;
    if (error.message) return error.message;
  }
  return fallback;
}

export function AdminSettings({
  currentUserId,
  refreshSession,
}: {
  currentUserId: string;
  refreshSession: () => Promise<void>;
}) {
  const [data, setData] = useState<AdminUsers>();
  const [pending, setPending] = useState<Pending>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      setData(await accountRequest('admin/users', adminUsersSchema));
    } catch (e) {
      setError(requestError(e, ru.adminLoadFailed));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function select(next?: Pending) {
    setError('');
    setMessage('');
    setPending(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending || !data) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      await accountRequest('admin/users/' + pending.user.id + '/role', null, {
        isAdmin: pending.next,
        ...(data.requiresPassword ? { password: values.password } : {}),
        ...(data.totp ? { code: values.code } : {}),
      });
      const selfDemotion = pending.user.id === currentUserId && !pending.next;
      setPending(undefined);
      if (selfDemotion) {
        await refreshSession();
        return;
      }
      setMessage(ru.adminSaved);
      await load();
      await refreshSession();
    } catch (e) {
      setError(requestError(e, ru.connectionError));
    } finally {
      setBusy(false);
    }
  }

  if (pending && data) {
    const label = userLabel(pending.user);
    return (
      <form
        className="admin-confirm"
        key={(pending.next ? 'grant-' : 'revoke-') + pending.user.id}
        onSubmit={submit}
      >
        <h1>{pending.next ? ru.adminGrantTitle : ru.adminRevokeTitle}</h1>
        <p>
          <strong>{label}</strong>
        </p>
        <p>{pending.next ? ru.adminGrantConfirm : ru.adminRevokeConfirm}</p>
        {data.requiresPassword ? (
          <label>
            {ru.password}
            <input type="password" name="password" required autoComplete="current-password" />
          </label>
        ) : (
          <p className="danger-note">{ru.dangerTelegramConfirm}</p>
        )}
        {data.totp && (
          <label>
            {ru.factor}
            <input name="code" required autoComplete="one-time-code" />
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy}>{busy ? ru.wait : ru.confirm}</button>
        <button type="button" className="plain" disabled={busy} onClick={() => select()}>
          {ru.back}
        </button>
      </form>
    );
  }

  const adminCount = data?.users.filter((item) => item.isAdmin).length ?? 0;
  return (
    <section className="admin-settings">
      <h1>{ru.settingsAdmin}</h1>
      <p>{ru.adminHint}</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="success" role="status">
          {message}
        </p>
      )}
      {!data && !error && <p role="status">{ru.checking}</p>}
      {!data && error && (
        <button className="secondary" onClick={() => void load()}>
          {ru.retry}
        </button>
      )}
      {data && (
        <div className="admin-list">
          {data.users.map((item) => {
            const last = item.isAdmin && adminCount <= 1;
            return (
              <div className="admin-user" key={item.id}>
                <div className="admin-user-head">
                  <strong>{userLabel(item)}</strong>
                  {item.isAdmin && <span className="badge">{ru.admin}</span>}
                  {item.id === currentUserId && <small>{ru.adminYou}</small>}
                </div>
                <button
                  type="button"
                  className={item.isAdmin ? 'plain error' : 'secondary'}
                  disabled={last}
                  onClick={() => select({ user: item, next: !item.isAdmin })}
                >
                  {item.isAdmin ? ru.adminRevoke : ru.adminGrant}
                </button>
                {last && (
                  <small className="error" role="note">
                    {ru.dangerAdminDemoteLast}
                  </small>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
