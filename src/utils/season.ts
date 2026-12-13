const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** True if the guide's "best time to visit" text covers this month (0-11). Understands "Year-round" and "June to October" / "November - May" ranges. */
export function goodInMonth(bestTime: string, month: number): boolean {
  const text = bestTime.toLowerCase();
  if (/year[\s-]*round/.test(text)) return true;
  const re = new RegExp(`(${MONTHS.join('|')})\\s*(?:to|-|–|—|through|until)\\s*(?:late |early |mid[- ])?(${MONTHS.join('|')})`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const a = MONTHS.indexOf(m[1]);
    const b = MONTHS.indexOf(m[2]);
    if (a <= b ? month >= a && month <= b : month >= a || month <= b) return true;
  }
  return false;
}
