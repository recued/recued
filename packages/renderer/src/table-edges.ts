/** A decoration beside the table, outside its rows and the tab order. */
export const TABLE_EDGES = '<div class="result-table-edges" aria-hidden="true"><span></span><span></span></div>';

/** The table sizes a single grid cell. A layer in the same cell has its
 *  outer strips clipped off. At rest both marks sit in those strips. As
 *  the table slides away, a mark sticks to the scrollport and comes out
 *  of the clip. The browser does this on layout as well as on scroll,
 *  including on public pages without scripts. */
export const tableEdgeStyles = (rail: string): string => `
@media screen {
  ${rail} {
    display: grid;
    grid-template-columns: minmax(min-content, 1fr);
    isolation: isolate;
    /* Borrow room from the card padding. Keep the table's width and text
       positions, including when the last visible column is an amount. */
    --gutter: var(--table-edge-room, 7px);
    --strip: 14px;
    /* A table in a coloured block says so, or a stripe of another colour stands beside its text. */
    --behind: var(--table-edge-behind, var(--surface));
    scroll-padding-inline: var(--strip);
    margin-inline: calc(-1 * var(--gutter));
    padding-inline: var(--gutter);
    max-width: none;
  }
  ${rail} > :is(table, .result-table-edges) { grid-area: 1 / 1; }
  ${rail} > .result-table-edges {
    display: flex;
    direction: ltr;
    justify-content: space-between;
    margin-inline: calc(-1 * var(--gutter));
    contain: size;
    /* A fractional column width can outlast the rounded scroll range. */
    clip-path: inset(0 calc(var(--strip) + 1px));
    pointer-events: none;
    z-index: 2;
  }
  ${rail} > .result-table-edges > span {
    width: var(--strip);
    position: sticky;
    inset-inline-start: calc(-1 * var(--gutter));
    background: linear-gradient(to right, color-mix(in srgb, var(--accent) 24%, var(--behind)), var(--behind) 68%, transparent);
  }
  ${rail} > .result-table-edges > span:last-child {
    inset-inline-start: auto;
    inset-inline-end: calc(-1 * var(--gutter));
    transform: scaleX(-1);
  }
  ${rail} > .result-table-edges > span::before {
    content: "";
    display: block;
    position: sticky;
    top: 12px;
    margin: 12px 0 0 4px;
    box-sizing: border-box;
    width: 9px;
    height: 9px;
    border: solid var(--accent);
    border-width: 0 0 2px 2px;
    transform: rotate(45deg);
  }
}
`;
