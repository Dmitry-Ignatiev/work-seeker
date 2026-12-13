/** Pure helpers to recognise Israeli and remote locations in free-text location fields. */

const ISRAEL =
  /\b(israel|tel[\s-]?aviv|tlv|herzliy?a|haifa|jerusalem|petah[\s-]?tik?va|petach[\s-]?tikva|ra'?anana|ramat[\s-]?gan|be'?er[\s-]?sheva|beersheba|netanya|rehovot|yokneam|yoqneam|hod[\s-]?hasharon|kfar[\s-]?saba|or[\s-]?yehuda|modi'?in|caesarea|givatayim|airport[\s-]?city|bnei[\s-]?brak|holon|rishon|ness[\s-]?ziona|ashdod|nazareth|matam)\b|ישראל|תל[\s-]?אביב|ת"א|המרכז|הרצליה|חיפה|ירושלים|פתח[\s-]?תקווה|רעננה|רמת[\s-]?גן|באר[\s-]?שבע|נתניה|רחובות|יקנעם|הצפון|הדרום|השרון/i;
const REMOTE = /\b(remote|anywhere|work from home|wfh|distributed)\b|מהבית|היברידי מלא/i;

export function isIsraelLocation(text: string | undefined | null): boolean {
  return Boolean(text && (ISRAEL.test(text) || /^\s*IL\s*$/.test(text)));
}

export function isRemoteLocation(text: string | undefined | null): boolean {
  return Boolean(text && REMOTE.test(text));
}

/** Remote words and filler that say nothing about where the worker must live. */
const REMOTE_FILLER =
  /\b(remote|remotely|anywhere|work from home|wfh|distributed|fully|full|100%|job|jobs|position|first|friendly|only|role|based|home|office|hybrid|optional|or|and|in|the|of|from)\b|[()[\]·,;:|/\-–—•]+/gi;
/** Regions an Israeli resident can work remotely for. Anything else ("USA", "Australia", "Europe") is out. */
const OPEN_TO_ISRAEL = /^(worldwide|world|global|globally|international|emea|israel|il|earth|any(where)? (location|country|timezone))$/i;
/** Titles that limit who may apply ("US only", "Based in CA or NC only"). */
const TITLE_RESTRICTION =
  /\bbased in\b|\bmust (live|reside)\b|\b(us|usa|u\.s\.?|uk|eu|canada|europe|latam|apac|americas?|north america)[\s-]*(only|based|residents?)\b/i;

/**
 * A remote job abroad that someone living in Israel can take: remote with no country, or open worldwide / to
 * EMEA / to Israel. "Remote - USA", "United States - Remote" and "Remote (Based in CA only)" are not.
 */
export function isRemoteOpenToIsrael(location: string | undefined | null, title = ''): boolean {
  if (TITLE_RESTRICTION.test(title)) return false;
  if (isIsraelLocation(location)) return true;
  const places = (location ?? '')
    .replace(REMOTE_FILLER, ' ')
    .split(/\s{2,}|\s*\n\s*/)
    .map(part => part.trim())
    .filter(Boolean);
  const rest = places.join(' ').replace(/\s+/g, ' ').trim();
  if (!rest) return true; // "Remote", "Remote job", "Anywhere"
  return rest.split(' ').every(word => OPEN_TO_ISRAEL.test(word)) || OPEN_TO_ISRAEL.test(rest);
}
