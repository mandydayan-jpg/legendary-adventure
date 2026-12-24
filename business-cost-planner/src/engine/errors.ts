/** Every failure the calculation engine can raise. The UI maps codes to Hebrew text. */
export type CalcErrorCode =
  | 'not_a_number'
  | 'negative'
  | 'overflow'
  | 'division_by_zero'
  | 'unknown_currency'
  | 'invalid_range'
  | 'invalid_date';

export class CalcError extends Error {
  readonly code: CalcErrorCode;

  constructor(code: CalcErrorCode, message: string) {
    super(message);
    this.name = 'CalcError';
    this.code = code;
  }
}
