import { accountSettings, db, type UserRow } from './db.js';

export async function notifyUser(email: string, title: string, body: string) {
  if (!process.env.EXPO_ACCESS_TOKEN) return;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!user) return;
  const settings = accountSettings(user);
  if (!settings.invites || !settings.pushToken) return;
  await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ to: settings.pushToken, title, body }),
  });
}
