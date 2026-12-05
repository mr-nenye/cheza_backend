import { createRemoteJWKSet, jwtVerify } from 'jose';

const appleKeys = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export function appleConfigured() {
  return Boolean(process.env.APPLE_BUNDLE_ID);
}

export function googleConfigured() {
  return Boolean(process.env.GOOGLE_WEB_CLIENT_ID);
}

export async function verifyApple(identityToken: string) {
  const audience = process.env.APPLE_BUNDLE_ID;
  if (!audience) throw new Error('Apple sign-in is not configured');
  const { payload } = await jwtVerify(identityToken, appleKeys, {
    issuer: 'https://appleid.apple.com',
    audience,
  });
  const sub = String(payload.sub ?? '');
  if (!sub) throw new Error('Apple did not return an account');
  return { sub, email: typeof payload.email === 'string' ? payload.email : '' };
}

export async function verifyGoogle(idToken: string) {
  const audience = process.env.GOOGLE_WEB_CLIENT_ID;
  if (!audience) throw new Error('Google sign-in is not configured');
  const { payload } = await jwtVerify(idToken, googleKeys, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience,
  });
  if (payload.email_verified !== true) throw new Error('Google has not verified that email');
  const sub = String(payload.sub ?? '');
  if (!sub) throw new Error('Google did not return an account');
  return { sub, email: typeof payload.email === 'string' ? payload.email : '', name: typeof payload.name === 'string' ? payload.name : '' };
}
