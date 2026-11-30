/**
 * Sign-in links go out through Cloudflare Email Service (the `send_email` binding `EMAIL`, from an
 * address on sandtable.place). Without the binding (a local run) the link is written to the log
 * instead, so sign-in can still be tried.
 */
export interface EmailBinding {
	send(message: { to: string; from: { email: string; name?: string }; subject: string; text: string; html: string }): Promise<unknown>;
}

export interface EmailEnv { EMAIL?: EmailBinding; EMAIL_FROM?: string }

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sendSignInLink(env: EmailEnv, to: string, link: string, joining: boolean): Promise<void> {
	const subject = joining ? 'Join Sandtable' : 'Sign in to Sandtable';
	const text = `${joining ? 'Welcome to Sandtable.' : 'Here is your sign-in link.'}\n\n${link}\n\nIt works once, for 15 minutes. If you didn’t ask for it, ignore this email.`;
	const html = `<p>${joining ? 'Welcome to Sandtable.' : 'Here is your sign-in link.'}</p><p><a href="${escape(link)}">${subject}</a></p><p style="color:#666">It works once, for 15 minutes. If you didn’t ask for it, ignore this email.</p>`;
	if (!env.EMAIL) {
		// Only in local development is the link written to the log: anywhere else a logged link would let whoever reads the logs sign in.
		if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(link)) {
			console.log(JSON.stringify({ event: 'signin_link_local', link }));
			return;
		}
		throw new Error('Email sending isn’t set up.');
	}
	await env.EMAIL.send({ to, from: { email: env.EMAIL_FROM || 'hello@sandtable.place', name: 'Sandtable' }, subject, text, html });
}
