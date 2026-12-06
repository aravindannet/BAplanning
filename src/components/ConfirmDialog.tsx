import { useEffect, useRef, useState } from 'react';
import { useSwipeToClose } from '../swipeClose';
import { useWindowSound } from '../sound';
import { NumberPad } from './NumberPad';

interface Props {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  passcode?: boolean; // ask for the parent passcode
  error?: string | null;
  busy?: boolean;
  onConfirm: (passcode: string) => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, body, confirmLabel, danger, passcode, error, busy, onConfirm, onCancel }: Props) {
  const [code, setCode] = useState('');
  useWindowSound();
  const dlg = useRef<HTMLFormElement>(null);
  useSwipeToClose(dlg, onCancel);
  useEffect(() => {
    if (error) setCode(''); // a wrong passcode clears the box for another try
  }, [error]);
  const submit = () => {
    if (!busy && (!passcode || code)) onConfirm(code);
  };
  return (
    <div className="overlay" onClick={onCancel} role="alertdialog" aria-modal="true" aria-label={title}>
      <form ref={dlg} className="dialog confirm" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <button className="x-close" type="button" aria-label="Close" onClick={onCancel}>{'✕'}</button>
        <h2>{title}</h2>
        <p className="what">{body}</p>
        {passcode && (
          <>
            <input
              className="passcode"
              type="password"
              // the on-screen keys below are used instead of the iPad keyboard (a real keyboard still types)
              inputMode="none"
              autoComplete="off"
              autoFocus
              placeholder="Parent passcode"
              aria-label="Parent passcode"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <NumberPad onKey={(k) => setCode((c) => (k === '⌫' ? c.slice(0, -1) : (c + k).slice(0, 12)))} />
            {error && <div className="problem-msg" role="alert">{error}</div>}
          </>
        )}
        <button className={`bn primary${danger ? ' danger' : ''}`} type="submit" autoFocus={!passcode} disabled={busy || (passcode && !code)}>{confirmLabel}</button>
        <button className="link" type="button" onClick={onCancel}>Cancel</button>
      </form>
    </div>
  );
}
