const gstStateCodes: Record<string, string> = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', punjab: '03', chandigarh: '04', uttarakhand: '05',
  haryana: '06', delhi: '07', rajasthan: '08', 'uttar pradesh': '09', bihar: '10', sikkim: '11',
  'arunachal pradesh': '12', nagaland: '13', manipur: '14', mizoram: '15', tripura: '16', meghalaya: '17',
  assam: '18', 'west bengal': '19', jharkhand: '20', odisha: '21', orissa: '21', chhattisgarh: '22',
  'madhya pradesh': '23', gujarat: '24', 'dadra and nagar haveli and daman and diu': '26',
  maharashtra: '27', karnataka: '29', goa: '30', lakshadweep: '31', kerala: '32', 'tamil nadu': '33',
  puducherry: '34', pondicherry: '34', 'andaman and nicobar islands': '35', telangana: '36',
  'andhra pradesh': '37', ladakh: '38',
};

export const buyerBillingStates = Object.entries(gstStateCodes)
  .filter(([name]) => name !== 'orissa' && name !== 'pondicherry')
  .map(([name, code]) => ({ name: name.replace(/\b(?!and\b)[a-z]/gu, letter => letter.toUpperCase()), code }))
  .sort((left, right) => left.name.localeCompare(right.name, 'en-IN'));

export function gstStateCode(state?: string): string | undefined {
  const key = state?.toLowerCase().trim().replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ') ?? '';
  return Object.hasOwn(gstStateCodes, key) ? gstStateCodes[key] : undefined;
}
