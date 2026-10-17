// The API's input rules, repeated as HTML patterns so the browser explains a mistake before sending. The
// API validates everything again (ADR-011, RATE-04, CALC-03).

/** A positive amount with at most 2 decimals, such as a budget. */
export const AMOUNT = String.raw`(?!0+(\.0{1,2})?$)\d{1,12}(\.\d{1,2})?`;
/** A rate: positive, at most 8 digits before the point and 2 after. */
export const RATE = String.raw`(?!0+(\.0{1,2})?$)\d{1,8}(\.\d{1,2})?`;
/** A project code; stored uppercase. */
export const CODE = String.raw`[A-Za-z0-9][A-Za-z0-9_\-]{0,31}`;
