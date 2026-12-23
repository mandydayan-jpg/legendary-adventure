import { describe, expect, it } from 'vitest';
import { amount, choosePlace, digits, figures, place, useStage } from './stage.ts';

const stage = useStage();

describe('editing', () => {
  it('updates every total and the reliability at once, and can be undone', async () => {
    const page = await stage.open();
    const before = await figures(page);
    const rent = digits(await amount(page, 'rent').inputValue());
    await amount(page, 'rent').fill('14,500');
    const after = await figures(page);
    expect(after.opex - before.opex).toBe(14_500 - rent);
    expect(after.capex).toBe(before.capex);
    expect(after.reliability).toBeGreaterThan(before.reliability);
    await page.getByLabel('מקור הסכום: שכר דירה').fill('חוזה חתום');
    expect(await page.locator('.line', { has: amount(page, 'rent') }).locator('.tags').textContent()).toContain('הוזן ידנית');

    await page.getByRole('button', { name: 'חזרה לנתון המקורי' }).click();
    expect(await figures(page)).toEqual(before);
    await page.getByRole('button', { name: 'ביטול פעולה' }).click();
    expect((await figures(page)).opex).toBe(after.opex);
  });

  it('keeps the last valid amount when the text is not one', async () => {
    const page = await stage.open();
    const before = await figures(page);
    const field = amount(page, 'rent');
    for (const text of ['-5', 'abc', '1e999', 'NaN', 'Infinity', '9'.repeat(40), '12.345.678', '<b>5</b>']) {
      await field.fill(text);
      await field.press('Tab');
      expect(await field.getAttribute('aria-invalid'), text).toBe('true');
      expect(await figures(page), text).toEqual(before);
    }
    await field.fill('0');
    expect((await figures(page)).opex).toBeLessThan(before.opex);
  });

  it('follows the size of the business and the tax status', async () => {
    const page = await stage.open();
    const before = await figures(page);
    await page.getByLabel('שטח', { exact: true }).fill('140');
    const larger = await figures(page);
    expect(larger.capex).toBeGreaterThan(before.capex);
    expect(larger.opex).toBeGreaterThan(before.opex);
    await page.getByRole('radio', { name: /עוסק פטור/ }).check();
    // VAT that cannot be deducted becomes part of the cost.
    const exempt = await figures(page);
    expect(exempt.capex).toBeGreaterThan(larger.capex * 1.1);
  });

  it('adds and removes a line of one\'s own', async () => {
    const page = await stage.open();
    const before = await figures(page);
    const table = page.locator('.cost-table').first();
    await table.getByLabel('הוספת סעיף').fill('<img src=x onerror=alert(1)>');
    await table.getByRole('button', { name: 'הוספה' }).click();
    const line = table.locator('.line', { hasText: '<img src=x' });
    await line.locator('input').fill('10000');
    expect((await figures(page)).capex).toBe(before.capex + 10_000);
    await page.getByRole('button', { name: /הסרת הסעיף/ }).click();
    expect((await figures(page)).capex).toBe(before.capex);
  });
});

describe('comparing', () => {
  it('shows three locations side by side in one currency', async () => {
    const page = await stage.open();
    const add = page.getByRole('button', { name: 'הוספת תרחיש להשוואה' });
    await add.click();
    await choosePlace(page, 'Mitte, Berlin');
    await add.click();
    await choosePlace(page, 'Williamsburg');
    expect(await add.count()).toBe(0);
    const table = page.getByRole('table', { name: 'השוואה', exact: true });
    expect(await table.getByRole('columnheader').allTextContents()).toHaveLength(3);
    const costs = await table.getByRole('row', { name: /עלות פתיחה \(CAPEX\)/ }).locator('.compare-figure').allTextContents();
    expect(costs).toHaveLength(3);
    for (const cost of costs) expect(cost).toContain('₪');

    // Doubling the rate doubles the scenario that is in dollars.
    const rate = page.getByLabel(/^שער: 1 USD ב-ILS/);
    const quoted = digits(await rate.inputValue());
    await rate.fill(String(quoted * 2));
    const doubled = await table.getByRole('row', { name: /עלות פתיחה \(CAPEX\)/ }).locator('.compare-figure').allTextContents();
    // The field shows four decimals of the rate, so the result is off by a few parts in 100,000.
    expect(digits(doubled[2]!) / digits(costs[2]!)).toBeCloseTo(2, 3);

    await table.getByRole('button', { name: /הסרה של תרחיש 2/ }).click();
    expect(await table.getByRole('columnheader').allTextContents()).toHaveLength(2);
  });

  it('says what happened to typed amounts when the currency changes', async () => {
    const page = await stage.open();
    await amount(page, 'rent').fill('14500');
    await page.locator('#monthly-revenue').fill('100000');
    await choosePlace(page, 'London');
    expect(await page.locator('.notice').textContent()).toContain('המטבע השתנה מ-ILS ל-GBP');
    expect(await page.locator('.notice').textContent()).toContain('הוסר סכום אחד');
    await page.locator('.notice').getByRole('button', { name: 'ביטול' }).click();
    expect(await amount(page, 'rent').inputValue()).toBe('14,500');
    expect(await place(page)).toContain('פלורנטין');
  });
});
