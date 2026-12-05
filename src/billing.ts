const fees: Record<string, number> = { versus: 549, tournament: 2049 };

export function hostingCents(format: string) {
  return fees[format] ?? 0;
}

export function productionMode() {
  return process.env.CHEZA_ENV === 'production';
}

export async function createPaymentIntent(eventId: string, format: string) {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return null;
  const amount = hostingCents(format);
  const body = new URLSearchParams({
    amount: String(amount),
    currency: 'usd',
    'metadata[event_id]': eventId,
    'automatic_payment_methods[enabled]': 'true',
  });
  const response = await fetch('https://api.stripe.com/v1/payment_intents', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = (await response.json()) as { id?: string; client_secret?: string; error?: { message?: string } };
  if (!response.ok || !data.id || !data.client_secret) {
    throw new Error(data.error?.message ?? 'Stripe could not start the payment');
  }
  return { paymentIntentId: data.id, clientSecret: data.client_secret };
}

export async function paymentSucceeded(paymentIntentId: string, eventId: string) {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return false;
  const response = await fetch(`https://api.stripe.com/v1/payment_intents/${paymentIntentId}`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const data = (await response.json()) as { status?: string; metadata?: { event_id?: string } };
  return response.ok && data.status === 'succeeded' && data.metadata?.event_id === eventId;
}
