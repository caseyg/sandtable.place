/**
 * A picture of a table as it stands, drawn by the table page (the Screenshot and Download menu items).
 *
 * The longest side, in pixels: twice the table's own size where that fits, so small words stay
 * sharp when the picture is zoomed. A phone gets the smaller one, which is as much as it can draw
 * without running short of memory.
 */
export const TABLE_PICTURE_MAX_SIDE = 4096;
export const TABLE_PICTURE_MAX_SIDE_TOUCH = 2400;
export const TABLE_PICTURE_MAX_BYTES = 12 * 1024 * 1024;

/** Where the table page reads another site's picture from, to draw it into a picture of the table (`/api/tables/picture`). */
export const tablePictureSrc = (src: string) => `/api/tables/picture?src=${encodeURIComponent(src)}`;
