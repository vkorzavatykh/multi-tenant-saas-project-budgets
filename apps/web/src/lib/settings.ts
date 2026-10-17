// The currencies and time zones an organisation can have, as the browser's Intl knows them: the API
// validates against Node's Intl, which lists the same ISO 4217 codes and IANA zones (UTC only as an alias).
export const CURRENCIES = Intl.supportedValuesOf('currency');
export const TIME_ZONES = [
  'UTC',
  ...Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC'),
];
