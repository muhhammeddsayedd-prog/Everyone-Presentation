/** Download filenames (cycle 12): `everyone-{project}-{lane}-{yyyy-mm-dd}.{ext}`, ASCII only so every system keeps them.
 * Arabic project names are transliterated letter by letter; anything still unusable falls back to `project`. The same
 * name is reported by the API and sent in Content-Disposition. The date is the version's capture day (UTC); downloading an
 * unchanged draft again reuses that version, so it keeps its first capture day. */
const ARABIC: Record<string, string> = {
  'ا': 'a', 'أ': 'a', 'إ': 'i', 'آ': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z',
  'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'ه': 'h', 'ة': 'a', 'و': 'w', 'ؤ': 'w', 'ي': 'y', 'ى': 'a', 'ئ': 'y', 'ء': '', '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};
export type DownloadFormat = 'pdf' | 'pptx' | 'keynote';
export function downloadSlug(value: string): string {
  const latin = [...value.normalize('NFKD')].map(character => ARABIC[character] ?? character).join('').replace(/[̀-ًͯ-ٰٟ]/gu, '');
  const slug = latin.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 60).replace(/-+$/u, '');
  return slug || 'project';
}
const LANE: Record<string, string> = { shortlist: 'shortlist', selection: 'selection', final: 'final-cast' };
/** The file name for one lane's download; `date` is the version's capture time (ISO). */
export function downloadFilename(projectName: string, output: string, date: string, format: DownloadFormat): string {
  const day = /^\d{4}-\d{2}-\d{2}/u.exec(date)?.[0] ?? new Date().toISOString().slice(0, 10);
  const base = `everyone-${downloadSlug(projectName)}-${LANE[output] ?? downloadSlug(output)}-${day}`;
  return format === 'pdf' ? `${base}.pdf` : format === 'keynote' ? `${base}-keynote.pptx` : `${base}.pptx`;
}
/** Content-Disposition for a download: the ASCII name plus the UTF-8 original for clients that support it. */
export function attachmentHeader(filename: string, original?: string): string {
  const ascii = filename.replace(/[^A-Za-z0-9._-]/gu, '_');
  return `attachment; filename="${ascii}"${original && original !== ascii ? `; filename*=UTF-8''${encodeURIComponent(original)}` : ''}`;
}
