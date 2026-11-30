import type { Meta, StoryObj } from '@storybook/sveltekit';
import TableProgress from './TableProgress.svelte';

/** Long work on a table as it goes: a PDF's pages being drawn. It sits above the tools until the work ends. */
const meta = { title: 'Tables/TableProgress', component: TableProgress, args: { label: 'Drawing pages', done: 3, of: 14, onstop: () => {} } } satisfies Meta<typeof TableProgress>;
export default meta;
type Story = StoryObj<typeof meta>;

export const PartWay: Story = {};
export const NearlyDone: Story = { args: { done: 95, of: 96 } };
/** Before the PDF has been opened, its length isn't known: the bar moves on its own. */
export const LengthUnknown: Story = { args: { done: 0, of: undefined } };
/** Work that can't be stopped has no button. */
export const NoStop: Story = { args: { onstop: undefined } };
