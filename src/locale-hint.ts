/** Product-local entry hint. Reading a URL never stores a preference or changes other parameters. */
export function matchLocaleTag<T extends string>(available: readonly T[], value: string): T | null {
  if (value.length > 80) return null;
  try {
    const tag = new Intl.Locale(value.trim().replace(/_/g, "-"));
    let candidates: string[];
    if (tag.language === "zh") {
      candidates = tag.maximize().script === "Hant" ? ["zh-Hant", "zh-TW"] : ["zh-Hans", "zh-CN", "zh"];
    } else if (tag.language === "pt") {
      candidates = ["pt-BR", "pt"];
    } else candidates = [tag.language];
    return candidates.find((id): id is T => available.includes(id as T)) ?? null;
  } catch { return null; }
}
export function localeHint<T extends string>(available: readonly T[], search = typeof location === "undefined" ? "" : location.search): T | null {
  const values = new URLSearchParams(search).getAll("lang");
  return values.length === 1 ? matchLocaleTag(available, values[0]) : null;
}
