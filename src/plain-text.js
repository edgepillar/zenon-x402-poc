/** A text of somebody else for the terminal. Some characters could move or hide what is there. */
export const plainText = text => String(text).replace(/\p{C}/gu, '?');

/** The same for a text with several lines, such as the goods of a shop. */
export const plainLines = text => String(text).replace(/[^\P{C}\n\t]/gu, '?');
