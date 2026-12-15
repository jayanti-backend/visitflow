import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { ENV, type Env } from '../config/env.js';

export interface OutboundMessage {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class EmailChannel {
  private readonly logger = new Logger('Email');
  private transport: Transporter | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {
    if (env.SMTP_URL) this.transport = nodemailer.createTransport(env.SMTP_URL);
  }

  async send(m: OutboundMessage): Promise<void> {
    if (!this.transport) {
      this.logger.log(`[dev email] to=${m.to} subject="${m.subject}"\n${m.text}`);
      return;
    }
    await this.transport.sendMail({ from: this.env.EMAIL_FROM, to: m.to, subject: m.subject, text: m.text });
  }
}

/**
 * SMS via an HTTP gateway. Indian carriers require DLT-registered templates: the gateway is
 * expected to map `type` to the approved template id. In dev the message is logged.
 */
@Injectable()
export class SmsChannel {
  private readonly logger = new Logger('SMS');
  constructor(@Inject(ENV) private readonly env: Env) {}

  async send(to: string, text: string, type: string): Promise<void> {
    if (this.env.SMS_DRIVER === 'log' || !this.env.SMS_WEBHOOK_URL) {
      this.logger.log(`[dev sms] to=${to} type=${type}: ${text}`);
      return;
    }
    const res = await fetch(this.env.SMS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.env.SMS_WEBHOOK_TOKEN}` },
      body: JSON.stringify({ to, text, type }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`SMS gateway responded ${res.status}`);
  }
}
