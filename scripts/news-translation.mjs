import { readFileSync } from 'node:fs';
import { readMarkdown } from './news-policy.mjs';

const localeCatalog = JSON.parse(
  readFileSync(new URL('../src/content/news-translation-locales.json', import.meta.url), 'utf8')
);
const fields = ['title', 'description', 'body'];
const limits = { title: 150, description: 420, body: 20_000 };
const reviewFlags = [
  'claimsVerified',
  'legalStatusVerified',
  'officialCitationsVerified',
  'targetLanguageVerified',
];
const controls =
  /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;

function failure(reason) {
  return { success: false, reason };
}

function exactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validLocales(locales, input) {
  return (
    Array.isArray(locales) &&
    locales.length > 0 &&
    new Set(locales).size === locales.length &&
    locales.every((locale) => typeof locale === 'string' && Object.hasOwn(localeCatalog, locale)) &&
    exactKeys(input, locales)
  );
}

function validText(value, limit, multiline = false) {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= limit &&
    value === value.trim() &&
    !controls.test(value) &&
    (multiline || !/[\r\n\t\u2028\u2029]/.test(value))
  );
}

function fold(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\p{Zs}/gu, ' ')
    .toLowerCase();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lookup(groups) {
  return new Map(
    Object.entries(groups).flatMap(([key, names]) =>
      names.split('|').map((name) => [fold(name), key])
    )
  );
}

const units = lookup({
  EUR: '€|euro|euros|eur|ευρώ|євро',
  USD: '$|us$|us dollar|us dollars|us-dollar|usd',
  GBP: '£|gbp',
  PLN: 'pln|zł',
  SEK: 'sek',
  percent:
    '%|percent|per cent|prozent|procent|pour cent|por ciento|per cento|por cento|відсотків|відсотки|відсоток|procenta|procento|τοις εκατό',
  percentagePoints:
    'percentage points|percentage point|prozentpunkte|prozentpunkt|points de pourcentage|point de pourcentage|puntos porcentuales|punti percentuali|pontos percentuais|punktów procentowych|procentenheter|відсоткових пунктів|procentních bodů|ποσοστιαίες μονάδες',
});
const scales = lookup({
  thousand: 'thousand|tausend|mille|mil|mila|tysięcy|tys.|tusen|tisíc|тисяч|χιλιάδες',
  million:
    'million|millions|millón|millones|milione|milioni|millionen|mio.|milhão|milhões|miljon|miljoner|milion|miliony|milionów|milionů|mil.|мільйон|мільйонів|εκατομμύρια',
  billion:
    'billion|billions|milliard|milliards|milliarde|milliarden|mrd.|miliardo|miliardi|mil millones|mil milhões|miliard|miliardy|mld.|miljard|miljarder|мільярд|мільярдів|δισεκατομμύρια',
});

function alternatives(forms) {
  return [...forms.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join('|');
}

const unitPattern = `(?:${alternatives(units)})(?!\\p{L})`;
const amountPattern = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(${unitPattern})\\s*)?([+-]?\\d+(?:[.,]\\d+| \\d{3}(?!\\d))*)(?:\\s*(${alternatives(scales)})(?!\\p{L}))?(?:\\s*(${unitPattern}))?`,
  'gu'
);

const inflectedMonths = {
  pl: 'styczniu lutym marcu kwietniu maju czerwcu lipcu sierpniu wrześniu październiku listopadzie grudniu',
  cs: 'lednu únoru březnu dubnu květnu červnu červenci srpnu září říjnu listopadu prosinci',
  uk: 'січні лютому березні квітні травні червні липні серпні вересні жовтні листопаді грудні',
  el: 'Ιανουάριο Φεβρουάριο Μάρτιο Απρίλιο Μάιο Ιούνιο Ιούλιο Αύγουστο Σεπτέμβριο Οκτώβριο Νοέμβριο Δεκέμβριο',
};

function monthNames(locale) {
  const names = new Map();
  for (const language of new Set(['en', locale])) {
    for (const options of [
      { month: 'long' },
      { month: 'long', day: 'numeric' },
      { month: 'short', day: 'numeric' },
    ]) {
      const format = new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' });
      for (let month = 1; month <= 12; month += 1) {
        const parts = format.formatToParts(new Date(Date.UTC(2026, month - 1, 15)));
        const name = fold(parts.find((part) => part.type === 'month').value).replace(/\.$/, '');
        if (/^\p{L}/u.test(name)) names.set(name, String(month).padStart(2, '0'));
      }
    }
  }
  inflectedMonths[locale]?.split(' ').forEach((name, index) => {
    names.set(fold(name), String(index + 1).padStart(2, '0'));
  });
  return names;
}

function dateKey(year, month, day) {
  const prefix = `${year}-${month.padStart(2, '0')}`;
  if (Number(month) < 1 || Number(month) > 12) return null;
  if (!day) return prefix;

  const date = `${prefix}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(date) ? null : date;
}

function removeDates(text, locale, facts) {
  const names = monthNames(locale);
  const words = alternatives(names);
  const ordinal = '(\\d{1,2})(?:st|nd|rd|th|er|ης|η|:[ae]|\\.[ºª]|[.º°])?';
  const month = `(${words})\\.?`;
  const yearLink = '(?:(?:de|del|of|roku|του|des jahres)\\s+)?';
  const monthDayYear = new RegExp(
    `(?<!\\p{L})${month}\\s+${ordinal},?\\s+${yearLink}(\\d{4})(?!\\d)`,
    'gu'
  );
  const dayMonthYear = new RegExp(
    `(?<!\\d)${ordinal}\\s+(?:(?:de|of)\\s+)?${month},?\\s+${yearLink}(\\d{4})(?!\\d)`,
    'gu'
  );
  const monthYear = new RegExp(`(?<!\\p{L})${month}\\s+${yearLink}(\\d{4})(?!\\d)`, 'gu');
  const monthDay = new RegExp(`(?<!\\p{L})${month}\\s+${ordinal}(?![\\d.,]|\\s*%)`, 'gu');
  const dayMonth = new RegExp(`(?<!\\d)${ordinal}\\s+(?:(?:de|of)\\s+)?${month}(?!\\p{L})`, 'gu');

  function remember(match, year, month, day) {
    const date = dateKey(year ?? '2000', month, day);
    if (!date) return match;
    facts.push(`date:${year ? date : date.slice(4)}`);
    return '\n';
  }

  return text
    .replace(/(?<!\d)(\d{4})-(\d{2})(?:-(\d{2}))?(?!\d)/g, (match, year, month, day) =>
      remember(match, year, month, day)
    )
    .replace(monthDayYear, (match, month, day, year) =>
      remember(match, year, names.get(month), day)
    )
    .replace(dayMonthYear, (match, day, month, year) =>
      remember(match, year, names.get(month), day)
    )
    .replace(monthYear, (match, month, year) => remember(match, year, names.get(month)))
    .replace(
      /(?<!\d)(\d{1,2}) *([./]) *(\d{1,2}) *\2 *(\d{4})(?!\d)/g,
      (match, first, _, second, year) =>
        locale === 'en'
          ? remember(match, year, first, second)
          : remember(match, year, second, first)
    )
    .replace(monthDay, (match, month, day) => remember(match, undefined, names.get(month), day))
    .replace(dayMonth, (match, day, month) => remember(match, undefined, names.get(month), day));
}

function canonicalNumber(raw, decimal, grouping) {
  const [whole, fraction = '', extra] = raw.replace(/^[+-]/, '').split(decimal);
  const groups = whole.split(whole.includes(' ') ? ' ' : grouping);
  if (
    extra !== undefined ||
    !/^\d+$/.test(groups[0]) ||
    !/^\d*$/.test(fraction) ||
    (groups.length > 1 &&
      (groups[0].length > 3 || groups.slice(1).some((group) => !/^\d{3}$/.test(group))))
  ) {
    return null;
  }

  return `${raw.startsWith('-') ? '-' : ''}${groups.join('')}${fraction ? `.${fraction}` : ''}`;
}

function factsIn(value, locale) {
  const facts = [...value.matchAll(/\p{N}/gu)]
    .map(([symbol]) => symbol)
    .filter((symbol) => !/^[0-9]$/.test(symbol))
    .map((symbol) => `numeric-symbol:${symbol}`);
  const identifiers = value
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/\b(?:\d{2,6}-[A-Z]{1,6}|[A-Z]{1,6}-\d{1,6})\b/g, (code) => {
      facts.push(`identifier:${code}`);
      return '\n';
    });
  const withoutDates = removeDates(fold(identifiers), locale, facts);
  const format = new Intl.NumberFormat(locale).formatToParts(12345.6);
  const decimal = format.find((part) => part.type === 'decimal').value;
  const grouping = fold(format.find((part) => part.type === 'group')?.value ?? ' ');
  const amounts = [];

  for (const [, before, raw, scale, after] of withoutDates.matchAll(amountPattern)) {
    const unit = [units.get(before), scales.get(scale), units.get(after)].filter(Boolean);
    // Currency placement can change, while the same unit and scale must remain attached.
    const kind = unit.sort().join(':');
    const canonical = canonicalNumber(raw, decimal, grouping);
    amounts.push({
      exact: `${raw}|${kind}`,
      canonical: canonical && `${canonical}|${kind}`,
    });
  }
  return { facts: facts.sort(), amounts };
}

function sameFacts(source, translation) {
  if (
    source.facts.length !== translation.facts.length ||
    source.facts.some((fact, index) => fact !== translation.facts[index]) ||
    source.amounts.length !== translation.amounts.length
  ) {
    return false;
  }

  const remaining = [...source.amounts];
  const localized = [];
  for (const amount of translation.amounts) {
    if (amount.canonical !== null) {
      localized.push(amount);
      continue;
    }

    // Foreign punctuation is safe to retain only when it has no local numeric reading.
    const index = remaining.findIndex((candidate) => candidate.exact === amount.exact);
    if (index < 0) return false;
    remaining.splice(index, 1);
  }
  return localized.every((amount) => {
    const index = remaining.findIndex(
      (candidate) =>
        candidate.canonical === amount.canonical ||
        (candidate.canonical === null && candidate.exact === amount.exact)
    );
    if (index < 0) return false;
    remaining.splice(index, 1);
    return true;
  });
}

function sameSet(left, right) {
  return left.size === right.size && [...left].every((item) => right.has(item));
}

export function validateTranslations(article, locales, input) {
  if (!validLocales(locales, input))
    return failure('Translations must contain exactly the requested locales.');
  if (!fields.every((field) => validText(article?.[field], limits[field], field === 'body'))) {
    return failure('The English source article has invalid translation fields.');
  }

  try {
    const original = readMarkdown(article.body);
    const officialUrls = new Set(article.sources.map(({ url }) => url));
    if (
      original.rejected.size ||
      original.citedLinks.size === 0 ||
      [...original.links].some((url) => !officialUrls.has(url) || !url.startsWith('https://'))
    ) {
      return failure(
        'The English source article has unsafe Markdown or missing official citations.'
      );
    }
    const originalFacts = {
      title: factsIn(article.title, 'en'),
      description: factsIn(article.description, 'en'),
      body: factsIn(original.text, 'en'),
    };

    for (const locale of locales) {
      const translated = input[locale];
      if (!exactKeys(translated, fields))
        return failure(`${locale} must contain only title, description and body.`);
      for (const field of fields) {
        if (!validText(translated[field], limits[field], field === 'body')) {
          return failure(`${locale} ${field} is empty, oversized, or contains unsafe formatting.`);
        }
      }
      if (translated.body === article.body)
        return failure(`${locale} body is unchanged from the English source.`);

      const markdown = readMarkdown(translated.body);
      if (markdown.rejected.size) {
        return failure(
          `${locale} body contains unsupported Markdown: ${[...markdown.rejected].join(', ')}.`
        );
      }
      if (
        !sameSet(original.citedLinks, markdown.citedLinks) ||
        !sameSet(original.links, markdown.links)
      ) {
        return failure(`${locale} body changes the official citation URLs.`);
      }
      for (const field of fields) {
        const translatedText = field === 'body' ? markdown.text : translated[field];
        if (!sameFacts(originalFacts[field], factsIn(translatedText, locale))) {
          return failure(
            `${locale} ${field} changes a number, date, unit, or official identifier.`
          );
        }
      }
    }
  } catch {
    return failure('The translated Markdown or English source could not be validated.');
  }

  return { success: true, translations: input };
}

export function validateTranslationReview(locales, input) {
  if (!validLocales(locales, input))
    return failure('Translation review must contain exactly the requested locales.');
  for (const locale of locales) {
    const review = input[locale];
    if (
      !exactKeys(review, ['decision', 'reason', ...reviewFlags]) ||
      !validText(review.reason, 600)
    ) {
      return failure(`${locale} review is missing a decision, reason, or verification flag.`);
    }
    if (review.decision !== 'approve' || reviewFlags.some((flag) => review[flag] !== true)) {
      return failure(`${locale} translation requires review: ${review.reason}`);
    }
  }
  return { success: true, reviews: input };
}
