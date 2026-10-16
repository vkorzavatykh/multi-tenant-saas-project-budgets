export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Sends email: SMTP to Mailpit locally (ADR-019). */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
