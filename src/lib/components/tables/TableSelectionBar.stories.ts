import type { Meta, StoryObj } from '@storybook/sveltekit';
import TableSelectionBar from './TableSelectionBar.svelte';

/**
 * What can be done to the things selected; it sits just above the tools while there is a selection.
 * What the kind of thing offers comes first; Duplicate, Delete and ⋯ (order, grouping) end every bar.
 */
const meta = { title: 'Tables/TableSelectionBar', component: TableSelectionBar, args: { details: 'shown', ondetails: () => {}, onaction: () => {} } } satisfies Meta<typeof TableSelectionBar>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Blocks selected: Details shows or hides their source line and kind tile, for everyone. */
export const BlocksSelected: Story = {};
/** On a table that can be added to, the bar leads with Add: the Add menu on what is selected. Pressed while the menu is open. */
export const WithAdd: Story = { args: { onadd: () => {}, onscreenshot: () => {} } };
export const AddMenuOpen: Story = { args: { onadd: () => {}, adding: true } };
export const DetailsHidden: Story = { args: { details: 'hidden' } };
/** Something with tags selected (a post, a bookmark, a Readwise item): ⋯ leads with Tags. */
export const WithTags: Story = { args: { arrange: { tags: true } } };
/** One picture selected: Crop takes up tldraw's crop tool on it, and stays pressed while it is being cropped. */
export const PictureSelected: Story = { args: { crop: 'off', oncrop: () => {} } };
export const Cropping: Story = { args: { crop: 'on', oncrop: () => {} } };
/** A picture set down from this device has no details to show or hide. */
export const DevicePicture: Story = { args: { details: undefined, crop: 'off', oncrop: () => {} } };
/** An area selected, or something inside one: how the area sets out what it holds. Freeform leaves things where they are put; Horizontal and Vertical stack them in a line. */
export const AreaSelected: Story = { args: { details: undefined, area: 'free', onarea: () => {} } };
export const AreaStackedInARow: Story = { args: { details: undefined, area: 'row', onarea: () => {} } };
/** A block inside a vertical area: the area's layout beside the block's own controls. */
export const BlockInAnArea: Story = { args: { area: 'column', onarea: () => {} } };
/** Areas with different layouts selected together: none is pressed. */
export const AreasMixed: Story = { args: { details: undefined, area: 'mixed', onarea: () => {} } };
/** A sticky, a drawing or an arrow: only what any selection offers. */
export const AnythingSelected: Story = { args: { details: undefined } };
/** A line selected: its arrowheads (none to begin with) and its stroke, each a menu with the one in effect checked. */
export const LineSelected: Story = { args: { details: undefined, line: { heads: 'none', dash: 'solid' }, online: () => {} } };
export const DashedArrowSelected: Story = { args: { details: undefined, line: { heads: 'end', dash: 'dashed' }, online: () => {} } };
/** Lines that differ selected together: nothing is checked. */
export const LinesMixed: Story = { args: { details: undefined, line: { heads: 'mixed', dash: 'mixed' }, online: () => {} } };
/** Two or more things: ⋯ also offers Group. A group among them: Ungroup. */
export const SeveralSelected: Story = { args: { arrange: { group: true, ungroup: true } } };
/** On a phone the bar shares a row with history and view, so every button is its icon alone. */
export const Phone: Story = { args: { compact: true, crop: 'off', oncrop: () => {}, onscreenshot: () => {} } };
/** Part of a mind map selected, with reorganizing notes on: ⋯ leads with Reorganize, which sets the notes out again with AI. */
export const MindMapSelected: Story = { args: { details: undefined, arrange: { group: true, reorganize: true } } };
