import type { RequestHandler } from './$types';
import { settleCheckout, verifyStripe } from '$lib/server/pile/billing';

export const prerender = false;

/**
 * Stripe's webhook: `checkout.session.completed` (and `…async_payment_succeeded`) turn a paid
 * Checkout into credits or a waiting gift. Signed with STRIPE_WEBHOOK_SECRET; anything else is refused.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const env = platform?.env;
	if (!env?.DB || !env.STRIPE_WEBHOOK_SECRET) return new Response('Billing is off.', { status: 503 });
	const body = await request.text();
	if (!(await verifyStripe(body, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET))) return new Response('Bad signature.', { status: 400 });
	const event = JSON.parse(body) as { type?: string; data?: { object?: { id: string; payment_status?: string; amount_total?: number; metadata?: Record<string, string> } } };
	if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') && event.data?.object) {
		const result = await settleCheckout(env.DB, event.data.object);
		return Response.json({ received: true, result });
	}
	return Response.json({ received: true });
};
