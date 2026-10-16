import { Module } from '@nestjs/common';
import { requiredEnv } from '../../config.js';
import { EMAIL_SENDER } from './email-sender.js';
import { SmtpEmailSender } from './smtp-email-sender.js';

const DEFAULT_FROM = 'Project Budgets <no-reply@project-budgets.test>';

@Module({
  providers: [
    {
      provide: EMAIL_SENDER,
      useFactory: () =>
        new SmtpEmailSender(requiredEnv('SMTP_URL'), process.env.EMAIL_FROM ?? DEFAULT_FROM),
    },
  ],
  exports: [EMAIL_SENDER],
})
export class EmailModule {}
