import { expect, type Locator, type Page } from '@playwright/test';

/** Click the drawing itself so the event starts inside the SVG. */
export const clickActionGlyph = async (page: Page, control: Locator): Promise<void> => {
  const shapes = 'path, circle, rect, line, polyline';
  const icon = control.locator('svg').filter({ has: page.locator(shapes) }).first();
  const prepared: { position?: { x: number; y: number } } = {};
  // A detached path can still return a screen matrix. Retry only the measurement.
  await expect(async () => {
    prepared.position = await icon.evaluate((svg, selector) => {
      const shape = svg.querySelector<SVGGeometryElement>(selector);
      const bounds = svg.getBoundingClientRect();
      const matrix = shape?.getScreenCTM();
      if (!shape?.isConnected || !matrix || !bounds.width || !bounds.height) {
        throw new Error('The action glyph is not rendered.');
      }
      const point = shape.getPointAtLength(shape.getTotalLength() * 0.37);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      return { x: screen.x - bounds.left, y: screen.y - bounds.top };
    }, shapes);
  }).toPass({ timeout: 10_000 });
  // Keep the point relative to the icon so Playwright can follow a repaint before clicking.
  // Some cases deliberately click a disabled button to check that it ignores a second press.
  await icon.click({ position: prepared.position, force: await control.isDisabled() });
};
