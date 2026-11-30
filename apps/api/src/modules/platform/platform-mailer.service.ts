import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { loadEnv } from '../../config/env';

/**
 * E-mails de la plateforme (inscription, validation, refus). Envoi direct, sans file :
 * ces messages ne relèvent d'aucun cabinet ; un échec est journalisé sans bloquer la décision.
 */
@Injectable()
export class PlatformMailer {
  private readonly logger = new Logger('PlatformMail');
  private readonly env = loadEnv();
  private readonly transporter: Transporter | null = this.env.SMTP_HOST
    ? nodemailer.createTransport({
        host: this.env.SMTP_HOST,
        port: this.env.SMTP_PORT,
        secure: this.env.SMTP_SECURE,
        auth: this.env.SMTP_USER ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASS ?? '' } : undefined,
      })
    : null;

  async send(to: string | string[], subject: string, text: string): Promise<boolean> {
    const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean);
    if (!this.transporter || recipients.length === 0) return false;
    try {
      await this.transporter.sendMail({ from: this.env.SMTP_FROM, to: recipients.join(', '), subject: `[ARCHIVA] ${subject}`, text: `${text}\n\n— L’équipe ARCHIVA` });
      return true;
    } catch (err) {
      this.logger.warn(`Envoi « ${subject} » échoué : ${(err as Error).message}`);
      return false;
    }
  }
}
