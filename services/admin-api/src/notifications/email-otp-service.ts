import nodemailer from 'nodemailer';
import type { AdminOtpPurpose } from '../domain/staff-store';

export type EmailTransportName = 'brevo_api' | 'smtp' | 'dev_console' | 'none';

export interface EmailDeliveryResult {
  ok: boolean;
  transport: EmailTransportName;
  statusCode?: number;
  messageId?: string;
  errorClass?: string;
}

export interface AdminEmailSender {
  sendOtp(input: {
    toEmail: string;
    otpCode: string;
    purpose: AdminOtpPurpose;
  }): Promise<boolean>;
  sendOtpDetailed?(input: {
    toEmail: string;
    otpCode: string;
    purpose: AdminOtpPurpose;
  }): Promise<EmailDeliveryResult>;
  sendDiagnosticEmail?(input: { toEmail: string }): Promise<EmailDeliveryResult>;
  sendSupportReply?(input: {
    toEmail: string;
    ticketId: string;
    subject: string;
    bodyText: string;
  }): Promise<EmailDeliveryResult>;
}

export function maskEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return '***';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  return `${local[0]}***@${domain}`;
}

export class BrevoAdminEmailSender implements AdminEmailSender {
  private async sendHtml(input: {
    toEmail: string;
    subject: string;
    htmlContent: string;
    tag: string;
  }): Promise<EmailDeliveryResult> {
    const apiKey = process.env.BREVO_API_KEY?.trim();
    const senderEmail =
      process.env.BREVO_SENDER_EMAIL?.trim() ||
      process.env.OTP_FROM?.trim() ||
      'noreply@adzunova.tech';
    const senderName = process.env.BREVO_SENDER_NAME?.trim() || 'Adzunova Admin Security';

    if (apiKey) {
      try {
        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': apiKey,
          },
          body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: [{ email: input.toEmail }],
            subject: input.subject,
            htmlContent: input.htmlContent,
          }),
        });

        if (response.ok) {
          const data = (await response.json().catch(() => ({}))) as { messageId?: string };
          console.info(
            '[admin-email-otp]',
            JSON.stringify({
              tag: input.tag,
              transport: 'brevo_api',
              status: response.status,
              messageId: data.messageId ?? null,
              sender: senderEmail,
            })
          );
          return {
            ok: true,
            transport: 'brevo_api',
            statusCode: response.status,
            messageId: data.messageId,
          };
        }

        console.error(
          '[admin-email-otp]',
          JSON.stringify({
            tag: input.tag,
            transport: 'brevo_api',
            status: response.status,
            errorClass: `HTTP_${response.status}`,
            sender: senderEmail,
          })
        );
      } catch (err) {
        console.error(
          '[admin-email-otp]',
          JSON.stringify({
            tag: input.tag,
            transport: 'brevo_api',
            errorClass: err instanceof Error ? err.name : 'NetworkError',
            sender: senderEmail,
          })
        );
      }
    }

    const smtpHost = process.env.SMTP_HOST?.trim() || 'smtp-relay.brevo.com';
    const smtpPort = Number.parseInt(process.env.SMTP_PORT?.trim() || '587', 10);
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const fromAddress = process.env.OTP_FROM?.trim() || `${senderName} <${senderEmail}>`;

    if (smtpUser && smtpPass) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: { user: smtpUser, pass: smtpPass },
        });
        const info = await transporter.sendMail({
          from: fromAddress,
          to: input.toEmail,
          subject: input.subject,
          html: input.htmlContent,
        });
        console.info(
          '[admin-email-otp]',
          JSON.stringify({
            tag: input.tag,
            transport: 'smtp',
            status: 250,
            messageId: info.messageId ?? null,
            sender: senderEmail,
          })
        );
        return {
          ok: true,
          transport: 'smtp',
          statusCode: 250,
          messageId: info.messageId,
        };
      } catch (err) {
        console.error(
          '[admin-email-otp]',
          JSON.stringify({
            tag: input.tag,
            transport: 'smtp',
            errorClass: err instanceof Error ? err.name : 'SmtpError',
            sender: senderEmail,
          })
        );
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      console.info(
        '[admin-email-otp]',
        JSON.stringify({
          tag: input.tag,
          transport: 'dev_console',
          status: 200,
        })
      );
      return { ok: true, transport: 'dev_console', statusCode: 200 };
    }

    console.error(
      '[admin-email-otp]',
      JSON.stringify({
        tag: input.tag,
        transport: 'none',
        errorClass: 'NO_CONFIGURED_EMAIL_TRANSPORT',
      })
    );
    return {
      ok: false,
      transport: 'none',
      statusCode: 503,
      errorClass: 'NO_CONFIGURED_EMAIL_TRANSPORT',
    };
  }

  async sendOtpDetailed(input: {
    toEmail: string;
    otpCode: string;
    purpose: AdminOtpPurpose;
  }): Promise<EmailDeliveryResult> {
    const subject =
      input.purpose === 'PASSWORD_RESET'
        ? 'Adzunova Admin: Password Reset Verification Code'
        : 'Adzunova Admin: Sign-In Verification Code';

    const actionText =
      input.purpose === 'PASSWORD_RESET'
        ? 'reset your Adzunova Admin password'
        : 'complete your Adzunova Admin sign-in';

    const htmlContent = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; background: #0b1020; color: #f8fafc; border-radius: 12px; border: 1px solid #1e293b;">
        <p style="font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; color: #a78bfa; margin: 0 0 8px;">Adzunova Operations Security</p>
        <h2 style="margin: 0 0 12px; font-size: 20px; color: #ffffff;">Verification Code</h2>
        <p style="font-size: 14px; color: #cbd5e1; margin: 0 0 20px;">Use this 6-digit one-time code to ${actionText}. It expires in 5 minutes.</p>
        <div style="background: #111827; border: 1px solid #334155; border-radius: 8px; padding: 16px; text-align: center; font-size: 28px; font-weight: 700; letter-spacing: 8px; color: #ffffff;">
          ${input.otpCode}
        </div>
        <p style="font-size: 12px; color: #94a3b8; margin: 20px 0 0;">If you did not request this code, notify security@adzunova.tech immediately.</p>
      </div>
    `;

    return this.sendHtml({
      toEmail: input.toEmail,
      subject,
      htmlContent,
      tag: input.purpose,
    });
  }

  async sendOtp(input: {
    toEmail: string;
    otpCode: string;
    purpose: AdminOtpPurpose;
  }): Promise<boolean> {
    const result = await this.sendOtpDetailed(input);
    return result.ok;
  }

  async sendDiagnosticEmail(input: { toEmail: string }): Promise<EmailDeliveryResult> {
    return this.sendHtml({
      toEmail: input.toEmail,
      subject: 'Adzunova Admin: Email Delivery Diagnostic',
      htmlContent:
        '<p>This is an automated diagnostic email from Adzunova Admin Gateway confirming delivery routing works.</p>',
      tag: 'DIAGNOSTIC',
    });
  }

  async sendSupportReply(input: {
    toEmail: string;
    ticketId: string;
    subject: string;
    bodyText: string;
  }): Promise<EmailDeliveryResult> {
    const escapedBody = input.bodyText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br/>');
    return this.sendHtml({
      toEmail: input.toEmail,
      subject: `[Adzunova Support] Re: ${input.subject} (${input.ticketId})`,
      htmlContent: `<div style="font-family:sans-serif;line-height:1.5;"><p>${escapedBody}</p><hr/><p style="font-size:12px;color:#666;">Ticket Reference: ${input.ticketId}</p></div>`,
      tag: 'SUPPORT_REPLY',
    });
  }
}
