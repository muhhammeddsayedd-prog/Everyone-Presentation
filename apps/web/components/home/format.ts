/** "muhammed.abdelrahman@everyone.film" → "Muhammed"; "Synthetic Producer" → "Synthetic". */
export function firstName(name: string) {
  const base = name.includes('@') ? name.split('@')[0].split(/[._-]+/u)[0] : name.trim().split(/\s+/u)[0];
  return base ? base[0].toLocaleUpperCase() + base.slice(1) : 'there';
}
