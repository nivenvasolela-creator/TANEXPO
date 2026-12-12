/**
 * Trip price from a package's listed price and pricing unit. Shared by the traveler's budget
 * estimate and the server, which uses it for bookings made without an operator quote.
 */
export function estimateTripTZS(priceTZS: number, unit: string, travelers: number): number {
  const n = Math.max(1, Math.floor(travelers) || 1);
  const u = String(unit || '').toLowerCase();
  if (u.includes('vehicle')) {
    const seats = Number(u.match(/up to (\d+)/)?.[1]) || 6;
    return priceTZS * Math.ceil(n / seats);
  }
  if (u.includes('couple')) return priceTZS * Math.ceil(n / 2);
  if (u.includes('person') || u.includes('pax') || u.includes('traveler')) return priceTZS * n;
  return priceTZS; // per group / per trip
}
