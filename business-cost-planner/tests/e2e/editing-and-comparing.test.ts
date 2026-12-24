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
    const rent = digits(await field.inputValue());
    for (const text of ['-5', 'abc', '1e999', 'NaN', 'Infinity', '9'.repeat(40), '12.345.678', '<b>5</b>']) {
      await field.fill(text);
      await field.press('Tab');
      expect(await field.getAttribute('aria-invalid'), text).toBe('true');
      expect(await figures(page), text).toEqual(before);
    }
    // A mistake left in the field does not hide a value that changed elsewhere.
    await page.getByLabel('שטח', { exact: true }).fill('140');
    expect(await field.getAttribute('aria-invalid')).toBe('false');
    expect(digits(await field.inputValue())).toBeGreaterThan(rent);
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

  it('keeps a price per square metre when the location moves', async () => {
    const page = await stage.open();
    await page.getByRole('button', { name: 'שכר דירה', exact: true }).click();
    await page.locator('#details-rent').getByLabel('מחיר למ"ר').fill('150');
    expect(await amount(page, 'rent').inputValue()).toBe('10,500');
    await choosePlace(page, 'חיפה');
    expect(await amount(page, 'rent').inputValue()).toBe('10,500');
    await page.getByLabel('שטח', { exact: true }).fill('100');
    expect(await amount(page, 'rent').inputValue()).toBe('15,000');
  });

  it('takes an opening date from the keyboard, and explains one out of range', async () => {
    const page = await stage.open();
    await choosePlace(page, 'Tokyo');
    const field = page.locator('#opening-date');
    const oldRates = page.locator('.summary .warnings', { hasText: 'שערי החליפין הם מ-22.12.2026' });
    expect(await oldRates.count()).toBe(0);
    // The same number for the day and the month, because their order depends on the browser.
    await field.focus();
    await page.keyboard.type('03032027');
    expect(await field.inputValue()).toBe('2027-03-03');
    expect(await oldRates.count()).toBe(1);
    await page.keyboard.press('Tab');
    expect(await page.locator('#opening-date-error').count()).toBe(0);

    await field.fill('1999-03-03');
    await field.blur();
    expect(await field.getAttribute('aria-invalid')).toBe('true');
    expect(await page.locator('#opening-date-error').textContent()).toContain('בחישוב נשאר 3.3.2027');
    await field.fill('');
    await field.blur();
    expect(await field.inputValue()).toBe('2026-12-23');
    expect(await field.getAttribute('aria-invalid')).toBe('false');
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

  it('quotes an exchange rate in one direction while it is typed', async () => {
    const page = await stage.open();
    await choosePlace(page, 'Tokyo');
    const field = page.getByLabel(/^שער: 1 ILS ב-JPY/).first();
    await field.fill('');
    await field.pressSequentially('155');
    await field.blur();
    expect(await field.inputValue()).toBe('155');
  });

  it('keeps lines that were added to different scenarios apart', async () => {
    const page = await stage.open();
    const addLine = async (name: string, value: string): Promise<void> => {
      const table = page.locator('.cost-table').last();
      await table.getByLabel('הוספת סעיף').fill(name);
      await table.getByRole('button', { name: 'הוספה' }).click();
      await table.locator('.line', { hasText: name }).locator('input').fill(value);
    };
    await page.getByRole('button', { name: 'הוספת תרחיש להשוואה' }).click();
    await addLine('ליווי מקומי', '700');
    await page.getByRole('button', { name: /מעבר לעריכה של תרחיש 1/ }).click();
    await addLine('אבטחת אירועים', '300');
    await page.getByText('השוואה לפי סעיף', { exact: true }).click();
    const lines = page.getByRole('table', { name: /השוואה לפי סעיף/ });
    const cells = async (name: string): Promise<string[]> => (await lines.getByRole('row', { name }).getByRole('cell').allTextContents()).map((text) => text.replace(/[^\d\p{Script=Hebrew} ]/gu, '').trim());
    expect(await cells('ליווי מקומי')).toEqual(['לא רלוונטי', '700']);
    expect(await cells('אבטחת אירועים')).toEqual(['300', 'לא רלוונטי']);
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
