/** The operator's real licence number, or '' when they have not entered one (the server stores a placeholder). */
export function realLicenceNumber(p: { talaLicense?: string } | null | undefined): string {
  const n = (p?.talaLicense || '').trim();
  return n && n !== 'TALA-PENDING-REVIEW' ? n : '';
}
