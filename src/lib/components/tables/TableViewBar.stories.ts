import type { Meta, StoryObj } from '@storybook/sveltekit';
import TableViewBar from './TableViewBar.svelte';

/** A table's history and view, in the corner, apart from the tools. */
const meta = { title: 'Tables/TableViewBar', component: TableViewBar, args: { canUndo: true, canRedo: false, onundo: () => {}, onredo: () => {}, onfit: () => {}, camera: 'follow', oncamera: () => {} } } satisfies Meta<typeof TableViewBar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Owner: Story = {};
export const NothingToUndo: Story = { args: { canUndo: false } };
/** Visitors can only fit the view; they pan and zoom on the canvas itself. */
export const Visitor: Story = { args: { onundo: undefined, onredo: undefined, oncamera: undefined } };
/** The camera stays where it was left while the chat or a voice note works. */
export const CameraStaysPut: Story = { args: { camera: 'stay' } };
/** The camera takes in the whole table after each change. */
export const CameraFits: Story = { args: { camera: 'fit' } };

const onbars = () => {};
/** With the switch for which bars show: all of them, here. */
export const AllBars: Story = { args: { bars: 'all', onbars } };
/** Only the tools are left: the bar is the switch alone, faint. */
export const ToolsOnly: Story = { args: { bars: 'tools', onbars } };
/** Zen: no bars, and the switch that brings them back. */
export const Zen: Story = { args: { bars: 'none', onbars } };
