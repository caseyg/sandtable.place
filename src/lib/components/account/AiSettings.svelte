<!--
	Which AI features someone has on, and which kind of provider runs them. Everything starts off.
	Used on the account page, and as a step of its own the first time someone signs in.
-->
<script lang="ts">
	import { Button, Switch } from '$lib/components/ui';
	import { AI_FEATURES, AI_PROVIDERS, TOKEN_NOTE, type AiChoice, type AiFeature } from '$lib/ai-features';

	interface Props {
		choice: AiChoice;
		/** Whether the cooperative provider is set up here. */
		cooperativeReady: boolean;
		busy?: boolean;
		/** The first sign-in shows the save as the step's answer. */
		firstTime?: boolean;
		onsave: (choice: AiChoice) => unknown;
	}

	let { choice, cooperativeReady, busy = false, firstTime = false, onsave }: Props = $props();

	let on = $state<Record<AiFeature, boolean>>({ voice: false, naming: false, reorganize: false, similar: false, pictures: false });
	let cooperative = $state(true);
	// What was saved comes back into the form whenever it changes.
	$effect(() => {
		on = { voice: !!choice.voice, naming: !!choice.naming, reorganize: !!choice.reorganize, similar: !!choice.similar, pictures: !!choice.pictures };
		// Cooperative unless corporate was chosen.
		cooperative = choice.cooperative !== false;
	});

	const kind = $derived(cooperative && cooperativeReady ? 'cooperative' : 'corporate');
	const anyOn = $derived(Object.values(on).some(Boolean));

	function save(event: SubmitEvent) {
		event.preventDefault();
		const chosen: AiChoice = {};
		for (const feature of AI_FEATURES) if (on[feature.id]) chosen[feature.id] = true;
		chosen.cooperative = cooperative;
		void onsave(chosen);
	}
</script>

<form class="ai" onsubmit={save}>
	<p class="lead">
		AI is <strong>off</strong> unless you turn it on, one part at a time. With it off, everything else works: tables, calls, sources and
		search by words. A part you turn on works on a table only while everyone on that table has it on too, so nobody’s voice, words or
		pictures go to a model on a table they’re part of unless they said yes.
	</p>

	<fieldset class="kind">
		<legend>Who runs it</legend>
		<div class="kinds" role="radiogroup" aria-label="Who runs the AI">
			{#each ['cooperative', 'corporate'] as const as id (id)}
				{@const provider = AI_PROVIDERS[id]}
				{@const unavailable = id === 'cooperative' && !cooperativeReady}
				<label class="kind-option" class:chosen={kind === id} class:unavailable>
					<input type="radio" name="ai-kind" value={id} checked={kind === id} disabled={unavailable || busy} onchange={() => (cooperative = id === 'cooperative')} />
					<span class="kind-name">{provider.name}: {provider.provider}{#if id === 'cooperative'} (the default){/if}</span>
					<span class="muted">{provider.about}</span>
					{#if unavailable}<span class="muted">Not set up here yet.</span>{/if}
				</label>
			{/each}
		</div>
		<p class="muted small">{TOKEN_NOTE}</p>
	</fieldset>

	<ul class="features">
		{#each AI_FEATURES as feature (feature.id)}
			<li class="feature" class:on={on[feature.id]}>
				<Switch bind:checked={on[feature.id]} disabled={busy}><span aria-hidden="true">{feature.icon}</span> <strong>{feature.name}</strong></Switch>
				<p>{feature.enables}</p>
				<details>
					<summary>What is sent, the models and what they cost</summary>
					<dl class="facts">
						<dt>Sent</dt>
						<dd>{feature.sends}</dd>
						<dt>Off</dt>
						<dd>{feature.without}</dd>
					</dl>
					<table class="models">
						<thead><tr><th scope="col">Job</th><th scope="col">Corporate</th><th scope="col">Cooperative</th></tr></thead>
						<tbody>
							{#each feature.models as model (model.role)}
								<tr>
									<th scope="row">{model.role}</th>
									<td class:active={kind === 'corporate' || (!model.cooperative && !model.skippedWhenCooperative)}>
										<span class="model">{model.name}</span> by {model.maker}, on {model.provider}
										<span class="muted">{model.price}</span>
									</td>
									<td class:active={kind === 'cooperative' && !!model.cooperative}>
										{#if model.cooperative}
											<span class="model">{model.cooperative.name}</span> by {model.cooperative.maker}, on {model.cooperative.provider}
											<span class="muted">{model.cooperative.price}</span>
										{:else}
											<span class="muted">{model.withoutCooperative ?? `No cooperative model for this yet, so it stays on ${model.provider}.`}</span>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</details>
			</li>
		{/each}
	</ul>

	<div class="actions">
		<Button type="submit" variant="primary" disabled={busy}>{firstTime ? (anyOn ? 'Turn these on' : 'Keep AI off') : 'Save AI choices'}</Button>
		<span class="muted">You can change this here at any time.</span>
	</div>
</form>

<style>
	.ai,
	.kind,
	.features {
		display: grid;
		gap: var(--space-3);
		min-width: 0;
	}

	.lead,
	.feature p {
		margin: 0;
	}

	.kind {
		margin: 0;
		padding: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm, 6px);
	}

	legend {
		padding: 0 var(--space-1);
		font-weight: 600;
	}

	.kinds {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr));
		gap: var(--space-2);
	}

	.kind-option {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: var(--space-1) var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm, 6px);
		cursor: pointer;
	}

	.kind-option > :not(input) {
		grid-column: 2;
	}

	.kind-option input {
		grid-row: 1;
		margin: 0.2em 0 0;
	}

	.kind-option.chosen {
		border-color: var(--accent, currentColor);
	}

	.kind-option.unavailable {
		cursor: default;
		opacity: 0.7;
	}

	.kind-name,
	.model {
		font-weight: 600;
	}

	.features {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.feature {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm, 6px);
	}

	summary {
		cursor: pointer;
		color: var(--text-muted);
	}

	.facts {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: var(--space-1) var(--space-3);
		margin: var(--space-2) 0;
	}

	.facts dt {
		color: var(--text-muted);
	}

	.facts dd {
		margin: 0;
	}

	.models {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}

	.models th,
	.models td {
		padding: var(--space-2);
		border-top: 1px solid var(--border);
		text-align: start;
		vertical-align: top;
	}

	.models td .muted {
		display: block;
	}

	.models td.active {
		background: var(--bg-secondary, transparent);
	}

	@media (max-width: 40rem) {
		.models thead {
			display: none;
		}

		.models tr,
		.models th,
		.models td {
			display: block;
		}

		.models td::before {
			display: block;
			color: var(--text-muted);
			font-size: 0.8rem;
		}

		.models td:nth-of-type(1)::before {
			content: 'Corporate';
		}

		.models td:nth-of-type(2)::before {
			content: 'Cooperative';
		}
	}

	.muted {
		color: var(--text-muted);
	}

	.small {
		margin: 0;
		font-size: 0.85rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
</style>
