import type { AdminOtpPurpose } from '../domain/staff-store';

export interface AdminEmailSender {
  sendOtp(input: {
    toEmail: string;
    otpCode: string;
    purpose: AdminOtpPurpose;
  }): Promise<boolean>;
}

export class BrevoAdminEmailSender implements AdminEmailSender {
  async sendOtp(input: {
    toEmail: string;
    otpCode: string;
    purpose: AdminOtpPurpose;
  }): Promise<boolean> {
    const apiKey = process.env.BREVO_API_KEY?.trim();
    const senderEmail =
      process.env.BREVO_SENDER_EMAIL?.trim() ||
      process.env.OTP_FROM?.trim() ||
      'security@adzunova.tech';
    const senderName = process.env.BREVO_SENDER_NAME?.trim() || 'Adzunova Admin Security';

    const subject =
      input.purpose === 'PASSWORD_RESET'
        ? 'Adzunova Admin: Password Reset Verification Code'
        : 'Adzunova Admin: Sign-In Verification Code';

    const actionText =
      input.purpose === 'PASSWORD_RESET'
        ? 'reset your Adzunova Admin password'
        : 'complete your Adzunova Admin sign-in';

    if (!apiKey) {
      if (process.env.NODE_ENV !== 'production') {
        console.info(
          `[admin-email-otp:dev] ${input.purpose} for ${input.toEmail}: ${input.otpCode}`
        );
        return true;
      }
      console.error('[admin-email-otp] BREVO_API_KEY is not configured in production.');
      return false;
    }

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

    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: input.toEmail }],
        subject,
        htmlContent,
      }),
    });

    if (!response.ok) {
      console.error('[admin-email-otp] Brevo API failed with status:', response.status);
      return false;
    }
    return true;
  }
}
