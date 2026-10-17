import { createContext, useContext } from 'react';

export interface ConfirmOptions {
  title: string;
  description?: string;
  /** The confirming button's label: what will happen, such as "Remove". */
  confirmLabel: string;
  /** Styles the confirming button as destructive. */
  destructive?: boolean;
}

/** Asks for confirmation in a modal dialog; resolves to true only when the user confirms. */
export type Confirm = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<Confirm | null>(null);

export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) {
    throw new Error('useConfirm needs a ConfirmProvider above it');
  }
  return confirm;
}
