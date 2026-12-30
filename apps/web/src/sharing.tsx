import { Users } from 'lucide-react';
import { useState, useEffect } from 'react';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Dialog } from './finance';
import { portfolioClient } from './portfolio-client';
import type { Portfolio } from './workspace';
import type { PortfolioMember } from './contracts';
import { useAppRouter } from './routing/app-router';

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
  const router = useAppRouter();
  const { busy, notice, submit } = useSubmission();
  const close = () => {
    router.clearInviteHash(token);
  };
  return (
    <Dialog close={close}>
      <h2>{accountsRu.acceptInvite}</h2>
      {notice}
      <button
        disabled={busy}
        onClick={() =>
          submit(async () => {
            const result = await portfolioClient.acceptInvitation(token);
            close();
            joined(result.portfolioId);
          })
        }
      >
        {accountsRu.acceptInvite}
      </button>
      <button className="plain" disabled={busy} onClick={close}>
        {ru.cancel}
      </button>
    </Dialog>
  );
}

type Member = PortfolioMember;
type Change = { member: Member; action: 'REVOKE' | 'TRANSFER' };
export function Sharing({
  requested,
  item,
  reload,
  onOpen,
}: {
  requested: boolean;
  item: Portfolio;
  reload: () => void;
  onOpen?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Member['role']>('VIEWER');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState('');
  const [change, setChange] = useState<Change>();
  const { submit, busy, notice } = useSubmission();
  const close = () => {
    setLink('');
    setCopied('');
    setChange(undefined);
    setOpen(false);
  };
  const owner = item.role === 'OWNER';
  useEffect(() => {
    if (requested && owner) setOpen(true);
  }, [requested, owner]);
  const transfer = change?.action === 'TRANSFER';
  const title = owner ? accountsRu.sharing : accountsRu.leave;
  function update(action: () => Promise<void>) {
    void submit(async () => {
      await action();
      close();
      reload();
    });
  }
  return (
    <>
      <button
        className="secondary portfolio-short"
        aria-label={title}
        title={title}
        onClick={() => {
          onOpen?.();
          setOpen(true);
        }}
      >
        <Users size={18} />
        <span>{title}</span>
      </button>
      {open && (
        <Dialog
          close={() => {
            if (!busy) close();
          }}
        >
          <h2>{change ? (transfer ? accountsRu.transferOwnership : accountsRu.removeMember) : title}</h2>
          {!owner ? (
            <>
              <p>{accountsRu.leaveHint}</p>
              <button disabled={busy} onClick={() => update(() => portfolioClient.leavePortfolio(item.id))}>
                {accountsRu.leave}
              </button>
            </>
          ) : change ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                update(() =>
                  portfolioClient.changeMember(item.id, change.member.id, {
                    action: change.action,
                    ...Object.fromEntries(new FormData(e.currentTarget)),
                  }),
                );
              }}
            >
              <p>{change.member.email}</p>
              {transfer && (
                <>
                  <p>{accountsRu.transferHint}</p>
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
                    aria-label={accountsRu.inviteRole + ' ' + member.email}
                    disabled={busy}
                    value={member.role}
                    onChange={(event) =>
                      update(() => portfolioClient.changeMember(item.id, member.id, { action: event.target.value }))
                    }
                  >
                    <option value="VIEWER">{ru.roles.VIEWER}</option>
                    <option value="MANAGER">{ru.roles.MANAGER}</option>
                  </select>
                  <button className="plain" onClick={() => setChange({ member, action: 'TRANSFER' })}>
                    {accountsRu.transferOwnership}
                  </button>
                  <button className="plain" onClick={() => setChange({ member, action: 'REVOKE' })}>
                    {accountsRu.removeMember}
                  </button>
                </div>
              ))}
              {!link ? (
                <>
                  <label>
                    {accountsRu.inviteRole}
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
                        const { token } = await portfolioClient.createInvitation(item.id, { role });
                        setLink(location.origin + '/#invite=' + token);
                        reload();
                      })
                    }
                  >
                    {accountsRu.invite}
                  </button>
                </>
              ) : (
                <>
                  <label>
                    {accountsRu.invitation}
                    <input value={link} readOnly onFocus={(event) => event.target.select()} />
                  </label>
                  <small>{accountsRu.inviteHint}</small>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(link);
                        setCopied(accountsRu.copied);
                      } catch {
                        setCopied(accountsRu.copyHint);
                      }
                    }}
                  >
                    {accountsRu.copy}
                  </button>
                  {copied && <p role="status">{copied}</p>}
                  <a
                    className="tg-link-button"
                    href={
                      'https://t.me/share/url?url=' +
                      encodeURIComponent(link) +
                      '&text=' +
                      encodeURIComponent(accountsRu.inviteShareText)
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {accountsRu.shareTelegram}
                  </a>
                  <small>{accountsRu.shareTelegramHint}</small>
                </>
              )}
              {!!item.invites && (
                <button
                  className="plain"
                  disabled={busy}
                  onClick={() => update(() => portfolioClient.revokeInvitations(item.id))}
                >
                  {accountsRu.revokeLinks} ({item.invites})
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
