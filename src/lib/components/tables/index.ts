import type { Segment } from '../ui';

export { default as ArenaBlock } from './ArenaBlock.svelte';
export { default as BlockCard } from './BlockCard.svelte';
export { default as Clipping } from './Clipping.svelte';
export { default as ClipChooser } from './ClipChooser.svelte';
export { default as ClipOffer } from './ClipOffer.svelte';
export { default as ClipWords } from './ClipWords.svelte';
export { default as SocialBlock } from './SocialBlock.svelte';
export { default as BlockFeed } from './BlockFeed.svelte';
export { default as BlockList } from './BlockList.svelte';
export { default as BlockPicker } from './BlockPicker.svelte';
export { default as TableCanvas, BLOCK_DRAG_TYPE, BLOCK_LINK_TYPE } from './TableCanvas.svelte';
export { default as TableCard } from './TableCard.svelte';
export { default as NewTableCard } from './NewTableCard.svelte';
export { default as TableGrid } from './TableGrid.svelte';
export { default as TableCardMenu } from './TableCardMenu.svelte';
export { default as TableSelectionDock } from './TableSelectionDock.svelte';
export { default as RenameTable } from './RenameTable.svelte';
export { default as TableContextMenu } from './TableContextMenu.svelte';
export { default as MindMapHelp } from './MindMapHelp.svelte';
export { default as TableControls } from './TableControls.svelte';
export { default as TableDocumentMenu } from './TableDocumentMenu.svelte';
export { default as TableHistoryBar, type HistoryMoment } from './TableHistoryBar.svelte';
export { default as TableSelectionBar } from './TableSelectionBar.svelte';
export { default as TableToolbar } from './TableToolbar.svelte';
export { default as TableViewBar } from './TableViewBar.svelte';
export { default as TableWireframe } from './TableWireframe.svelte';
export { default as TableBlock } from './TableBlock.svelte';
export { default as VoiceControl, type VoiceView } from './VoiceControl.svelte';
export type { TableApi, TableState, TaggableBlock } from './canvas/TableEditor';

/** The first segment of every trail in the tables section. */
export const TABLES_CRUMB: Segment = { label: 'Tables', href: '/tables/', icon: '🗂️' };
export { default as NewChannelDialog } from './NewChannelDialog.svelte';
