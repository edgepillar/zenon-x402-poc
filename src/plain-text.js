/** A text of somebody else for the terminal. Some characters could move or hide what is there. */
export const plainText = text => String(text).replace(/\p{C}/gu, '?');
