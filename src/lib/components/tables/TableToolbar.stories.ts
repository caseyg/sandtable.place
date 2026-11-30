import type { Meta, StoryObj } from '@storybook/sveltekit';
import Width from '$lib/storybook/Width.svelte';
import TableToolbar from './TableToolbar.svelte';

/**
 * The bar for making things on a table. It holds only that: Add, the tools, the voice note and
 * Layout. Undo, redo and the view are `Tables/TableViewBar`; publishing, posting and tags are
 * `Tables/TableDocumentMenu`; what is done to a selection is `Tables/TableSelectionBar`.
 * `Tables/TableControls` sets them out over a table.
 */
const meta = {
	title: 'Tables/TableToolbar',
	component: TableToolbar,
	args: { tool: 'select', onmedia: () => {}, onlayout: () => {}, onautolayout: () => {}, onmindmap: () => {}, voice: { status: 'off', correct: true, arrange: false }, onvoice: () => {} },
	parameters: { docs: { story: { height: '560px' } } },
} satisfies Meta<typeof TableToolbar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Owner: Story = {};
/** A tool from More in hand: its icon takes the More button's place. */
export const MoreToolInHand: Story = { args: { tool: 'geo', geo: 'ellipse' } };
/** The eraser lives under More on every width. */
export const Erasing: Story = { args: { tool: 'eraser' } };
/** With things selected, Layout asks what to set out: the selection (the default) or the whole table. */
export const LayoutOfSelection: Story = { args: { selection: [{ id: 'a', type: 'post' }, { id: 'b', type: 'note' }, { id: 'c', type: 'book' }] } };
/** Auto layout on: the Layout button stays lit, the switch names the layout kept, and that layout is checked. */
export const AutoLayoutOn: Story = { args: { autoLayout: 'tree' } };
/** Mind map mode is the Layout menu's second switch; the button stays lit while it is on. */
export const MindMapOn: Story = { args: { mindMap: true } };
export const VoiceNoteListening: Story = { args: { voice: { status: 'listening', level: 0.6, correct: true, arrange: true } } };
/** The running cost of voice notes, when it is switched on, sits by the microphone. */
export const VoiceNoteCost: Story = { args: { voice: { status: 'off', correct: true, arrange: false, usage: { lines: [], usd: 0.0123, monthUsd: 0.4, shown: true } } } };
/** A narrow bar, as on a phone: three tools as buttons, the rest under More, no words. */
export const Compact: Story = { args: { compact: true } };
export const CompactToolInHand: Story = { args: { compact: true, tool: 'draw' } };
/** A table that only takes drawing (no picker, voice or layouts given). */
export const ToolsOnly: Story = { args: { onmedia: undefined, onlayout: undefined, voice: undefined } };

/** Across a phone: the narrow set of tools, spread along the width the bar is given. */
export const Fill: Story = { args: { compact: true, fill: true }, decorators: [() => ({ Component: Width, props: { width: '24rem' } })] };
