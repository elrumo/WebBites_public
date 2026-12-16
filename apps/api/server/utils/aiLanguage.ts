import Parse from 'parse/node.js';

/**
 * The language AI output (summaries, tags) must come back in.
 *
 * Stored per user as `userOptions.options.aiLanguage`, reusing the locale codes
 * the clients already use for their UI language, plus `'same'` meaning
 * "whatever the content is written in". Anything unknown or missing reads as
 * English, which is what a user who never opened settings gets.
 */
const AI_LANGUAGE_NAMES: Record<string, string> = {
    'en-GB': 'English',
    'en': 'English',
    'es-ES': 'Spanish',
    'es': 'Spanish',
    'es-419': 'Latin American Spanish',
    'fr': 'French',
    'de': 'German',
    'ca': 'Catalan',
    'zh': 'Chinese',
    'ja': 'Japanese',
    'ko': 'Korean',
    'same': 'the same language as the content',
};

export const DEFAULT_AI_LANGUAGE = AI_LANGUAGE_NAMES['en-GB'];

/**
 * The languages a page is told apart in: Jev picks one for `page.text` and the
 * code lands in `websites.language`. Pages in anything else stay unset.
 */
export const CONTENT_LANGUAGES: Record<string, string> = {
    en: 'English', es: 'Spanish', ca: 'Catalan', fr: 'French', de: 'German', it: 'Italian',
    pt: 'Portuguese', nl: 'Dutch', sv: 'Swedish', da: 'Danish', no: 'Norwegian', fi: 'Finnish',
    pl: 'Polish', cs: 'Czech', ro: 'Romanian', hu: 'Hungarian', el: 'Greek', tr: 'Turkish',
    ru: 'Russian', uk: 'Ukrainian', ar: 'Arabic', he: 'Hebrew', fa: 'Persian', hi: 'Hindi',
    th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', zh: 'Chinese', ja: 'Japanese', ko: 'Korean',
};

/** The name for a stored `websites.language` code, or undefined when unset or unknown. */
export function contentLanguageName(code: unknown): string | undefined {
    return typeof code === 'string' && Object.hasOwn(CONTENT_LANGUAGES, code) ? CONTENT_LANGUAGES[code] : undefined;
}

/**
 * Maps a stored code to the phrase a prompt can use. With 'same' and a known
 * page language the phrase is that language's name. Pure — see the test.
 */
export function aiLanguageName(code: unknown, contentLanguage?: unknown): string {
    if (code === 'same') {
        const name = contentLanguageName(contentLanguage);
        if (name) return name;
    }
    return (typeof code === 'string' && AI_LANGUAGE_NAMES[code]) || DEFAULT_AI_LANGUAGE;
}

/**
 * The language a summary is written in: the article's own, never the reader's
 * AI-language setting (that one still decides tags). A known language
 * (`websites.language`, or `detectLanguage` on the text) is named outright;
 * anything else is left to the model to read off the text. The fallback names
 * no language at all: "never answer in English unless…" read to a small model
 * as "avoid English", and English feed articles came back in French.
 * Pure — see the test.
 */
export function summaryLanguageInstruction(contentLanguage?: unknown): string {
    const name = contentLanguageName(contentLanguage);
    if (name) {
        return `Write every field of the summary in ${name}, the language of the text. Do not translate it into any other language.`;
    }
    return 'Write every field of the summary in the same language as the text itself: first identify the language the text is written in, then answer in that language. Do not translate it.';
}

// ─── Telling a text's language ───────────────────────────────────────────────
//
// ponytail: script ranges plus common-word counts for eight Latin-script
// languages. Anything else stays undefined, which only means "not checked";
// swap in a real detector (eld, tinyld) if more languages need naming.

/** Frequent words per language. Shared ones count for each language listing them. */
const LATIN_WORDS: Array<[string, Set<string>]> = Object.entries({
    en: 'the and of to is that it for with on are was this as be by from have has its or at which will their they you can not but',
    es: 'el los las del que y en un una es por con para se como más pero su sus al lo está este esta son también fue muy hay',
    ca: 'el els les del dels que i en un una és per amb al als com més però també aquest aquesta seu seva són han',
    fr: 'le les des et est une du qui pour dans pas sur au aux avec ce il sont ne plus nous vous mais cette leur été',
    it: 'il di che è della delle del per non sono con gli nel nella anche alla si ma come più questo questa una un',
    pt: 'o os do da dos das não em um uma para com que é mais se por no na ao aos mas como também seu sua pelo pela são foi',
    de: 'der die das und ist nicht ein eine zu den mit von auf für sich des dem im auch es sie wird werden bei nach wie oder',
    nl: 'het een en van is dat niet op te zijn met voor die er ook aan maar wordt bij naar om kan nog',
}).map(([code, words]) => [code, new Set(words.split(' '))]);

const SCRIPTS: Array<[string, RegExp]> = [
    ['cjk', /[぀-ヿ㐀-䶿一-鿿]/gu],
    ['hangul', /[ᄀ-ᇿ가-힯]/gu],
    ['cyrillic', /[Ѐ-ӿ]/gu],
    ['greek', /[Ͱ-Ͽ]/gu],
    ['hebrew', /[֐-׿]/gu],
    ['arabic', /[؀-ۿ]/gu],
    ['devanagari', /[ऀ-ॿ]/gu],
    ['thai', /[฀-๿]/gu],
];

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

type TextProfile = { script: string; language?: string; words: number; ratios: Record<string, number> };

/** Script, language when it can be told, and each Latin language's share of the words. */
function textProfile(text: string): TextProfile | undefined {
    const sample = String(text || '').slice(0, 3000).normalize('NFC');
    const latin = count(sample, /[a-zÀ-ɏ]/giu);
    let script = 'latin';
    let most = 0;
    for (const [name, pattern] of SCRIPTS) {
        const n = count(sample, pattern);
        if (n > most) [script, most] = [name, n];
    }
    if (most + latin < 20) return undefined;
    // One CJK character is a word or a syllable, so a quarter is most of the text.
    if (most < (most + latin) * 0.25) script = 'latin';

    const ratios: Record<string, number> = {};
    let words = 0;
    let language: string | undefined;
    if (script === 'latin') {
        const tokens = sample.toLowerCase().match(/\p{L}+/gu) ?? [];
        words = tokens.length;
        for (const [code, set] of LATIN_WORDS) ratios[code] = tokens.filter((t) => set.has(t)).length / (words || 1);
        const [[best, top], [, second]] = Object.entries(ratios).sort((a, b) => b[1] - a[1]);
        if (top * words >= 3 && top >= 0.12 && top >= second * 1.5) language = best;
    } else if (script === 'cjk') {
        language = count(sample, /[぀-ヿ]/gu) >= most * 0.1 ? 'ja' : 'zh';
    } else if (script === 'cyrillic') {
        language = /[\u0454\u0456\u0457\u0491]/iu.test(sample) ? 'uk' : /[\u044b\u044d]/iu.test(sample) ? 'ru' : undefined;
    } else if (script === 'arabic') {
        // Urdu letters: not told apart here. Persian ones (and its own yeh and kaf): Persian.
        language = /[\u0679\u0688\u0691\u06ba\u06d2]/u.test(sample) ? undefined : /[\u067e\u0686\u0698\u06af\u06a9\u06cc]/u.test(sample) ? 'fa' : 'ar';
    } else {
        language = ({ hangul: 'ko', greek: 'el', hebrew: 'he', thai: 'th' } as Record<string, string>)[script];
    }
    return { script, language, words, ratios };
}

/** The `CONTENT_LANGUAGES` code `text` is written in, or undefined when it cannot be told. */
export function detectLanguage(text: unknown): string | undefined {
    return textProfile(String(text ?? ''))?.language;
}

/** Codes `textProfile` can name, so a summary can be checked against them. */
const DETECTABLE = new Set([...LATIN_WORDS.map(([code]) => code), 'ja', 'zh', 'ko', 'ru', 'uk', 'el', 'he', 'th', 'ar', 'fa']);

/**
 * Whether a summary plainly came back in another language than its source:
 * another script, another named language (`sourceLanguage` wins over the
 * detector), or — for a source in a language not told apart here — one of the
 * named languages the source has next to no words of. Unsure is never a
 * mismatch, so a check can cost a retry but not a right summary. Pure.
 */
export function summaryInOtherLanguage(written: string, source: string, sourceLanguage?: unknown): boolean {
    const want = textProfile(source);
    const got = textProfile(written);
    if (!want || !got) return false;
    if (want.script !== got.script) return true;
    if (!got.language) return false;
    const expected = contentLanguageName(sourceLanguage) ? String(sourceLanguage) : want.language;
    if (expected && DETECTABLE.has(expected)) return expected !== got.language;
    return want.script === 'latin' && want.words >= 50 && (want.ratios[got.language] ?? 0) < 0.04;
}

/** The prose of a stored summary, whatever shape it was saved in. */
export function summaryText(summary: any): string {
    if (!summary) return '';
    if (typeof summary === 'string') return summary;
    const points = Array.isArray(summary.pointsThatBestDescribeThePage) ? summary.pointsThatBestDescribeThePage : [];
    return [summary.tldr, summary.whatIsThisPageAbout, ...points.flatMap((p: any) => (typeof p === 'string' ? [p] : [p?.title, p?.oneLineDescription]))]
        .filter((part) => typeof part === 'string' && part)
        .join('\n');
}

/**
 * Reads the user's AI output language. Never throws: a lookup failure is
 * English. `contentLanguage` is the page's `websites.language`, if known.
 */
export async function getAiLanguage(userId?: string | null, contentLanguage?: unknown): Promise<string> {
    if (!userId) return DEFAULT_AI_LANGUAGE;
    try {
        const options = await new Parse.Query('userOptions')
            .equalTo('user', { __type: 'Pointer', className: '_User', objectId: userId })
            .first({ useMasterKey: true });
        return aiLanguageName(options?.get('options')?.aiLanguage, contentLanguage);
    } catch (error: any) {
        console.error('[getAiLanguage] falling back to default:', error?.message || error);
        return DEFAULT_AI_LANGUAGE;
    }
}
