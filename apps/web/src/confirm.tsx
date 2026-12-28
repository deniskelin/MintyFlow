import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { Dialog } from './finance';
import { ru } from './ru';

export type ConfirmOptions = {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
};
type Request = ConfirmOptions & { resolve: (value: boolean) => void };
type Confirm = (options: ConfirmOptions | string) => Promise<boolean>;

const ConfirmContext = createContext<Confirm>(() => Promise.resolve(false));

export function useConfirm() {
  return useContext(ConfirmContext);
}

// Единственное место для подтверждающих окон: короткое решение, без вложенных шагов и форм.
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request>();
  const active = useRef<Request | undefined>(undefined);
  function finish(value: boolean) {
    const current = active.current;
    active.current = undefined;
    setRequest(undefined);
    current?.resolve(value);
  }
  const confirm = useRef<Confirm>((options) => {
    const value = typeof options === 'string' ? { message: options } : options;
    active.current?.resolve(false);
    return new Promise((resolve) => {
      const next = { ...value, resolve };
      active.current = next;
      setRequest(next);
    });
  });
  return (
    <ConfirmContext value={confirm.current}>
      {children}
      {request && (
        <Dialog
          className="confirm-dialog"
          title={request.title ?? ru.confirm}
          description={request.message}
          initialFocus=".confirm-actions .secondary"
          close={() => finish(false)}
          size="sm"
        >
          <div className="confirm-actions">
            <button type="button" className="secondary" onClick={() => finish(false)}>
              {request.cancelLabel ?? ru.cancel}
            </button>
            <button type="button" onClick={() => finish(true)}>
              {request.confirmLabel ?? ru.confirm}
            </button>
          </div>
        </Dialog>
      )}
    </ConfirmContext>
  );
}
