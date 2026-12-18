import { useState } from 'react';
import { ru } from './ru';
import { Dialog, finance, clearInvite } from './finance';
import type { Portfolio } from './workspace';
import { acceptResponse, invitationResponse, type PortfolioMember } from './contracts';

function useSubmission() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return {
    submit,
    busy,
    notice: error && (
      <p role="alert" className="error">
        {error}
      </p>
    ),
  };
}

export function Accept({ token, joined }: { token: string; joined: (id: string) => void }) {
  const { busy, notice, submit } = useSubmission();
  const close = clearInvite;
  return (
    <Dialog close={close}>
      <h2>{ru.acceptInvite}</h2>
      {notice}
      <button
        disabled={busy}
        onClick={() =>
          submit(async () => {
            const result = await finance('/accept', acceptResponse, { token });
            close();
            joined(result.portfolioId);
          })
        }
      >
        {ru.acceptInvite}
      </button>
      <button className="plain" disabled={busy} onClick={close}>
        {ru.cancel}
      </button>
    </Dialog>
  );
}

type Member = PortfolioMember;
type Change = { member: Member; action: 'REVOKE' | 'TRANSFER' };
export function Sharing({ item, reload }: { item: Portfolio; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Member['role']>('VIEWER');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState('');
  const [change, setChange] = useState<Change>();
  const { submit, busy, notice } = useSubmission();
  const path = '/' + item.id;
  const close = () => {
    setLink('');
    setCopied('');
    setChange(undefined);
    setOpen(false);
  };
  const owner = item.role === 'OWNER';
  const transfer = change?.action === 'TRANSFER';
  const title = owner ? ru.sharing : ru.leave;
  function update(suffix: string, params: object) {
    void submit(async () => {
      await finance(path + suffix, null, params);
      close();
      reload();
    });
  }
  return (
    <>
      <button className="secondary" onClick={() => setOpen(true)}>
        {title}
      </button>
      {open && (
        <Dialog
          close={() => {
            if (!busy) close();
          }}
        >
          <h2>{change ? (transfer ? ru.transferOwnership : ru.removeMember) : title}</h2>
          {!owner ? (
            <>
              <p>{ru.leaveHint}</p>
              <button disabled={busy} onClick={() => update('/leave', {})}>
                {ru.leave}
              </button>
            </>
          ) : change ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                update('/members/' + change.member.id, {
                  action: change.action,
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                });
              }}
            >
              <p>{change.member.email}</p>
              {transfer && (
                <>
                  <p>{ru.transferHint}</p>
                  <label>
                    {ru.password}
                    <input type="password" autoComplete="current-password" name="password" required />
                  </label>
                  <label>
                    {ru.factor}
                    <input name="code" autoComplete="one-time-code" />
                  </label>
                  <small>{ru.optionalFactor}</small>
                </>
              )}
              <button disabled={busy}>{ru.confirm}</button>
            </form>
          ) : (
            <>
              {item.members?.map((member) => (
                <div className="member" key={member.id}>
                  <strong>{member.email}</strong>
                  <select
                    aria-label={ru.inviteRole + ' ' + member.email}
                    disabled={busy}
                    value={member.role}
                    onChange={(event) => update('/members/' + member.id, { action: event.target.value })}
                  >
                    <option value="VIEWER">{ru.roles.VIEWER}</option>
                    <option value="MANAGER">{ru.roles.MANAGER}</option>
                  </select>
                  <button className="plain" onClick={() => setChange({ member, action: 'TRANSFER' })}>
                    {ru.transferOwnership}
                  </button>
                  <button className="plain" onClick={() => setChange({ member, action: 'REVOKE' })}>
                    {ru.removeMember}
                  </button>
                </div>
              ))}
              {!link ? (
                <>
                  <label>
                    {ru.inviteRole}
                    <select value={role} onChange={(event) => setRole(event.target.value as Member['role'])}>
                      <option value="VIEWER">{ru.roles.VIEWER}</option>
                      <option value="MANAGER">{ru.roles.MANAGER}</option>
                    </select>
                  </label>
                  <small>{role === 'VIEWER' ? ru.viewerHint : ru.managerHint}</small>
                  <button
                    disabled={busy}
                    onClick={() =>
                      submit(async () => {
                        const { token } = await finance(path + '/invitations', invitationResponse, { role });
                        setLink(location.origin + '/#invite=' + token);
                        reload();
                      })
                    }
                  >
                    {ru.invite}
                  </button>
                </>
              ) : (
                <>
                  <label>
                    {ru.invitation}
                    <input value={link} readOnly onFocus={(event) => event.target.select()} />
                  </label>
                  <small>{ru.inviteHint}</small>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(link);
                        setCopied(ru.copied);
                      } catch {
                        setCopied(ru.copyHint);
                      }
                    }}
                  >
                    {ru.copy}
                  </button>
                  {copied && <p role="status">{copied}</p>}
                  <a
                    className="tg-link-button"
                    href={
                      'https://t.me/share/url?url=' +
                      encodeURIComponent(link) +
                      '&text=' +
                      encodeURIComponent(ru.inviteShareText)
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {ru.shareTelegram}
                  </a>
                  <small>{ru.shareTelegramHint}</small>
                </>
              )}
              {!!item.invites && (
                <button className="plain" disabled={busy} onClick={() => update('/revoke-invitations', {})}>
                  {ru.revokeLinks} ({item.invites})
                </button>
              )}
            </>
          )}
          {notice}
        </Dialog>
      )}
    </>
  );
}
