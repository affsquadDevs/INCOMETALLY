import { describe, expect, test } from 'vitest';
import { draftSchema, validateDraft } from './news-policy.mjs';

const sourceUrl = 'https://www.bundesfinanzministerium.de/Content/DE/payroll-notice.html';
const officialQuote = 'Arbeitgeber müssen ab Januar 2027 die Berechnungspläne 2026 anwenden.';
const now = new Date('2026-12-11T08:30:00Z');

function fixture() {
  const brief = {
    sourceId: 'de-bmf-tax',
    sourceName: 'Federal Ministry of Finance',
    country: 'DE',
    headline: 'Berechnung der Lohnsteuer ab Januar 2027',
    sourceUrl,
    sourcePublishedAt: '2026-12-04T08:59:08+01:00',
    documents: [{ url: sourceUrl, name: 'Official notice', text: officialQuote }],
  };
  const draft = {
    decision: 'publish',
    reason: 'Official interim payroll instructions.',
    article: {
      slug: 'germany-wage-tax-withholding-january-2027',
      country: 'DE',
      title: 'Germany continues using 2026 wage tax calculations for January 2027 payroll',
      description: 'Germany’s finance ministry has issued temporary payroll instructions.',
      body: `## What changed\n\nEmployers will initially use the 2026 plans from January 2027. See the [official notice](${sourceUrl}).`,
      sourcePublishedAt: '2026-12-04',
      effectiveDate: '2027-01',
      status: 'guidance',
      sources: [{ url: sourceUrl, name: 'Federal Ministry of Finance notice' }],
    },
    evidence: [{ url: sourceUrl, quote: officialQuote }],
  };

  return { brief, draft };
}

describe('IncomeTally news editorial policy', () => {
  test('exposes strict writer schema and assigns the publication timestamp itself', () => {
    const { brief, draft } = fixture();
    expect(draftSchema.required).toEqual(['decision', 'reason', 'article', 'evidence']);
    expect(draftSchema.additionalProperties).toBe(false);
    expect(validateDraft(brief, draft, now)).toEqual({
      outcome: 'publish',
      reasons: [],
      article: { ...draft.article, publishedAt: now.toISOString() },
    });

    draft.article.publishedAt = now.toISOString();
    expect(validateDraft(brief, draft, now)).toMatchObject({ outcome: 'review' });
  });

  test('preserves a skip decision without constructing a public article', () => {
    const { brief } = fixture();
    const draft = {
      decision: 'skip',
      reason: 'The notice only concerns corporate administration.',
      article: null,
      evidence: [],
    };
    expect(validateDraft(brief, draft, now)).toEqual({
      outcome: 'skip',
      reasons: [draft.reason],
    });
  });

  test('accepts a tax reminder with binding-rule guidance and locally formatted amounts', () => {
    const url = 'https://sede.agenciatributaria.gob.es/Sede/todas-noticias/lottery.html';
    const quote =
      'Estarán exentos los premios cuyo importe íntegro sea igual o inferior a 40.000 euros.';
    const brief = {
      sourceId: 'es-aeat-news',
      sourceName: 'Agencia Tributaria',
      country: 'ES',
      headline: 'Premios del sorteo de la lotería de Navidad',
      sourceUrl: url,
      sourcePublishedAt: '2026-12-11T00:00:00+01:00',
      documents: [{ url, name: 'Official notice', text: quote }],
    };
    const draft = {
      decision: 'publish',
      reason: 'Official reminder of the existing exemption.',
      article: {
        slug: 'spain-christmas-lottery-tax-reminder',
        country: 'ES',
        title: 'Spain’s Christmas lottery tax reminder',
        description: 'The tax agency explains the existing prize exemption.',
        body: `Prizes up to €40,000 are exempt. [Read the official guidance](${url}).`,
        sourcePublishedAt: '2026-12-11',
        effectiveDate: null,
        status: 'guidance',
        sources: [{ url, name: 'Agencia Tributaria notice' }],
      },
      evidence: [{ url, quote }],
    };

    expect(validateDraft(brief, draft, now)).toMatchObject({ outcome: 'publish' });
  });

  test('holds invalid keys, country changes, future source times and date mismatches', () => {
    const { brief, draft } = fixture();
    brief.sourcePublishedAt = '2026-12-12T00:01:00+01:00';
    draft.article.slug = '../unsafe';
    draft.article.country = 'FR';
    expect(validateDraft(brief, draft, now)).toMatchObject({
      outcome: 'review',
      reasons: expect.arrayContaining([
        'The official notice is dated in the future.',
        'Article country differs from the official brief.',
        'Article publication date differs from the official notice.',
        'Article slug must contain lowercase letters, digits and hyphens.',
      ]),
    });
  });

  test('uses the original notice date when a source has since been updated', () => {
    const { brief, draft } = fixture();
    brief.sourceUpdatedAt = '2026-12-09T14:00:00+01:00';
    expect(validateDraft(brief, draft, now).article.sourcePublishedAt).toBe('2026-12-04');

    brief.sourceUpdatedAt = '2026-12-03';
    expect(validateDraft(brief, draft, now).reasons).toContain(
      'The official update predates publication.'
    );
  });

  test.each([
    'https://www.bundesfinanzministerium.de.example.com/payroll',
    'https://user@www.bundesfinanzministerium.de/payroll',
    'http://www.bundesfinanzministerium.de/payroll',
    'https://www.irs.gov/newsroom/payroll',
  ])('rejects unauthorized primary sources and lookalike domains: %s', (url) => {
    const { brief, draft } = fixture();
    brief.sourceUrl = url;
    brief.documents[0].url = url;
    draft.article.sources[0].url = url;
    draft.article.body = draft.article.body.replace(sourceUrl, url);
    draft.evidence[0].url = url;

    const result = validateDraft(brief, draft, now);
    expect(result.outcome).toBe('review');
    expect(result.reasons).toContain(
      'The brief source URL is outside the country’s approved authorities.'
    );
    expect(result).not.toHaveProperty('article');
  });

  test('holds claims and links from URLs absent from the trusted brief', () => {
    const { brief, draft } = fixture();
    const unlisted = 'https://www.bundesfinanzministerium.de/unlisted.html';
    draft.article.sources.push({ name: 'Unlisted notice', url: unlisted });
    draft.article.body += `\n\n[Additional notice](${unlisted})`;
    draft.evidence.push({ url: unlisted, quote: 'This source does not appear in the brief.' });

    expect(validateDraft(brief, draft, now)).toMatchObject({
      outcome: 'review',
      reasons: expect.arrayContaining([
        `A displayed source was not supplied in the official brief ${unlisted}.`,
        `Article Markdown links to an unauthorized URL ${unlisted}.`,
        'Evidence quote 2 has no listed official source document.',
      ]),
    });
  });

  test('requires a quote extracted from the specific official document', () => {
    const { brief, draft } = fixture();
    draft.evidence[0].quote = 'The official source supposedly sets a threshold of €123.';
    expect(validateDraft(brief, draft, now)).toMatchObject({
      outcome: 'review',
      reasons: expect.arrayContaining([
        'Evidence quote 1 does not match the cited official document.',
        'The draft has no verified official evidence quotations.',
      ]),
    });
  });

  test('holds proposals and enactment promotions', () => {
    const { brief, draft } = fixture();
    brief.headline = 'Referentenentwurf zur Änderung des Einkommensteuergesetzes';
    draft.article.status = 'enacted';
    expect(validateDraft(brief, draft, now)).toMatchObject({
      outcome: 'review',
      reasons: expect.arrayContaining([
        'The headline concerns a proposal, pending action, consultation, or court outcome.',
        'The announcing authority’s evidence does not establish enacted status.',
      ]),
    });
  });

  test('holds announcement language when supporting action is contingent', () => {
    const { brief, draft } = fixture();
    const quote = 'The agency announced plans to propose new administrative measures.';
    brief.documents[0].text += `\n${quote}`;
    draft.evidence.push({ url: sourceUrl, quote });
    draft.article.status = 'announcement';

    expect(validateDraft(brief, draft, now)).toMatchObject({
      outcome: 'review',
      reasons: expect.arrayContaining([
        'Evidence quote 2 makes the action contingent on a later decision.',
      ]),
    });
  });

  test('holds conflicting instructions even when quoted from an official authority', () => {
    const { brief, draft } = fixture();
    const quote = 'The two authorities have issued conflicting guidance on withholding.';
    brief.documents[0].text += `\n${quote}`;
    draft.evidence.push({ url: sourceUrl, quote });

    expect(validateDraft(brief, draft, now).reasons).toContain(
      'Evidence quote 2 describes an unresolved conflict or uncertainty.'
    );
  });

  test('allows categorical reporting with no effective date', () => {
    const { brief, draft } = fixture();
    const quote = 'The agency published updated filing instructions and a revised form.';
    brief.documents[0].text = quote;
    draft.evidence[0].quote = quote;
    draft.article.title = 'Germany publishes updated filing instructions';
    draft.article.description = 'The agency has revised the official instructions and form.';
    draft.article.body = `See the [official notice](${sourceUrl}) for the revised instructions.`;
    draft.article.effectiveDate = null;
    draft.article.status = 'announcement';

    expect(validateDraft(brief, draft, now).outcome).toBe('publish');
  });

  test('does not convert a month into a day or a publication date into an effective date', () => {
    const { brief, draft } = fixture();
    draft.article.effectiveDate = '2027-01-01';
    expect(validateDraft(brief, draft, now).reasons).toContain(
      'The evidence does not substantiate the effective date 2027-01-01 at that precision.'
    );

    const quote = 'Die Hinweise wurden am 1. Januar 2027 veröffentlicht.';
    brief.documents[0].text += `\n${quote}`;
    draft.evidence.push({ url: sourceUrl, quote });
    expect(validateDraft(brief, draft, now).outcome).toBe('review');

    draft.article.effectiveDate = '2027-01';
    draft.article.body += '\n\nThe advance instructions apply from January 1, 2027.';
    expect(validateDraft(brief, draft, now).reasons).toContain(
      'The evidence does not substantiate the article’s claimed start date 2027-01-01.'
    );
  });

  test('supports decimal translation but rejects an unsupported amount or changed unit', () => {
    const { brief, draft } = fixture();
    const quote = 'Für die Berechnung ist ein Satz von 12,5 Prozent anzuwenden.';
    brief.documents[0].text += `\n${quote}`;
    draft.evidence.push({ url: sourceUrl, quote });
    draft.article.body += '\n\nThe rate is 12.5%.';
    expect(validateDraft(brief, draft, now).outcome).toBe('publish');

    draft.article.body += '\n\nThe threshold is €12.50.';
    expect(validateDraft(brief, draft, now).reasons).toContain(
      'The evidence does not substantiate article figure €12.50.'
    );

    draft.article.body += '\n\nThe alternative rate is 1,25%.';
    expect(validateDraft(brief, draft, now).reasons).toContain(
      'The evidence does not substantiate article figure 1,25%.'
    );
  });

  test('checks the Markdown syntax actually used to render the site', () => {
    const { brief, draft } = fixture();
    draft.article.body = `Employers will use the calculation plans. [Official notice][source]\n\n[source]: ${sourceUrl}`;
    expect(validateDraft(brief, draft, now).outcome).toBe('publish');

    draft.article.body = `Employers will use the calculation plans.\n\n[source]: ${sourceUrl}\n\n<img src="x" onerror="alert(1)">\n\n[Unsafe][evil]\n\n[evil]: //example.com/\n\nhttps://example.com/`;
    expect(validateDraft(brief, draft, now)).toMatchObject({
      outcome: 'review',
      reasons: expect.arrayContaining([
        'Article uses unsupported Markdown elements html.',
        'Article Markdown links to an unauthorized URL //example.com/.',
        'Article Markdown links to an unauthorized URL https://example.com/.',
        'Article body must cite at least one verified evidence source.',
      ]),
    });
  });
});
