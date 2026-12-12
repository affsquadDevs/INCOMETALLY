import { describe, expect, test } from 'vitest';
import localeCatalog from '../src/content/news-translation-locales.json';
import { defaultLocale, locales } from '../src/i18n/routing.ts';
import { validateTranslationReview, validateTranslations } from './news-translation.mjs';

const sourceUrl = 'https://www.irs.gov/newsroom/official-notice';
const article = {
  title: 'Tax thresholds for January 2027',
  description: 'The €40,000.50 threshold and the 20% rate stay in place.',
  body: `On December 11, 2026, the authority confirmed the €40,000.50 threshold and a 20% rate. Form 1040-X remains available. [Official notice](${sourceUrl})`,
  sources: [{ url: sourceUrl, name: 'Official notice' }],
};
const french = {
  title: 'Seuils fiscaux de janvier 2027',
  description: 'Le seuil de 40 000,50 € et le taux de 20 % restent en vigueur.',
  body: `Le 11 décembre 2026, l’autorité a confirmé le seuil de 40 000,50 € et le taux de 20 %. Le formulaire 1040-X reste disponible. [Avis officiel](${sourceUrl})`,
};

function approval() {
  return {
    decision: 'approve',
    reason: 'Official facts, status, citations and language are accurate.',
    claimsVerified: true,
    legalStatusVerified: true,
    officialCitationsVerified: true,
    targetLanguageVerified: true,
  };
}

describe('news translation editorial gate', () => {
  test('uses the same languages as the site routing', () => {
    expect(Object.keys(localeCatalog).sort()).toEqual(
      locales.filter((locale) => locale !== defaultLocale).sort()
    );
  });

  test('preserves facts while accepting localized numbers, currency placement and calendar dates', () => {
    expect(validateTranslations(article, ['fr'], { fr: french })).toEqual({
      success: true,
      translations: { fr: french },
    });
    const frenchWithOriginalNumbers = Object.fromEntries(
      Object.entries(french).map(([field, value]) => [
        field,
        value.replaceAll('40 000,50 €', '€40,000.50'),
      ])
    );
    expect(validateTranslations(article, ['fr'], { fr: frenchWithOriginalNumbers }).success).toBe(
      true
    );
  });

  test('holds copied English thousands punctuation that changes the value in Spanish', () => {
    const source = {
      ...article,
      description: 'The 40,000 EUR threshold remains in place.',
    };
    const spanish = {
      title: 'Umbrales fiscales para enero de 2027',
      description: 'El umbral de 40.000 EUR sigue vigente.',
      body: `El 11 de diciembre de 2026, la autoridad confirmó el umbral de 40.000,50 € y el tipo del 20 %. Sigue disponible el formulario 1040-X. [Aviso oficial](${sourceUrl})`,
    };
    expect(validateTranslations(source, ['es'], { es: spanish }).success).toBe(true);
    expect(
      validateTranslations(source, ['es'], {
        es: { ...spanish, description: spanish.description.replace('40.000 EUR', '40,000 EUR') },
      })
    ).toEqual({
      success: false,
      reason: 'es description changes a number, date, unit, or official identifier.',
    });
  });

  test('accepts Greek euro names, ordinal days, and the month–year connective', () => {
    const greek = {
      title: 'Φορολογικά όρια για τον Ιανουάριο του 2027',
      description: 'Παραμένουν σε ισχύ το όριο των 40.000,50 ευρώ και ο συντελεστής 20 %.',
      body: `Στην ανακοίνωση της 11ης Δεκεμβρίου του 2026, η αρχή επιβεβαίωσε το όριο των 40.000,50 ευρώ και τον συντελεστή 20 %. Το έντυπο 1040-X παραμένει διαθέσιμο. [Επίσημη ανακοίνωση](${sourceUrl})`,
    };
    expect(validateTranslations(article, ['el'], { el: greek }).success).toBe(true);

    const wrongDay = { ...greek, body: greek.body.replace('11ης', '12ης') };
    expect(validateTranslations(article, ['el'], { el: wrongDay }).success).toBe(false);
  });

  test('accepts Ukrainian euro names while preserving the amount and currency', () => {
    const ukrainian = {
      title: 'Податкові пороги на січень 2027 року',
      description: 'Поріг у 40 000,50 євро та ставка 20 % залишаються чинними.',
      body: `11 грудня 2026 року орган підтвердив поріг у 40 000,50 євро та ставку 20 %. Форма 1040-X залишається доступною. [Офіційне повідомлення](${sourceUrl})`,
    };
    expect(validateTranslations(article, ['uk'], { uk: ukrainian }).success).toBe(true);

    const wrongCurrency = {
      ...ukrainian,
      description: ukrainian.description.replace('євро', 'USD'),
    };
    expect(validateTranslations(article, ['uk'], { uk: wrongCurrency }).success).toBe(false);
  });

  test('accepts spaces around the separators in Czech day-month-year dates', () => {
    const czech = {
      title: 'Daňové limity pro leden 2027',
      description: 'Limit 40 000,50 eur a sazba 20 % zůstávají v platnosti.',
      body: `Dne 11. 12. 2026 úřad potvrdil limit 40 000,50 eur a sazbu 20 %. Formulář 1040-X zůstává k dispozici. [Oficiální oznámení](${sourceUrl})`,
    };
    expect(validateTranslations(article, ['cs'], { cs: czech }).success).toBe(true);

    const wrongDate = { ...czech, body: czech.body.replace('11. 12. 2026', '12. 11. 2026') };
    expect(validateTranslations(article, ['cs'], { cs: wrongDate }).success).toBe(false);
  });

  test.each(['‐', '‑'])(
    'normalizes the typographic hyphen %s in an otherwise exact form code',
    (hyphen) => {
      const sameCode = { ...french, body: french.body.replace('1040-X', `1040${hyphen}X`) };
      expect(validateTranslations(article, ['fr'], { fr: sameCode }).success).toBe(true);

      const wrongCode = { ...french, body: french.body.replace('1040-X', `1040${hyphen}NR`) };
      expect(validateTranslations(article, ['fr'], { fr: wrongCode }).success).toBe(false);
    }
  );

  test.each([
    [
      'pl',
      'Zasady obowiązują w styczniu 2027 roku.',
      'Wydano oficjalne wytyczne.',
      'Oficjalny komunikat',
    ],
    ['cs', 'Pravidla platí v lednu 2027.', 'Byly vydány oficiální pokyny.', 'Oficiální oznámení'],
    [
      'uk',
      'Правила діють у січні 2027 року.',
      'Опубліковано офіційні роз’яснення.',
      'Офіційне повідомлення',
    ],
    [
      'el',
      'Οι κανόνες ισχύουν τον Ιανουάριο του 2027.',
      'Δημοσιεύτηκαν επίσημες οδηγίες.',
      'Επίσημη ανακοίνωση',
    ],
  ])(
    'recognizes natural inflections of month-only dates in %s',
    (locale, title, description, label) => {
      const source = {
        ...article,
        title: 'Rules apply in January 2027.',
        description: 'Official guidance applies.',
        body: `Rules apply in January 2027. [Official notice](${sourceUrl})`,
      };
      const translated = {
        title,
        description,
        body: `${title} [${label}](${sourceUrl})`,
      };
      expect(validateTranslations(source, [locale], { [locale]: translated }).success).toBe(true);
    }
  );

  test.each([
    ['title', 'janvier 2027', 'février 2027'],
    ['title', 'janvier 2027', '1er janvier 2027'],
    ['body', '11 décembre 2026', '12 décembre 2026'],
    ['body', '1040-X', '1040-SR'],
    ['description', '40 000,50 €', '40 000,05 €'],
    ['description', '40 000,50 €', '4 000,050 €'],
    ['description', '40 000,50 €', '40 000,50 $'],
    ['description', '20 %', '20'],
    ['description', '20 %', '20 points de pourcentage'],
  ])('holds when %s changes %s to %s', (field, oldValue, newValue) => {
    const draft = { ...french, [field]: french[field].replace(oldValue, newValue) };
    expect(validateTranslations(article, ['fr'], { fr: draft })).toEqual({
      success: false,
      reason: `fr ${field} changes a number, date, unit, or official identifier.`,
    });
  });

  test('requires every repeated numeric fact in its original field', () => {
    const source = {
      ...article,
      description: 'The €40,000.50 threshold remains €40,000.50 at the 20% rate.',
    };
    expect(validateTranslations(source, ['fr'], { fr: french }).success).toBe(false);
  });

  test('holds foreign numerals and superscript numeric references that are new to the copy', () => {
    for (const addedNumber of ['٤٠', '¹']) {
      expect(
        validateTranslations(article, ['fr'], {
          fr: { ...french, description: `${french.description} ${addedNumber}` },
        }).success
      ).toBe(false);
    }
  });

  test('requires precisely the original visible citations and rejects unauthorized hidden definitions', () => {
    const reference = {
      ...french,
      body: french.body.replace(
        `[Avis officiel](${sourceUrl})`,
        `[Avis officiel][notice]\n\n[notice]: ${sourceUrl}`
      ),
    };
    expect(validateTranslations(article, ['fr'], { fr: reference }).success).toBe(true);

    for (const body of [
      french.body.replace(sourceUrl, 'https://example.com/'),
      french.body.replace(`[Avis officiel](${sourceUrl})`, `\n\n[unused]: ${sourceUrl}`),
      `${french.body}\n\n[hidden]: https://example.com/`,
    ]) {
      expect(validateTranslations(article, ['fr'], { fr: { ...french, body } }).reason).toBe(
        'fr body changes the official citation URLs.'
      );
    }
  });

  test.each([
    '<img src="x" onerror="alert(1)">',
    '![external image](https://example.com/image.jpg)',
    'A provision.[^1]\n\n[^1]: An added footnote.',
    '| Taux | Valeur |\n| --- | --- |\n| Seuil | 40,000 |',
  ])('rejects unsupported Markdown: %s', (addition) => {
    const result = validateTranslations(article, ['fr'], {
      fr: { ...french, body: `${french.body}\n\n${addition}` },
    });
    expect(result.reason).toMatch(/unsupported Markdown/);
  });

  test('rejects duplicate, unknown and unexpected locales and additional article fields', () => {
    expect(validateTranslations(article, ['fr', 'fr'], { fr: french }).success).toBe(false);
    expect(validateTranslations(article, ['en'], { en: french }).success).toBe(false);
    expect(validateTranslations(article, ['fr'], { fr: french, de: french }).success).toBe(false);
    expect(
      validateTranslations(article, ['fr'], { fr: { ...french, effectiveDate: '2027-01' } }).success
    ).toBe(false);
    expect(
      validateTranslations(article, ['fr'], { fr: { ...french, title: `\u202A${french.title}` } })
        .success
    ).toBe(false);
  });

  test('requires an independent approving review with literal true flags for each locale', () => {
    const reviews = { fr: approval(), de: approval() };
    expect(validateTranslationReview(['fr', 'de'], reviews)).toEqual({ success: true, reviews });
    for (const flag of [
      'claimsVerified',
      'legalStatusVerified',
      'officialCitationsVerified',
      'targetLanguageVerified',
    ]) {
      expect(
        validateTranslationReview(['fr', 'de'], {
          ...reviews,
          de: { ...approval(), [flag]: 'true' },
        }).success
      ).toBe(false);
    }
    expect(validateTranslationReview(['fr', 'de'], { fr: approval() }).success).toBe(false);
    expect(
      validateTranslationReview(['fr'], { fr: { ...approval(), decision: 'review' } }).success
    ).toBe(false);
  });
});
