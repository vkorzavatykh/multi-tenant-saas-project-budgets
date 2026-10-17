import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { type Confirm, ConfirmContext, type ConfirmOptions } from '@/lib/confirm';

/**
 * Confirmation in the browser's own modal `<dialog>`: it traps focus, makes the page behind it inert,
 * closes on Escape and gives focus back when it closes, and it needs no `<style>` element at run time,
 * which the CSP would block (architecture §9). Replaces `window.confirm`, which can't be styled.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const pending = useRef<((confirmed: boolean) => void) | null>(null);

  const confirm = useCallback<Confirm>((next) => {
    // A new question answers the one still open with "no".
    pending.current?.(false);
    setOptions(next);
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
    });
  }, []);
  const settle = useCallback((confirmed: boolean) => {
    pending.current?.(confirmed);
    pending.current = null;
    setOptions(null);
  }, []);

  return (
    <ConfirmContext value={confirm}>
      {children}
      <ConfirmDialog options={options} onSettle={settle} />
    </ConfirmContext>
  );
}

function ConfirmDialog({
  options,
  onSettle,
}: {
  options: ConfirmOptions | null;
  onSettle: (confirmed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (options && !element?.open) {
      // Focus goes to the first button, Cancel: the safe answer for a destructive action.
      element?.showModal();
    } else if (!options && element?.open) {
      element.close();
    }
  }, [options]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={options?.description ? descriptionId : undefined}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-background p-0 text-foreground shadow-lg backdrop:bg-black/40"
      onCancel={(event) => {
        // Escape: the dialog closes when the state says so, like any other answer.
        event.preventDefault();
        onSettle(false);
      }}
      onClick={(event) => {
        // The content fills the dialog, so a click on the dialog itself is on the backdrop.
        if (event.target === event.currentTarget) {
          onSettle(false);
        }
      }}
    >
      {options && (
        <div className="space-y-4 p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            {options.title}
          </h2>
          {options.description && (
            <p id={descriptionId} className="text-sm text-muted-foreground">
              {options.description}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                onSettle(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant={options.destructive ? 'destructive' : 'default'}
              onClick={() => {
                onSettle(true);
              }}
            >
              {options.confirmLabel}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
