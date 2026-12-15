# Run your own Sandpile

Sandpile is open source and runs on one Cloudflare Worker. Your own copy keeps your saves in your
Cloudflare account: a D1 database for accounts and tokens, an R2 bucket for files and pages, and one
Durable Object per person for their saves, search and embeddings. It's the same code as
pile.sandtable.place, with Sandtable's canvas included.

What it costs: the Workers Paid plan ($5 a month) covers Durable Objects, D1 and R2 for one person
or a few friends. Workers AI (embeddings, reading pictures) and Browser Rendering (page screenshots)
are billed by use on top, at Cloudflare's prices.

## You need

- A Cloudflare account on the Workers Paid plan. The free plan's CPU limit is too short for reading pages.
- A domain on that account, for sign-in emails. The Worker itself also answers on its
  `*.workers.dev` address.
- Node 20 or later, and a clone of this repository.

## 1. Deploy

The quickest way is the button. It copies this repository to your GitHub, makes the database and
bucket, asks for the admin's email, and deploys:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/caseyg/sandtable.place)

Then do step 2 below. Or, from a terminal:

```sh
git clone https://github.com/caseyg/sandtable.place && cd sandtable.place
npm install
npx wrangler login
node scripts/self-host.mjs --admin you@example.com --from hello@example.com --domain pile.example.com
```

The script:

1. Copies `deploy/wrangler.template.jsonc` to `.self-host/wrangler.jsonc`, which git ignores, and puts
   your Worker name (`--name`, default `sandpile`), sender address and domain in it.
2. Builds the site and deploys it. On the first deploy Cloudflare makes the D1 database and the R2
   bucket, both named after the Worker, and writes the database's id into your copy.
3. Applies every migration in `migrations/` to the new database.
4. Sets the `ADMIN_EMAIL` secret: the only address that can sign up without an invite. That account is
   the admin.

Add `--dry-run` to see the commands and check the build without changing anything. After a
`git pull`, run the same command again: it deploys the new version and applies only the new
migrations.

`--domain` is optional. A hostname that starts with `pile.` opens on Sandpile's front page; any other
opens on Sandtable's.

## 2. Turn on sign-in emails

Sandpile has no passwords: people sign in with an emailed link, then can add passkeys. Turn on
Cloudflare Email Sending for the domain your `--from` address is on:

```sh
npx wrangler email sending enable example.com
```

Then open your Sandpile, sign in with the `--admin` address, and invite people from `/admin/`, or open
sign-up there for anyone.

## 3. Optional: more sources and features

Each is a secret, set with `npx wrangler secret put NAME -c .self-host/wrangler.jsonc`. Without
it, the feature says it isn't set up yet, and everything else works.

| Secret | What it turns on |
| --- | --- |
| `ARENA_CLIENT_ID`, `ARENA_CLIENT_SECRET` | Are.na through an app of your own instead of sandtable.place's (below). Register at are.na/oauth/applications with the callback `https://<your host>/api/sources/connect/arena/callback`. |
| `RAINDROP_CLIENT_ID`, `RAINDROP_CLIENT_SECRET` | The same for Raindrop. Register at app.raindrop.io/settings/integrations, callback `https://<your host>/api/sources/connect/raindrop/callback`. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Screenshots and the text of pages that need a browser (Browser Rendering). The token needs the Browser Rendering permission. |
| `TURN_KEY_ID`, `TURN_KEY_API_TOKEN` | Calls between networks that block direct connections (a Cloudflare Realtime TURN key). |
| `PUBLIC_TLDRAW_LICENSE_KEY` | Sandtable's canvas on your domain. tldraw needs a licence key for each domain (tldraw.dev/pricing); without one the canvas hides itself after five seconds. Sandpile itself doesn't use tldraw. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Buying credits at cost. Point a Stripe webhook for `checkout.session.completed` at `https://<your host>/api/stripe/webhook`. Leave these out on a copy just for you and your friends. |

Bluesky, Mastodon, Readwise, browser bookmarks and RSS need nothing set up.

**Are.na and Raindrop work without apps of your own.** Until you set the secrets above, people sign
in to them through sandtable.place's apps: your copy sends them to sandtable.place, which signs them
in and sends them back with a one-time code. Your server trades that code for the tokens, with a
secret only it holds, so the tokens never pass through the browser and sandtable.place keeps nothing
once the code is traded. From then on your copy reads Are.na and Raindrop directly. Raindrop tokens
are renewed through sandtable.place, because that takes its app's secret. The Are.na and Raindrop
sign-in pages name the app as Sandtable. To turn this off, set the `CONNECT_BROKER` var to empty.

AI features are off for each person until they turn them on. Embeddings and reading pictures use
Workers AI, which needs no key.

## Your data

Everything stays in your account. `/v1/export` and `pile export` give each person all of their saves
as JSON lines, a zip of Markdown files, or SQL. The D1 database can be exported with
`npx wrangler d1 export <name> --remote -c .self-host/wrangler.jsonc`, and the bucket read with any
R2 client.

## Apps and the API

Your copy has the whole API at `https://<your host>/v1`, MCP at `/mcp`, the docs and playground at
`/docs`, and Sign in with Sandpile at `/oauth`. Apps that work with pile.sandtable.place work with
yours by changing the address. The `pile` command line takes `--host` or `PILE_HOST`.
