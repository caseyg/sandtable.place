import type { Meta, StoryObj } from '@storybook/sveltekit';
import TableDocumentMenu from './TableDocumentMenu.svelte';

/**
 * The table as a document, pinned beside its name: draft or published, and what is done with the
 * whole of it. Saving is only mentioned while it is under way or has failed.
 */
const meta = {
	title: 'Tables/TableDocumentMenu',
	component: TableDocumentMenu,
	args: { published: false, onpublish: () => {}, onhistory: () => {} },
	parameters: { docs: { story: { height: '260px' } } }
} satisfies Meta<typeof TableDocumentMenu>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A new table is a draft until it's published; only the owner sees it. */
export const Draft: Story = {};
export const Published: Story = { args: { published: true } };
export const Saving: Story = { args: { status: 'Saving…' } };
export const SaveFailed: Story = { args: { status: 'Couldn’t save' } };
/** Opened with a pass: no publishing or history, so only what saving has to say. */
export const StatusOnly: Story = { args: { onpublish: undefined, onhistory: undefined, status: 'Saving…' } };
