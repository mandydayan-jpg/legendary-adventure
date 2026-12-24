import type { Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import { busyPage, choosePlace, useStage } from './stage.ts';

const stage = useStage();
const sidewaysOverflow = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Numbers that do not fit their field, amounts broken in two, and the edges that the amounts line up on. */
const numbers = (page: Page): Promise<{ cut: string[]; broken: string[]; edges: number[] }> =>
  page.evaluate(() => {
    const shown = (selector: string): Element[] => [...document.querySelectorAll(selector)].filter((element) => element.getBoundingClientRect().width > 1);
    const lines = (element: Element): number => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
    };
    return {
      cut: shown('input[type="text"]:not([role])')
        .filter((input) => input.scrollWidth > input.clientWidth + 1)
        .map((input) => input.outerHTML.slice(0, 120)),
      broken: shown('td.cell-amount.number, .compare-figure, .compare-lines td')
        .filter((element) => lines(element) > 1)
        .map((element) => element.textContent),
      edges: [...new Set(shown('td.cell-amount').map((cell) => Math.round(cell.getBoundingClientRect().right)))],
    };
  });

describe('layout', () => {
  // 320 px is also what a 1280 px screen gives at 400% zoom (WCAG 1.4.10).
  it('has nothing sticking out sideways at any width', async () => {
    const page = await busyPage(stage, { viewport: { width: 1440, height: 800 } });
    for (const width of [1440, 1100, 900, 899, 768, 640, 639, 560, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      // An open explanation moves back into the window with the next frame.
      await expect.poll(() => sidewaysOverflow(page), { message: `at ${String(width)} px` }).toBeLessThanOrEqual(0);
    }
  });

  it.each([
    ['ישראל', 'ILS', '120000'],
    ['איראן', 'IRR', '20000000000'],
  ])('shows every amount whole and in one column: %s', async (country, currency, revenue) => {
    const page = await stage.open();
    await choosePlace(page, country);
    await page.locator('#monthly-revenue').fill(revenue);
    await page.locator('#monthly-revenue').press('Tab');
    await page.getByLabel('מטבע להמרה ולהשוואה').first().selectOption(currency);
    for (let index = 0; index < 2; index += 1) await page.getByRole('button', { name: 'הוספת תרחיש להשוואה' }).click();
    await page.getByText('השוואה לפי סעיף').click();
    for (const width of [1280, 900, 899, 768, 767, 640, 639, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const { cut, broken, edges } = await numbers(page);
      expect({ width, cut, broken, columns: edges.length }).toEqual({ width, cut: [], broken: [], columns: 1 });
    }
    // On a phone one text shows both ends of a range; a screen reader still finds two cells.
    const range = page.locator('#breakdown').getByRole('row', { name: /^קופה ומסופים/ }).getByRole('cell');
    expect(await range.count()).toBe(3);
    expect(await range.first().textContent()).toMatch(/^[\d,]+$/);
  });

  it('survives larger text spacing (WCAG 1.4.12)', async () => {
    const page = await busyPage(stage, { viewport: { width: 360, height: 780 } });
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const spacing = new CSSStyleSheet();
      spacing.replaceSync('* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }');
      document.adoptedStyleSheets = [spacing];
    });
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'הסבר: מחזור חודשי צפוי' }).click();
    await page.getByRole('tooltip', { name: /^לפני מע/ }).waitFor();
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
  });

  it('has no text below 13 px and no input below 16 px, which would make phones zoom in', async () => {
    const page = await busyPage(stage, { viewport: { width: 360, height: 780 } });
    const small = await page.evaluate(() => {
      const found: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (!parent || walker.currentNode.textContent?.trim() === '' || !parent.checkVisibility()) continue;
        if (parseFloat(getComputedStyle(parent).fontSize) < 13) found.push(parent.outerHTML.slice(0, 90));
      }
      for (const input of document.querySelectorAll('input, select')) {
        if (parseFloat(getComputedStyle(input).fontSize) < 16) found.push(input.outerHTML.slice(0, 90));
      }
      return found;
    });
    expect(small).toEqual([]);
  });

  it('has targets of at least 24 px, or space around them (WCAG 2.5.8), and 44 px for buttons and fields', async () => {
    const page = await busyPage(stage, { viewport: { width: 360, height: 780 }, hasTouch: true });
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.button, .input-frame, .choice-option, .map-zoom button, .scenarios button')]
        .filter((element) => element.checkVisibility())
        .map((element) => ({ element: element.outerHTML.slice(0, 80), height: element.getBoundingClientRect().height }))
        .filter(({ height }) => height < 43.5),
    );
    expect(small).toEqual([]);
  });
});

describe('keyboard', () => {
  it('reaches every control in order and always shows where the focus is', async () => {
    const page = await stage.open();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('דילוג לסיכום העלויות');
    const invisible: string[] = [];
    const seen = new Set<string>();
    for (let step = 0; step < 140; step += 1) {
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const element = document.activeElement;
        if (!element || element === document.body) return null;
        const outlined = (candidate: Element | null): boolean => {
          if (!candidate) return false;
          const style = getComputedStyle(candidate);
          return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
        };
        const box = element.getBoundingClientRect();
        const bar = document.querySelector('.totals-bar[data-visible]')?.getBoundingClientRect();
        return {
          name: element.outerHTML.slice(0, 100),
          visible: outlined(element) || outlined(element.closest('.input-frame')),
          covered: box.bottom <= 0 || box.top >= (bar?.top ?? innerHeight),
        };
      });
      if (!focus) break;
      seen.add(focus.name);
      if (!focus.visible || focus.covered) invisible.push(focus.name);
    }
    expect(invisible).toEqual([]);
    expect(seen.size).toBeGreaterThan(50);
  });

  it('opens an explanation on focus and closes it with Escape', async () => {
    const page = await stage.open();
    const button = page.getByRole('button', { name: 'הסבר: מעמד העסק' });
    await button.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await page.getByRole('tooltip').waitFor();
    expect(await button.getAttribute('aria-describedby')).toBe(await page.getByRole('tooltip').getAttribute('id'));
    await page.keyboard.press('Escape');
    expect(await page.getByRole('tooltip').count()).toBe(0);
  });
});
