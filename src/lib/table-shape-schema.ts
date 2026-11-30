/**
 * What a table's own block is made of, as tldraw checks it: its props and how old ones are
 * brought up to date. Apart from the canvas code, so the room that keeps a table in step between
 * people (`server/tables/sync-room.ts`) checks and migrates records exactly as their browsers do,
 * without loading anything that draws.
 */
import { createShapePropsMigrationIds, createShapePropsMigrationSequence, createTLSchema, defaultBindingSchemas, defaultShapeSchemas } from '@tldraw/tlschema';
import { T } from '@tldraw/validate';
import { BLOCK_SHAPE } from './tables';

const versions = createShapePropsMigrationIds(BLOCK_SHAPE, { AddHideMeta: 1, AddRef: 2, AddCard: 3, AddCrop: 4 });

export const siteBlockMigrations = createShapePropsMigrationSequence({
	sequence: [
		{
			id: versions.AddHideMeta,
			up(props: Record<string, unknown>) {
				props.hideMeta = false;
			},
			down(props: Record<string, unknown>) {
				delete props.hideMeta;
			}
		},
		{
			// Blocks saved before they kept where they came from have no ref.
			id: versions.AddRef,
			up(props: Record<string, unknown>) {
				props.ref = '';
			},
			down(props: Record<string, unknown>) {
				delete props.ref;
			}
		},
		{
			// Blocks from before source cards are whatever their kind draws.
			id: versions.AddCard,
			up(props: Record<string, unknown>) {
				props.form = '';
				props.quote = '';
				props.marked = false;
			},
			down(props: Record<string, unknown>) {
				delete props.form;
				delete props.quote;
				delete props.marked;
			}
		},
		{
			// Pictures from before they could be cropped show all of themselves.
			id: versions.AddCrop,
			up(props: Record<string, unknown>) {
				props.crop = null;
			},
			down(props: Record<string, unknown>) {
				delete props.crop;
			}
		}
	]
});

export const siteBlockProps = {
		w: T.nonZeroNumber,
		h: T.nonZeroNumber,
		kind: T.string,
		url: T.string,
		title: T.string,
		meta: T.string,
		excerpt: T.string,
		image: T.string,
		icon: T.string,
		hideMeta: T.boolean,
		ref: T.string,
		form: T.string,
		quote: T.string,
		marked: T.boolean,
		crop: T.object({ topLeft: T.object({ x: T.number, y: T.number }), bottomRight: T.object({ x: T.number, y: T.number }) }).nullable()
};

/** Every kind of record a table holds: tldraw's own shapes and arrows' bindings, and the site's block. */
export const tableSchema = () => createTLSchema({ shapes: { ...defaultShapeSchemas, [BLOCK_SHAPE]: { props: siteBlockProps, migrations: siteBlockMigrations } }, bindings: defaultBindingSchemas });
