/** A number and its word in the form that fits: `1 recipe`, `2 recipes`, `1 entry`, `3 entries`.
 *
 *  Pages printed "1 recipes" and "1 linked jobs": a word written behind a number is right for every number but one, so nobody
 *  sees it until somebody has one of something. */
export const counted = (count: number, one: string, many: string = `${one}s`): string =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;
