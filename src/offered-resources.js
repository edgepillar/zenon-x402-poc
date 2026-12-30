/** The resource of each offer that an official server makes at the moment. */
export const OFFERED = new WeakMap();

/**
 * How the request for each of these offers asks for its resource: the `method`, and whether it `hasContent`. A tool of an MCP server or a
 * task of an agent has neither.
 */
export const ASKED = new WeakMap();
