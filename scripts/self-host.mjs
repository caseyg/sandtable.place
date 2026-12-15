#!/usr/bin/env node
// Puts your own Sandpile on your Cloudflare account, from a clone of this repository.
// docs/self-host.md says what each step does and what to set up by hand afterwards.
//
//   node scripts/self-host.mjs --admin you@example.com --from hello@example.com [--name sandpile] [--domain pile.example.com]
//   node scripts/self-host.mjs --dry-run …   (prints the commands and checks the build, changes nothing)
//   npm run deploy                            (the Deploy to Cloudflare button: --button, below)
//
// --button: run by the Deploy to Cloudflare button after it has built the site. Skips the build, takes
// the Worker's name from ./wrangler.jsonc (the button writes the name chosen there), and leaves
// ADMIN_EMAIL to the button, which asks for it.
//
// Run it again after `git pull` to deploy the new version and apply new migrations. It needs Node 20+
// and `npx wrangler login` (or CLOUDFLARE_API_TOKEN) first.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
	const at = args.indexOf(`--${name}`);
	return at >= 0 ? args[at + 1] : undefined;
};

if (flag('help')) {
	console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport')[0].replace(/^\/\/ ?/gm, '').replace(/^#!.*\n/, ''));
	process.exit(0);
}

const button = flag('button');
const rootName = () => readFileSync(join(root, 'wrangler.jsonc'), 'utf8').match(/"name":\s*"([^"]+)"/)?.[1];
const name = option('name') ?? (button ? rootName() : undefined) ?? 'sandpile';
const admin = option('admin');
const from = option('from') ?? (process.env.EMAIL_FROM || undefined);
const domain = option('domain');
const dryRun = flag('dry-run');

if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) fail('--name is the Worker’s name: lowercase letters, digits and dashes.');
if (admin && !/^[^\s@]+@[^\s@]+$/.test(admin)) fail('--admin is the email address of the first account.');
if (from && !/^[^\s@]+@[^\s@]+$/.test(from)) fail('--from is the address sign-in links come from, on your domain.');
if (domain && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) fail('--domain is a hostname such as pile.example.com.');

function fail(message) {
	console.error(`self-host: ${message}`);
	process.exit(1);
}

function run(command, commandArgs, { input, quiet } = {}) {
	console.log(`\n$ ${[command, ...commandArgs].join(' ')}`);
	if (dryRun && !quiet) return '';
	return execFileSync(command, commandArgs, { cwd: root, stdio: input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'], input, encoding: 'utf8' });
}

// 1. Your copy of the config. Made once from deploy/wrangler.template.jsonc; after that it holds the
//    ids Cloudflare wrote back, so later runs only change the name, sender and domain you pass.
const configDir = join(root, '.self-host');
const config = join(configDir, 'wrangler.jsonc');
mkdirSync(configDir, { recursive: true });
let text = existsSync(config) ? readFileSync(config, 'utf8') : readFileSync(join(root, 'deploy', 'wrangler.template.jsonc'), 'utf8');
text = text.replace(/"name": "[^"]*"/, `"name": "${name}"`);
// The button makes the database and bucket that ./wrangler.jsonc names, so its deploys use those.
const rootText = button ? readFileSync(join(root, 'wrangler.jsonc'), 'utf8') : '';
// The last of each: the top-level bindings come after the `previews` block's.
const last = (pattern) => [...rootText.matchAll(pattern)].at(-1)?.[1];
const database = last(/"database_name":\s*"([^"]+)"/g) ?? name;
const bucket = last(/"bucket_name":\s*"([^"]+)"/g) ?? name;
text = text.replace(/"database_name": "[^"]*"/, `"database_name": "${database}"`);
text = text.replace(/"bucket_name": "[^"]*"/g, `"bucket_name": "${bucket}"`);
if (from) text = text.replace(/"EMAIL_FROM": "[^"]*"/, `"EMAIL_FROM": "${from}"`);
if (domain && !text.includes('"routes"')) text = text.replace(/"workers_dev": true/, `"workers_dev": true,\n\t"routes": [{ "pattern": "${domain}", "custom_domain": true }]`);
writeFileSync(config, text);
console.log(`Config: ${config}`);

const wrangler = join(root, 'node_modules', '.bin', 'wrangler');
if (!existsSync(wrangler)) run('npm', ['install']);

// 2. Build, then deploy. The first deploy makes the D1 database and R2 bucket.
if (!button) run('npm', ['run', 'build'], { quiet: true });
if (dryRun) run(wrangler, ['deploy', '--dry-run', '-c', config], { quiet: true });
else run(wrangler, ['deploy', '-c', config]);

// 3. The database's tables. Safe to run again: only migrations not yet applied are.
run(wrangler, ['d1', 'migrations', 'apply', 'DB', '--remote', '-c', config]);

// 4. The first account. Only this address can sign up without an invite; it becomes the admin.
if (admin) run(wrangler, ['secret', 'put', 'ADMIN_EMAIL', '-c', config], { input: admin });

console.log(`
Done${dryRun ? ' (dry run: nothing was changed)' : ''}. Next, by hand (docs/self-host.md):
  - Email Sending on your domain, so sign-in links go out${from ? '' : ' (and pass --from)'}.
  - Optional secrets: Are.na and Raindrop sign-in apps, Browser Rendering, Stripe.
Then open ${domain ? `https://${domain}` : `your workers.dev address`} and sign in as ${admin ?? 'the ADMIN_EMAIL address'}.`);
