import { describe, expect, test } from 'bun:test';
import { cleanCrop, containedPicture, cropPlacement, cropShare, croppedHeight, cropsAsPicture, uncropped } from '../src/lib/table-crop';

const middle = { topLeft: { x: 0.25, y: 0.1 }, bottomRight: { x: 0.75, y: 0.5 } };

describe('cropping a picture on a table', () => {
	test('only a picture drawn as itself can be cropped', () => {
		expect(cropsAsPicture({ kind: 'image', image: '/a.jpg', form: '' })).toBe(true);
		expect(cropsAsPicture({ kind: 'image', image: '', form: '' })).toBe(false);
		expect(cropsAsPicture({ kind: 'image', image: '/a.jpg', form: 'card' })).toBe(false);
		expect(cropsAsPicture({ kind: 'book', image: '/a.jpg' })).toBe(false);
	});

	test('the whole picture hangs off the window that shows its cropped part', () => {
		expect(cropShare(middle)).toEqual({ w: 0.5, h: 0.4 });
		expect(cropPlacement(middle)).toEqual({ width: '200%', height: '250%', left: '-50%', top: '-25%' });
		expect(uncropped({ w: 200, h: 100 }, middle)).toEqual({ w: 400, h: 250 });
		expect(uncropped({ w: 200, h: 100 }, null)).toEqual({ w: 200, h: 100 });
	});

	test('a crop is kept as its two corners, inside the picture, and the whole picture is no crop', () => {
		expect(cleanCrop({ ...middle, isCircle: undefined } as never)).toEqual(middle);
		expect(cleanCrop({ topLeft: { x: -0.1, y: 0 }, bottomRight: { x: 0.5, y: 1.2 } })).toEqual({ topLeft: { x: 0, y: 0 }, bottomRight: { x: 0.5, y: 1 } });
		expect(cleanCrop({ topLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 1 } })).toBeNull();
		expect(cleanCrop({ topLeft: { x: 0.5, y: 0 }, bottomRight: { x: 0.5, y: 1 } })).toBeNull();
		expect(cleanCrop(null)).toBeNull();
	});

	test('a block is trimmed to where its picture was drawn whole', () => {
		// A tall picture in a wide box has bars at its sides.
		expect(containedPicture({ w: 280, h: 200 }, { w: 100, h: 200 })).toEqual({ x: 90, y: 0, w: 100, h: 200 });
		// A wide picture in a tall box has them above and below.
		expect(containedPicture({ w: 200, h: 300 }, { w: 400, h: 200 })).toEqual({ x: 0, y: 100, w: 200, h: 100 });
		expect(containedPicture({ w: 200, h: 300 }, { w: 0, h: 0 })).toEqual({ x: 0, y: 0, w: 200, h: 300 });
	});

	test('a cropped picture is whole at the proportions of the part kept', () => {
		expect(croppedHeight(200, { w: 400, h: 400 }, null)).toBe(200);
		expect(croppedHeight(200, { w: 400, h: 400 }, middle)).toBeCloseTo(160);
	});
});
