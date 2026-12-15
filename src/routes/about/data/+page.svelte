<script lang="ts">
	import SourceLogo from '$lib/components/SourceLogo.svelte';
	import Nav from '$lib/components/Nav.svelte';
	import { Page, PageHeader, Prose } from '$lib/components/ui';
	import { SOURCES } from '$lib/source-links';
	import { AI_FEATURES, AI_PROVIDERS } from '$lib/ai-features';
</script>

<svelte:head>
	<title>How your data is handled - Sandtable</title>
	<meta name="description" content="What Sandtable reads, keeps and indexes, who can see it, and how to download or delete it." />
</svelte:head>

<Nav currentPage="data" />

<Page as="main">
	<PageHeader
		trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Your data', href: '', current: true }]}
		title="How your data is handled"
		description="Plainly: what is read, what is kept, who can see it, and how to take it back."
	/>

	<Prose>
		<h2>The short version</h2>
		<ul>
			<li><strong>Only public things are read.</strong> Sandtable reads what anyone can already see on Are.na, Bluesky, Mastodon, public Raindrop collections and the websites you list. It never reads private channels, messages, likes or follows, and reads private Raindrop collections only if you switch that on.</li>
			<li><strong>Only your own accounts.</strong> You link Are.na, Bluesky, Mastodon and Raindrop by signing in to them on their own pages, so nobody can bring in someone else’s account by typing its name. Sandtable never sees those passwords. For Are.na, Mastodon and Raindrop the sign-in is kept in your copy, so it can keep up to date and so those services count the requests against you rather than everyone at once; signing in could reach private things, so every item is checked to be public before it is kept. For Bluesky the sign-in only proves who you are and is handed straight back. Removing a source deletes its sign-in.</li>
			<li><strong>Readwise and private Raindrop are the exceptions, and only if you choose them.</strong> Readwise and Reader have no public side, so linking them means pasting your own access token. That source is labeled private everywhere it appears, and you choose which parts are included. On Raindrop you can switch on Unsorted and your private collections; those bookmarks are kept as private, shown only to you.</li>
			<li><strong>Browser bookmarks come from a file you choose.</strong> You export your bookmarks from Chrome (or Firefox, or Safari) and choose the file. Your browser reads it and sends only each bookmark’s link, name, folder and date; nothing is read from the browser itself. They are kept as private, shown only to you.</li>
			<li><strong>Your copy is yours alone.</strong> What is copied from your sources is searchable only by you, from your own tables. Other people never search it. They see a piece of it only when you put that piece on a table and publish the table or invite them to it.</li>
			<li><strong>You can download or delete it at any time</strong>, from <a href="/account/">your account</a>. Deleting is immediate and nothing is held back.</li>
			<li><strong>Nothing is copied until you press Start</strong>, after you have seen how many items there are, how long it should take and what it costs to index. Casey pays for the indexing.</li>
		</ul>

		<h2>Who could read it</h2>
		<p>
			Your copy is not encrypted with a key only you hold. It is stored on Cloudflare, and Casey, who runs Sandtable, could technically read it. Casey
			won’t. The admin page shows only names, emails and when people joined, and there is no screen or tool for looking at anyone’s sources,
			copies or draft tables. Logs record counts and errors, never what was copied or what you searched for, and voice notes are logged without the words spoken.
		</p>

		<h2>Each source</h2>
		{#each SOURCES as source (source.id)}
			<h3><SourceLogo source={source.id} size={18} /> {source.name}{source.private ? ' (private source)' : ''}</h3>
			<p><strong>Read:</strong> {source.reads}</p>
			<p><strong>Kept:</strong> {source.keeps}</p>
			<p><strong>Never:</strong> {source.never}</p>
		{/each}

		<h2>What to include</h2>
		<p>
			Every source starts with everything. If you’d like less, you can choose particular channels, collections, sites or Reader locations, items
			with certain tags, a span of dates, and whether pictures are read. Items outside what you choose are not copied, and narrowing it later
			removes what no longer fits.
		</p>

		<h2>AI, only if you turn it on</h2>
		<p>
			Every AI feature starts off, and you turn each on or off in <a href="/account/">your account</a>. With all of them off, your things are copied
			and found by their words, and nothing you saved, said or drew is sent to a model. On a table, a feature works only while its owner and everyone
			who has joined it have that feature on.
		</p>
		<ul>
			{#each AI_FEATURES as feature (feature.id)}
				<li>
					<strong>{feature.name}.</strong> {feature.enables} Sent: {feature.sends}
					Models: {feature.models.map((model) => `${model.name} by ${model.maker} on ${model.provider}${model.cooperative ? `, or ${model.cooperative.name} by ${model.cooperative.maker} on ${model.cooperative.provider} if you choose cooperative` : ''}`).join('; ')}.
				</li>
			{/each}
		</ul>
		<p>
			{AI_PROVIDERS.corporate.provider}: {AI_PROVIDERS.corporate.about} {AI_PROVIDERS.cooperative.provider}: {AI_PROVIDERS.cooperative.about}
			Voice audio is not kept; the words become a block on your table.
		</p>

		<h2>The shared cache</h2>
		<p>
			Many people save the same public pages and pictures. So the same public thing isn’t processed twice, Sandtable keeps a shared cache of the work
			done on public things: the numbers for a piece of public text, the words read in a public picture, and the text of a public web page. Each entry is
			filed under a fingerprint of the content itself, and records nothing about who saved it, when, or how many people did. Your own list of what
			you saved stays only in your copy.
		</p>
		<p>
			Readwise never feeds the shared cache, and neither does anything else that isn’t public. Estimates are always worked out as if the cache were
			empty, so they never reveal what anyone else has saved.
		</p>

		<h2>Tables</h2>
		<p>
			Tables you make are drafts, seen only by you, until you publish one or invite someone to it. A published table, and everything on it, can be
			seen by anyone with the link. People you invite to a call can change that one table while the invitation lasts.
		</p>
		<p>
			When you paste a link onto a table, Sandtable reads the head of that public page once for its title and a line about it, so the card shows
			those instead of the address. That reading is kept for a day under the page’s address alone, never with who pasted it.
		</p>

		<h2>Cookies</h2>
		<p>
			Signing in keeps one cookie, so you stay signed in on that device. It is used for nothing else. There are no ads, no trackers and no analytics
			cookies.
		</p>

		<h2>Looking, downloading and deleting</h2>
		<p>
			<a href="/account/data/">What we keep</a> shows every copied item exactly as it is kept: its text, its picture and the words read in it,
			its likeness numbers, and the record the service sent. From <a href="/account/">your account</a> you can download everything kept for you as one file, remove one source (which deletes everything
			copied from it and, for Readwise, the token), delete all your sources, or delete your account along with every table you made.
		</p>
	</Prose>
</Page>
