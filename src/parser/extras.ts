import type { FieldConfidence } from '../types';

export interface ExtrasResult {
  availableDate: FieldConfidence<string>;
  contact: FieldConfidence<string>;
  petsAllowed: FieldConfidence<boolean>;
  furnished: FieldConfidence<boolean>;
}

const MONTHS =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function extractAvailableDate(text: string): FieldConfidence<string> {
  if (
    /\bavailable\s+now\b|\bavail(?:able)?\s+immediately\b|\bmove\s?in\s+(?:now|today|asap)\b|\bdisponible\s+ahora\b|\bdisponible\s+desde\s+ya\b|\bdisponible\s+de\s+inmediato\b/i.test(
      text,
    )
  ) {
    const m = text.match(
      /\bavailable\s+now\b|\bavail(?:able)?\s+immediately\b|\bmove\s?in\s+(?:now|today|asap)\b|\bdisponible\s+ahora\b|\bdisponible\s+desde\s+ya\b|\bdisponible\s+de\s+inmediato\b/i,
    );
    return { value: 'now', confidence: 'high', matchedText: m?.[0]?.trim() };
  }

  // "available 8/1", "avail 08/01", "move in 9/15", or Spanish "disponible desde 8/1",
  // "a partir de 9/15".
  const numericRe =
    /\b(?:available|avail|move\s?in|from|starting|disponible\s+desde|a\s+partir\s+de)\b[:\s]*(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)/i;
  const numeric = text.match(numericRe);
  if (numeric) {
    return { value: numeric[1], confidence: 'high', matchedText: numeric[0].trim() };
  }

  // "available Sept 1", "move in September 1st", "avail Aug 1".
  const monthRe = new RegExp(
    `\\b(?:available|avail|move\\s?in|from|starting|disponible\\s+desde|a\\s+partir\\s+de)\\b[:\\s]*(${MONTHS}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?)`,
    'i',
  );
  const month = text.match(monthRe);
  if (month) {
    return { value: month[1].replace(/\s+/g, ' ').trim(), confidence: 'high', matchedText: month[0].trim() };
  }

  // Bare "Sept 1" / "August 1st" near an availability word anywhere.
  const bareMonth = text.match(new RegExp(`\\b(${MONTHS}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?)\\b`, 'i'));
  if (bareMonth && /avail|move\s?in|disponible|a\s+partir\s+de/i.test(text)) {
    return { value: bareMonth[1].replace(/\s+/g, ' ').trim(), confidence: 'medium', matchedText: bareMonth[1].trim() };
  }

  return { value: null, confidence: 'low' };
}

function extractContact(text: string): FieldConfidence<string> {
  const email = text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/);
  if (email) {
    return { value: email[0], confidence: 'high', matchedText: email[0] };
  }

  // Phone: (123) 456-7890, 123-456-7890, 123.456.7890, 1234567890.
  const phone = text.match(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/);
  if (phone) {
    return { value: phone[0].trim(), confidence: 'high', matchedText: phone[0].trim() };
  }

  // "@handle" social mentions.
  const handle = text.match(/(?<![A-Za-z0-9])@([A-Za-z0-9._]{2,30})\b/);
  if (handle) {
    return { value: '@' + handle[1], confidence: 'medium', matchedText: handle[0] };
  }

  // "DM me", "PM me", "message me", "text me", or Spanish "mandar mensaje",
  // "inbox", "wasap"/"whatsapp".
  const contactPhraseRe =
    /\b(dm|pm|message|msg|text|inbox|call)\s+me\b|\bplease\s+dm\b|\bdm\s+for\s+(?:info|details)\b|\bmandar\s+mensaje\b|\bmandar\s+inbox\b|\bwasap\b|\bwhatsapp\b/i;
  if (contactPhraseRe.test(text)) {
    const m = text.match(contactPhraseRe);
    return { value: m?.[0]?.trim() ?? 'DM', confidence: 'low', matchedText: m?.[0]?.trim() };
  }

  return { value: null, confidence: 'low' };
}

function extractPets(text: string): FieldConfidence<boolean> {
  const noPetsRe =
    /\bno\s+pets\b|\bpets?\s+not\s+allowed\b|\bno\s+dogs?\b(?!\s+or)|\bpet\s?free\b|\bno\s+se\s+aceptan\s+mascotas\b/i;
  if (noPetsRe.test(text)) {
    const m = text.match(noPetsRe);
    return { value: false, confidence: 'high', matchedText: m?.[0]?.trim() };
  }
  const petsOkRe =
    /\bpets?\s+(?:ok|okay|welcome|allowed|friendly)\b|\bpet[\s-]?friendly\b|\bdogs?\s+ok(?:ay)?\b|\bcats?\s+ok(?:ay)?\b|\bse\s+aceptan\s+mascotas\b|\bmascotas\s+bienvenidas\b/i;
  if (petsOkRe.test(text)) {
    const m = text.match(petsOkRe);
    return { value: true, confidence: 'high', matchedText: m?.[0]?.trim() };
  }
  return { value: null, confidence: 'low' };
}

function extractFurnished(text: string): FieldConfidence<boolean> {
  const unfurnishedRe = /\bunfurnished\b|\bnot\s+furnished\b|\bno\s+furniture\b|\bsin\s+amueblar\b/i;
  if (unfurnishedRe.test(text)) {
    const m = text.match(unfurnishedRe);
    return { value: false, confidence: 'high', matchedText: m?.[0]?.trim() };
  }
  const furnishedRe =
    /\bfully\s+furnished\b|\bfurnished\b|\bcomes\s+furnished\b|\bwith\s+furniture\b|\bsemi\s+amueblado\b|\bamueblado\b/i;
  if (furnishedRe.test(text)) {
    const m = text.match(furnishedRe);
    return { value: true, confidence: 'high', matchedText: m?.[0]?.trim() };
  }
  return { value: null, confidence: 'low' };
}

export function extractExtras(text: string): ExtrasResult {
  return {
    availableDate: extractAvailableDate(text),
    contact: extractContact(text),
    petsAllowed: extractPets(text),
    furnished: extractFurnished(text),
  };
}
