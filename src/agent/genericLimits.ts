/**
 * One source for what makes a role-less pointer-cursor element a plausible control: its name is short, and its box is not a whole banner.
 * Read by the explore screen facts (src/explore/page.ts) and by the click path (genericClick.ts), which must agree on what a "generic
 * clickable" is, so the element explore listed is the element a click finds again.
 */
export const GENERIC_LIMITS = { name: 40, width: 500, height: 200 } as const;
