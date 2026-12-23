import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AxeResults } from 'axe-core';
import type { Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import { busyPage, useStage } from './stage.ts';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** WCAG 2.2 A and AA, as far as a program can judge. */
async function violations(page: Page): Promise<string[]> {
  // The page's policy blocks foreign scripts, so the checker comes in through the debugging protocol.
  await page.evaluate(axeSource);
  const results = await page.evaluate(async (): Promise<AxeResults> => {
    const { axe } = window as unknown as { axe: { run: (options: object) => Promise<AxeResults> } };
    return axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] });
  });
  return results.violations.flatMap((rule) => rule.nodes.map((node) => `${rule.id}: ${node.target.join(' ')} ${node.failureSummary ?? ''}`));
}

/** Registers the checks for one screen size, in light and in dark. */
export function checkAccessibility(viewport: { readonly width: number; readonly height: number }, hasTouch: boolean): void {
  const stage = useStage();
  describe.each(['light', 'dark'] as const)(`${String(viewport.width)} px, %s`, (colorScheme) => {
    const options = { viewport, hasTouch, colorScheme };
    it('passes the automatic WCAG checks, plain and with everything open', async () => {
      const [plain, busy] = await Promise.all([stage.open(options), busyPage(stage, options)]);
      expect(await violations(plain)).toEqual([]);
      expect(await violations(busy)).toEqual([]);
    });

    it('passes with the suggestions and an explanation open, and with no location', async () => {
      const page = await stage.open(options);
      await page.getByRole('combobox', { name: 'מיקום' }).fill('ber');
      await page.getByRole('listbox').getByRole('option').first().waitFor();
      await page.keyboard.press('ArrowDown');
      expect(await violations(page)).toEqual([]);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'הסבר: מדד אמינות' }).click();
      await page.getByRole('tooltip').waitFor();
      expect(await violations(page)).toEqual([]);
      await page.getByRole('button', { name: 'התחלה מחדש' }).click();
      expect(await violations(page)).toEqual([]);
    });
  });
}
