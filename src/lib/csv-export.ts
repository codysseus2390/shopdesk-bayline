const FORMULA_START = /^[=+\-@\t\r]/;
const NUMBER_OR_CURRENCY = /^[+-]?(?:\$\d|\d)[\d,]*(?:\.\d+)?$/;

/** Quote a CSV cell. Prefix only text a spreadsheet would treat as a formula. */
export function csvCell(value: string): string {
  const formula = FORMULA_START.test(value) && !NUMBER_OR_CURRENCY.test(value);
  const text = formula ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}
