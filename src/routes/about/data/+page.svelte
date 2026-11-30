<script lang="ts">
	import Nav from '$lib/components/Nav.svelte';
	import { Page, PageHeader, Prose } from '$lib/components/ui';
	import { SOURCES } from '$lib/source-links';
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
			<li><strong>Only public things are read.</strong> Sandtable reads what anyone can already see on Are.na, Bluesky, Mastodon, public Raindrop collections and the websites you list. It never asks for those passwords or tokens, and never reads private channels, messages, likes or follows.</li>
			<li><strong>Readwise is the one exception, and only if you choose it.</strong> Readwise and Reader have no public side, so linking them means pasting your own access token. That source is labeled private everywhere it appears, and you choose which parts are included.</li>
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
			<h3>{source.icon} {source.name}{source.private ? ' (private source)' : ''}</h3>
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

		<h2>How it is indexed</h2>
		<p>
			Indexing makes your things findable by meaning as well as by words. Text is turned into numbers that capture what it is about, with Google’s
			EmbeddingGemma model, run on Cloudflare Workers AI. Pictures are read for any words in them and a short description, with the Moondream model,
			also on Workers AI, unless you turn pictures off. Nothing is sent to any other AI company, and none of it trains anyone’s model.
		</p>
		<p>
			Voice notes on tables are transcribed by Deepgram’s model on Workers AI as you speak, and tidied into blocks by Meta’s Llama model, also on
			Workers AI. The audio is not kept. The words become a block on your table. Untitled tables are named the same way, from what is on them.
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

		<h2>Cookies</h2>
		<p>
			Signing in keeps one cookie, so you stay signed in on that device. It is used for nothing else. There are no ads, no trackers and no analytics
			cookies.
		</p>

		<h2>Downloading and deleting</h2>
		<p>
			From <a href="/account/">your account</a> you can download everything kept for you as one file, remove one source (which deletes everything
			copied from it and, for Readwise, the token), delete all your sources, or delete your account along with every table you made.
		</p>
	</Prose>
</Page>
