export function emailDeliveryAvailable() {
  return Boolean(process.env.SMTP_URL) || process.env.CHEZA_ENV !== 'production';
}

export async function deliverCode(email: string, kind: 'verify' | 'reset', value: string) {
  const mailed = await sendCode(email, kind, value);
  if (mailed) return 'mailed' as const;
  if (process.env.CHEZA_ENV === 'production') return 'unavailable' as const;
  console.info(`Cheza ${kind} code for ${email}: ${value}`);
  return 'logged' as const;
}

export async function sendCode(email: string, kind: 'verify' | 'reset', value: string) {
  const url = process.env.SMTP_URL;
  if (!url) return false;
  const nodemailer = await import('nodemailer');
  const transport = nodemailer.createTransport(url);
  const subject = kind === 'verify' ? 'Your Cheza verification code' : 'Reset your Cheza password';
  await transport.sendMail({
    from: process.env.SMTP_FROM ?? 'Cheza <noreply@cheza.app>',
    to: email,
    subject,
    text: `Your code is ${value}. It expires in 15 minutes.`,
  });
  return true;
}
