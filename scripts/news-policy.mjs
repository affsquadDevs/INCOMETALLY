import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { z } from 'zod';

const officialHosts = {
  US: ['irs.gov', 'treasury.gov', 'federalregister.gov', 'govinfo.gov', 'congress.gov', 'ssa.gov'],
  DE: [
    'bundesfinanzministerium.de',
    'bmas.de',
    'gesetze-im-internet.de',
    'recht.bund.de',
    'bundestag.de',
    'dserver.bundestag.de',
  ],
  UK: ['gov.uk', 'legislation.gov.uk', 'parliament.uk', 'bills.parliament.uk'],
  PL: [
    'gov.pl',
    'podatki.gov.pl',
    'dziennikustaw.gov.pl',
    'eli.gov.pl',
    'isap.sejm.gov.pl',
    'zus.pl',
  ],
  FR: ['impots.gouv.fr', 'bofip.impots.gouv.fr', 'legifrance.gouv.fr', 'urssaf.fr'],
  ES: ['agenciatributaria.gob.es', 'sede.agenciatributaria.gob.es', 'boe.es', 'seg-social.es'],
  IT: [
    'agenziaentrate.gov.it',
    'gazzettaufficiale.it',
    'def.giustiziatributaria.gov.it',
    'inps.it',
  ],
  SE: ['skatteverket.se', 'regeringen.se', 'riksdagen.se', 'svenskforfattningssamling.se'],
  PT: [
    'portaldasfinancas.gov.pt',
    'info.portaldasfinancas.gov.pt',
    'diariodarepublica.pt',
    'files.diariodarepublica.pt',
    'seg-social.pt',
  ],
};

const countrySchema = z.enum(Object.keys(officialHosts));
const dateSchema = z.iso.date();
const instantSchema = z.iso.datetime({ offset: true });
const sourceDateSchema = z.union([dateSchema, instantSchema]);
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const sourceSchema = z.strictObject({ url: z.string(), name: z.string() });

const writerDraftSchema = z.strictObject({
  decision: z.enum(['publish', 'skip', 'review']),
  reason: z.string(),
  article: z
    .strictObject({
      slug: z.string(),
      country: countrySchema,
      title: z.string(),
      description: z.string(),
      body: z.string(),
      sourcePublishedAt: z.string(),
      effectiveDate: z.string().nullable(),
      status: z.enum(['guidance', 'enacted', 'announcement']),
      sources: z.array(sourceSchema),
    })
    .nullable(),
  evidence: z.array(z.strictObject({ url: z.string(), quote: z.string() })),
});

export const draftSchema = z.toJSONSchema(writerDraftSchema, { target: 'draft-07' });

const briefSchema = z.strictObject({
  sourceId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,119}$/i),
  sourceName: z.string().trim().min(1).max(200),
  country: countrySchema,
  headline: z.string().trim().min(1).max(800),
  sourceUrl: z.string(),
  sourcePublishedAt: sourceDateSchema,
  sourceUpdatedAt: sourceDateSchema.optional(),
  summary: z.string().max(20_000).optional(),
  documents: z
    .array(sourceSchema.extend({ text: z.string().trim().min(1).max(300_000) }))
    .min(1)
    .max(20),
});

const invisibleControls =
  /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;
const ambiguousHeadline =
  /\b(?:draft|bill|proposal|proposed|consultation|pending|uncertain|conflicting guidance|court ruling|court judgment|gesetzentwurf|referentenentwurf|diskussionsentwurf|entwurf|anhorung|gerichtsurteil|urteil des bundesfinanzhofs|projet de loi|projet de decret|proposition de loi|consultation publique|proyecto de ley|anteproyecto|proposta de lei|progetto di legge|disegno di legge|projekt ustawy|lagforslag)\b/i;
const contingentAction =
  /\b(?:subject to (?:approval|passage|ratification)|plans? to propose|proposed (?:bill|legislation|regulation)|vorbehaltlich (?:der )?zustimmung|noch nicht verabschiedet|regierungsentwurf|laufenden gesetzgebungsverfahrens|sous reserve (?:de|d')approbation|pendiente de aprobacion)\b/;
const disputedAction =
  /\b(?:conflicting (?:guidance|instructions|notices)|it is unclear whether|uncertain whether|has yet to be verified|invalidated by|widerspruchliche vorgaben|es ist unklar,? ob)\b/;
const statusSignals = {
  guidance:
    /\b(?:guidance|instructions?|must|should|apply|use|anwenden|anzuwenden|angewendet|anwendung|hinweise?|sind|erfolgt|zu berechnen|ubergangsregelungen|orientacoes?|sao aplicaveis|instrucciones?|aplicara|norma establece|estaran exentos|se exigira|doit etre|est soumis|s'applique|applicazione|si applica|si precisa|chiarimenti|instrukcja|nalezy|stosuje sie|foreskrifter|ska betala)\b/i,
  announcement:
    /\b(?:announced|published|released|launch(?:es|ed)|opens?|starts?|bekanntgegeben|veroffentlicht|startet|bereitgestellt|publie|publica|pubblicato|ogloszono|publicerad)\b/i,
  enacted:
    /\b(?:enacted|signed into law|entered into force|comes? into force|published in the official (?:gazette|journal)|verkundet|tritt in kraft|in kraft getreten|promulgue|publication au journal officiel|entra en vigor|entrata in vigore|wejscie w zycie|trader i kraft|entra em vigor)\b/i,
};

const markdownNodes = new Set([
  'root',
  'paragraph',
  'text',
  'heading',
  'list',
  'listItem',
  'emphasis',
  'strong',
  'blockquote',
  'break',
  'thematicBreak',
  'link',
  'linkReference',
  'definition',
]);

const months = [
  'january januar jan janvier enero gennaio januari janeiro styczen stycznia',
  'february februar feb fevrier febrero febbraio februari fevereiro luty lutego',
  'march marz mar mars marzo marco marzec marca',
  'april apr avril abril aprile kwiecien kwietnia',
  'may mai mayo maggio maj maio maja',
  'june juni jun juin junio giugno junho czerwiec czerwca',
  'july juli jul juillet julio luglio julho lipiec lipca',
  'august aug aout agosto augusti sierpien sierpnia',
  'september sept sep septembre septiembre settembre setembro wrzesien wrzesnia',
  'october oktober oct octobre octubre ottobre outubro pazdziernik pazdziernika',
  'november nov novembre noviembre novembro listopad listopada',
  'december dezember dec decembre diciembre dicembre dezembro grudzien grudnia',
];
const monthNumbers = new Map(
  months.flatMap((names, index) =>
    names.split(' ').map((name) => [name, String(index + 1).padStart(2, '0')])
  )
);
const monthWords = [...monthNumbers.keys()].join('|');
const dayWithSuffix = '(\\d{1,2})(?:st|nd|rd|th|\\.)?';
const monthThenDay = new RegExp(`\\b(${monthWords})\\.?\\s+${dayWithSuffix},?\\s+(\\d{4})\\b`, 'g');
const dayThenMonth = new RegExp(
  `\\b${dayWithSuffix}\\s+(?:(?:de|of)\\s+)?(${monthWords})\\.?\\s+(?:de\\s+)?(\\d{4})\\b`,
  'g'
);
const monthAndYear = new RegExp(`\\b(${monthWords})\\.?\\s+(?:de\\s+)?(\\d{4})\\b`, 'g');
const numericDate = /\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/g;
const isoDate = /\b(\d{4})-(\d{2})(?:-(\d{2}))?\b/g;
const effectiveBefore =
  /\b(?:from|starting(?: on| in)?|effective(?: from| on| in)?|takes effect(?: on| in)?|comes? into (?:force|effect)(?: on| in)?|as of|ab(?: dem)?|mit wirkung (?:ab|vom)|a compter du|a partir (?:de|del|do)|con efectos desde|a decorrere dal|od dnia|fran och med)\s*$/;
const effectiveAfter = /^\s+(?:onward|onwards|takes effect|tritt in kraft)\b/;
const datedDocument = /\b(?:letter|notice|guidance|release|report|statement|article|memo) from\s*$/;

const currencyNames = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  usd: 'USD',
  eur: 'EUR',
  euro: 'EUR',
  euros: 'EUR',
  gbp: 'GBP',
  'pounds sterling': 'GBP',
  pln: 'PLN',
  sek: 'SEK',
  'svenska kronor': 'SEK',
  'swedish kronor': 'SEK',
  zl: 'PLN',
  zloty: 'PLN',
  zlote: 'PLN',
  zlotych: 'PLN',
};
const scales = {
  million: 'million',
  millionen: 'million',
  millions: 'million',
  millon: 'million',
  millones: 'million',
  milioni: 'million',
  milhao: 'million',
  milhoes: 'million',
  billion: 'billion',
  billionen: 'trillion',
  milliarden: 'billion',
  milliard: 'billion',
  milliards: 'billion',
  'mil millones': 'billion',
  thousand: 'thousand',
  tausend: 'thousand',
  mil: 'thousand',
};
const currencyWords = Object.keys(currencyNames)
  .filter((value) => /^[a-z]/.test(value))
  .join('|');
const scaleWords = Object.keys(scales).join('|');
const percentUnits = [
  '%',
  'percent',
  'per cent',
  'prozent',
  'por ciento',
  'pour cent',
  'per cento',
  'por cento',
  'procent',
];
const percentWords = ['percentage points?', 'prozentpunkte?', ...percentUnits].join('|');
const quantityPattern = new RegExp(
  `(?<![\\p{L}\\d])(?:([$€£]|(?:${currencyWords})\\b)\\s*)?([+-]?\\d+(?:[.,]\\d+| \\d{3}(?!\\d))*)(?:\\s*(${scaleWords})\\b)?(?:\\s*(${percentWords}|[$€£]|(?:${currencyWords})\\b))?`,
  'gu'
);

function foldText(value) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u202F]/g, ' ')
    .toLowerCase();
}

function quoteText(value) {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

function officialUrl(value, country) {
  if (!/^https:\/\/[a-z\d.-]+(?=\/|\?|#|$)/i.test(value) || /[\s\\]/u.test(value)) return null;
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;

  const host = url.hostname.replace(/^www\./, '');
  return officialHosts[country].includes(host) ? host : null;
}

function validPlainText(value, maxLength) {
  return (
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value &&
    !/[\r\n\t]/.test(value) &&
    !invisibleControls.test(value)
  );
}

export function readMarkdown(markdown) {
  const links = new Set();
  const citedLinks = new Set();
  const rejected = new Set();
  const text = [];

  function inspectMarkdown() {
    return (tree) => {
      const definitions = new Map();
      const references = new Set();

      function visit(node) {
        if (!markdownNodes.has(node.type)) rejected.add(node.type);
        if (node.type === 'heading' && ![2, 3].includes(node.depth)) rejected.add('heading level');
        if (node.type === 'list' && node.ordered && node.start !== 1) rejected.add('list start');
        if (node.type === 'link' || node.type === 'definition') {
          links.add(node.url);
          if (node.title) rejected.add('link title');
        }
        if (node.type === 'link') citedLinks.add(node.url);
        if (node.type === 'linkReference') references.add(node.identifier);
        if (node.type === 'definition' && !definitions.has(node.identifier)) {
          definitions.set(node.identifier, node.url);
        }
        if (node.type === 'text') text.push(node.value);
        for (const child of node.children ?? []) visit(child);
      }
      visit(tree);

      for (const reference of references) citedLinks.add(definitions.get(reference));
    };
  }

  renderToStaticMarkup(
    React.createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, inspectMarkdown] }, markdown)
  );

  return { links, citedLinks, rejected, text: text.join(' ') };
}

function canonicalQuantity(value, decimalSeparator) {
  const thousandsSeparator = decimalSeparator === '.' ? ',' : '.';
  const [whole, fraction = '', extra] = value.replace(/^[+-]/, '').split(decimalSeparator);
  const groups = whole.split(whole.includes(' ') ? ' ' : thousandsSeparator);
  if (
    extra !== undefined ||
    !/^\d*$/.test(fraction) ||
    !/^\d+$/.test(groups[0]) ||
    (groups.length > 1 &&
      (groups[0].length > 3 || groups.slice(1).some((group) => !/^\d{3}$/.test(group))))
  )
    return null;

  const digits = groups.join('').replace(/^0+(?=\d)/, '');
  const decimals = fraction.replace(/0+$/, '');
  return `${value.startsWith('-') ? '-' : ''}${digits}${decimals ? `.${decimals}` : ''}`;
}

function extractClaims(value, country, english) {
  const dates = new Map();
  const effectiveDates = new Set();
  const amounts = new Map();
  const englishNumbers = english || ['US', 'UK'].includes(country);

  function addDate(match, year, month, day, offset, source) {
    const date = `${year}-${month}${day ? `-${day.padStart(2, '0')}` : ''}`;
    const parsed = day ? dateSchema : monthSchema;
    if (!parsed.safeParse(date).success) return match;

    dates.set(date, match);
    const preceding = source.slice(Math.max(0, offset - 75), offset);
    if (
      effectiveAfter.test(source.slice(offset + match.length)) ||
      (effectiveBefore.test(preceding) && !datedDocument.test(preceding))
    ) {
      effectiveDates.add(date);
    }
    return ' ';
  }

  const text = foldText(value)
    .replace(isoDate, addDate)
    .replace(monthThenDay, (match, month, day, year, offset, source) =>
      addDate(match, year, monthNumbers.get(month), day, offset, source)
    )
    .replace(dayThenMonth, (match, day, month, year, offset, source) =>
      addDate(match, year, monthNumbers.get(month), day, offset, source)
    )
    .replace(monthAndYear, (match, month, year, offset, source) =>
      addDate(match, year, monthNumbers.get(month), undefined, offset, source)
    )
    .replace(numericDate, (match, first, second, year, offset, source) => {
      const monthFirst = country === 'US';
      return addDate(
        match,
        year,
        (monthFirst ? first : second).padStart(2, '0'),
        monthFirst ? second : first,
        offset,
        source
      );
    });

  for (const [match, prefix, number, scale, suffix] of text.matchAll(quantityPattern)) {
    const numeric = canonicalQuantity(number, englishNumbers ? '.' : ',');
    let unit = currencyNames[prefix] ?? currencyNames[suffix] ?? '';

    if (percentUnits.includes(suffix)) {
      unit = 'percent';
    } else if (suffix?.startsWith('percentage point') || suffix?.startsWith('prozentpunkt')) {
      unit = 'percentage points';
    }

    const key =
      numeric === null ? `invalid:${number}` : [numeric, scales[scale] ?? '', unit].join('|');
    amounts.set(key, match.trim());
  }

  return { dates, effectiveDates, amounts };
}

function addSupportedClaims(supported, claims) {
  for (const date of claims.dates.keys()) {
    supported.dates.add(date);
    supported.dates.add(date.slice(0, 7));
    supported.amounts.add(`${date.slice(0, 4)}||`);
  }
  for (const amount of claims.amounts.keys()) {
    if (!amount.startsWith('invalid:')) supported.amounts.add(amount);
  }
  for (const date of claims.effectiveDates) {
    supported.effectiveDates.add(date);
    supported.effectiveDates.add(date.slice(0, 7));
  }
}

function schemaReasons(label, parsed) {
  return parsed.error.issues.map((issue) => {
    const field = issue.path.length ? `.${issue.path.join('.')}` : '';
    return `${label}${field} ${issue.message}`;
  });
}

export function validateDraft(inputBrief, inputDraft, now = new Date()) {
  const briefResult = briefSchema.safeParse(inputBrief);
  const draftResult = writerDraftSchema.safeParse(inputDraft);
  const reasons = [];
  const hold = () => ({ outcome: 'review', reasons: [...new Set(reasons)] });

  if (!briefResult.success) reasons.push(...schemaReasons('Brief', briefResult));
  if (!draftResult.success) reasons.push(...schemaReasons('Draft', draftResult));
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
    reasons.push('Publish time is invalid.');
  if (reasons.length) return hold();

  const brief = briefResult.data;
  const draft = draftResult.data;
  if (!validPlainText(draft.reason, 600)) reasons.push('Draft reason must be brief, plain text.');
  if (draft.decision !== 'publish' && draft.article !== null) {
    reasons.push('A skip or review decision must not contain a publishable article.');
  }
  if (reasons.length) return hold();
  if (draft.decision !== 'publish') return { outcome: draft.decision, reasons: [draft.reason] };

  const article = draft.article;
  if (!article) {
    reasons.push('The publish decision requires an article.');
    return hold();
  }

  const sourceHost = officialUrl(brief.sourceUrl, brief.country);
  if (!sourceHost)
    reasons.push('The brief source URL is outside the country’s approved authorities.');
  if (!brief.sourceId.toLowerCase().startsWith(`${brief.country.toLowerCase()}-`)) {
    reasons.push('The brief source ID does not match the official notice country.');
  }
  const documents = new Map();
  for (const document of brief.documents) {
    if (!officialUrl(document.url, brief.country)) {
      reasons.push(`The brief contains an unauthorized document URL ${document.url}.`);
    } else if (documents.has(document.url)) {
      reasons.push(`The brief repeats document URL ${document.url}.`);
    } else {
      documents.set(document.url, quoteText(document.text));
    }
  }
  if (!documents.has(brief.sourceUrl)) reasons.push('The brief omits the primary source document.');

  const sourceDate = brief.sourcePublishedAt.slice(0, 10);
  const sourcePublishedTime = Date.parse(brief.sourcePublishedAt);
  const sourceUpdatedTime = brief.sourceUpdatedAt
    ? Date.parse(brief.sourceUpdatedAt)
    : sourcePublishedTime;
  if (sourcePublishedTime > now.getTime() || sourceUpdatedTime > now.getTime()) {
    reasons.push('The official notice is dated in the future.');
  }
  if (sourceUpdatedTime < sourcePublishedTime)
    reasons.push('The official update predates publication.');
  if (article.country !== brief.country)
    reasons.push('Article country differs from the official brief.');
  if (article.sourcePublishedAt !== sourceDate)
    reasons.push('Article publication date differs from the official notice.');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug) || article.slug.length > 100) {
    reasons.push('Article slug must contain lowercase letters, digits and hyphens.');
  }
  if (!validPlainText(article.title, 110))
    reasons.push('Article title must be plain text up to 110 characters.');
  if (!validPlainText(article.description, 320))
    reasons.push('Article description must be plain text up to 320 characters.');
  if (
    !article.body.trim() ||
    article.body.length > 16_000 ||
    invisibleControls.test(article.body)
  ) {
    reasons.push('Article body is empty, oversized, or contains invisible control characters.');
  }
  if (
    article.effectiveDate !== null &&
    !dateSchema.safeParse(article.effectiveDate).success &&
    !monthSchema.safeParse(article.effectiveDate).success
  ) {
    reasons.push('Article effective date must be a calendar date, a calendar month, or null.');
  }
  if ([brief.headline, article.title].some((title) => ambiguousHeadline.test(foldText(title)))) {
    reasons.push(
      'The headline concerns a proposal, pending action, consultation, or court outcome.'
    );
  }

  const articleSources = new Set();
  for (const source of article.sources) {
    if (!validPlainText(source.name, 250)) reasons.push('A displayed source name is invalid.');
    if (!documents.has(source.url))
      reasons.push(`A displayed source was not supplied in the official brief ${source.url}.`);
    if (articleSources.has(source.url))
      reasons.push(`The article repeats source URL ${source.url}.`);
    articleSources.add(source.url);
  }
  if (!articleSources.has(brief.sourceUrl))
    reasons.push('The article source list omits the primary official notice.');
  if (article.sources.length > 20)
    reasons.push('The article source list is larger than the source brief.');

  const supported = { dates: new Set(), effectiveDates: new Set(), amounts: new Set() };
  const evidenceUrls = new Set();
  let provedStatus = false;
  if (draft.evidence.length > 24) reasons.push('The draft supplies too many evidence quotations.');
  for (const [index, evidence] of draft.evidence.slice(0, 24).entries()) {
    const quote = quoteText(evidence.quote);
    const source = documents.get(evidence.url);
    if (!source || !articleSources.has(evidence.url)) {
      reasons.push(`Evidence quote ${index + 1} has no listed official source document.`);
      continue;
    }
    if (quote.length < 12 || quote.length > 1600 || !source.includes(quote)) {
      reasons.push(`Evidence quote ${index + 1} does not match the cited official document.`);
      continue;
    }

    const folded = foldText(quote);
    if (disputedAction.test(folded)) {
      reasons.push(`Evidence quote ${index + 1} describes an unresolved conflict or uncertainty.`);
    }
    if (contingentAction.test(folded)) {
      if (article.status !== 'guidance') {
        reasons.push(
          `Evidence quote ${index + 1} makes the action contingent on a later decision.`
        );
      }
      continue;
    }
    evidenceUrls.add(evidence.url);
    addSupportedClaims(supported, extractClaims(quote, brief.country, false));
    if (
      officialUrl(evidence.url, brief.country) === sourceHost &&
      statusSignals[article.status].test(folded)
    ) {
      provedStatus = true;
    }
  }
  if (!evidenceUrls.size) reasons.push('The draft has no verified official evidence quotations.');
  if (!provedStatus)
    reasons.push(
      `The announcing authority’s evidence does not establish ${article.status} status.`
    );
  if (article.effectiveDate && !supported.effectiveDates.has(article.effectiveDate)) {
    reasons.push(
      `The evidence does not substantiate the effective date ${article.effectiveDate} at that precision.`
    );
  }
  addSupportedClaims(supported, extractClaims(sourceDate, brief.country, true));
  if (brief.sourceUpdatedAt) {
    addSupportedClaims(
      supported,
      extractClaims(brief.sourceUpdatedAt.slice(0, 10), brief.country, true)
    );
  }

  if (article.body.length <= 16_000) {
    let markdown;
    try {
      markdown = readMarkdown(article.body);
    } catch {
      reasons.push('The Markdown parser could not safely read the article body.');
      return hold();
    }
    if (markdown.rejected.size) {
      reasons.push(
        `Article uses unsupported Markdown elements ${[...markdown.rejected].join(', ')}.`
      );
    }
    for (const link of markdown.links) {
      if (!articleSources.has(link) || !documents.has(link)) {
        reasons.push(`Article Markdown links to an unauthorized URL ${link}.`);
      }
    }
    if (![...markdown.citedLinks].some((link) => evidenceUrls.has(link))) {
      reasons.push('Article body must cite at least one verified evidence source.');
    }

    const claims = extractClaims(
      [article.title, article.description, markdown.text].join('\n'),
      brief.country,
      true
    );
    for (const [date, text] of claims.dates) {
      if (!supported.dates.has(date))
        reasons.push(`The evidence does not substantiate article date ${text}.`);
    }
    for (const date of claims.effectiveDates) {
      if (!supported.effectiveDates.has(date)) {
        reasons.push(
          `The evidence does not substantiate the article’s claimed start date ${date}.`
        );
      }
    }
    for (const [amount, text] of claims.amounts) {
      if (!supported.amounts.has(amount))
        reasons.push(`The evidence does not substantiate article figure ${text}.`);
    }
  }

  if (reasons.length) return hold();
  return {
    outcome: 'publish',
    reasons: [],
    article: { ...article, publishedAt: now.toISOString() },
  };
}
