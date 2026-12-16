/**
 * The only branch worth pinning: an unset or unknown `aiLanguage` must read as
 * English, and 'same' must become the phrase — not the literal word "same",
 * which would ask the model to answer in a language called "same".
 *
 *   npm run test:aiLanguage
 */
import assert from 'node:assert';
import { aiLanguageName, contentLanguageName, summaryLanguageInstruction, DEFAULT_AI_LANGUAGE, detectLanguage, summaryInOtherLanguage, summaryText } from './aiLanguage.js';

assert.equal(aiLanguageName('es-ES'), 'Spanish');
assert.equal(aiLanguageName('ja'), 'Japanese');
assert.equal(aiLanguageName('es-419'), 'Latin American Spanish');
assert.equal(aiLanguageName('fr'), 'French');
assert.equal(aiLanguageName('de'), 'German');
assert.equal(aiLanguageName('same'), 'the same language as the content');
assert.equal(aiLanguageName(undefined), DEFAULT_AI_LANGUAGE);
assert.equal(aiLanguageName('kl'), DEFAULT_AI_LANGUAGE);
assert.equal(DEFAULT_AI_LANGUAGE, 'English');

// 'same' follows the page's language once it is known; a named language never does.
assert.equal(aiLanguageName('same', 'de'), 'German');
assert.equal(aiLanguageName('same', 'xx'), 'the same language as the content');
assert.equal(aiLanguageName('same', 'constructor'), 'the same language as the content');
assert.equal(aiLanguageName('ja', 'de'), 'Japanese');
assert.equal(contentLanguageName('fr'), 'French');
assert.equal(contentLanguageName(undefined), undefined);

// Summaries follow the article: a known language is named, an unknown one is left to the text.
assert.match(summaryLanguageInstruction('es'), /in Spanish/);
assert.match(summaryLanguageInstruction('xx'), /same language as the text itself/);
assert.match(summaryLanguageInstruction(undefined), /same language as the text itself/);
assert.doesNotMatch(summaryLanguageInstruction('constructor'), /constructor/);
// The fallback must not mention English: "never answer in English" sent English articles to French.
assert.doesNotMatch(summaryLanguageInstruction(undefined), /English/);

// Telling languages apart.
const samples: Record<string, string> = {
  en: 'Google is now making the computer use feature of Gemini free on the Mac, and it can take over tedious tasks on your desktop for you.',
  es: 'Google ha hecho gratuita la función de uso del ordenador de Gemini en Mac, y puede encargarse de las tareas más pesadas por ti.',
  ca: 'Google ha fet gratuïta la funció d\'ús de l\'ordinador de Gemini al Mac, i pot fer-se càrrec de les tasques més pesades per tu amb els teus fitxers.',
  fr: 'Gemini est désormais gratuit sur macOS pour les tâches informatiques répétitives, avec l\'édition en direct de Google Docs et Sheets, la connexion aux apps Apple et de nouvelles fonctionnalités sur Windows.',
  de: 'Google macht die Computersteuerung von Gemini auf dem Mac kostenlos, und sie kann mühsame Aufgaben auf dem Schreibtisch für dich erledigen.',
  it: 'Google rende gratuito l\'uso del computer di Gemini su Mac, e può occuparsi delle attività più noiose sul desktop per te con gli strumenti di Google.',
  pt: 'O Google tornou gratuito o uso do computador do Gemini no Mac, e ele pode cuidar das tarefas mais chatas na sua área de trabalho para você.',
  nl: 'Google maakt het computergebruik van Gemini op de Mac gratis, en het kan vervelende taken op je bureaublad voor je overnemen met een paar klikken.',
  ja: 'GoogleはMac版Geminiのコンピューター操作機能を無料にし、デスクトップでの面倒な作業を代わりに行えるようにした。',
  zh: 'Google 现在让 Mac 上的 Gemini 电脑操作功能免费使用，它可以替你完成桌面上繁琐的重复任务。',
  ko: '구글이 맥용 Gemini 컴퓨터 사용 기능을 무료로 제공하며, Google Docs와 Sheets 실시간 편집을 지원한다.',
  ru: 'Google сделала функцию управления компьютером в Gemini для Mac бесплатной, и теперь она может выполнять рутинные задачи вместо вас.',
  uk: 'Google зробила функцію керування комп\'ютером у Gemini для Mac безкоштовною, і тепер вона може виконувати рутинні завдання замість вас.',
  ar: 'جعلت جوجل ميزة استخدام الحاسوب في جيميني مجانية على ماك، ويمكنها الآن القيام بالمهام المتكررة نيابة عنك.',
  fa: 'گوگل قابلیت استفاده از کامپیوتر در جمنای را برای مک رایگان کرد و اکنون می‌تواند کارهای تکراری را به جای شما انجام دهد.',
};
for (const [code, text] of Object.entries(samples)) assert.equal(detectLanguage(text), code, code);
assert.equal(detectLanguage('Gemini Mac'), undefined);
assert.equal(detectLanguage(''), undefined);
const polish = 'Google udostępnił bezpłatnie funkcję obsługi komputera w Gemini na Maca. Asystent może teraz przejąć żmudne zadania na pulpicie, edytować dokumenty Google na żywo i łączyć się z aplikacjami Apple. Nowe funkcje trafiają także do użytkowników systemu Windows, którzy dostali kilka dodatkowych narzędzi do pracy z plikami i przeglądarką oraz lepszą integrację z pocztą.';
assert.equal(detectLanguage(polish), undefined);

// The screenshot that started it: an English article, a French summary.
const article = 'Stevie Bonifield is a news writer covering all things consumer tech. Google is making the computer use feature of Gemini free on the Mac. ' + samples.en + ' It can now edit Google Docs and Sheets live, connect to Apple apps, and Windows users get new features too.';
assert.equal(summaryInOtherLanguage(samples.fr, article), true);
assert.equal(summaryInOtherLanguage(samples.en, article), false);
assert.equal(summaryInOtherLanguage(samples.en, samples.es), true);
assert.equal(summaryInOtherLanguage(samples.es, samples.es), false);
assert.equal(summaryInOtherLanguage(samples.en, samples.ja), true);
assert.equal(summaryInOtherLanguage(samples.ja, samples.ja + samples.ja), false);
assert.equal(summaryInOtherLanguage(samples.zh, samples.zh + samples.zh), false);
// A judged page language wins over the detector.
assert.equal(summaryInOtherLanguage(samples.es, samples.ca, 'ca'), true);
assert.equal(summaryInOtherLanguage(samples.ca, samples.ca, 'ca'), false);
// A source in a language not told apart here: only a summary in one it plainly is not is wrong.
assert.equal(summaryInOtherLanguage(samples.en, polish), true);
assert.equal(summaryInOtherLanguage(polish.slice(0, 160), polish), false);
// Too little to tell is never a mismatch.
assert.equal(summaryInOtherLanguage('OK', article), false);
assert.equal(summaryInOtherLanguage('', article), false);

assert.equal(summaryText({ tldr: 'a', pointsThatBestDescribeThePage: [{ title: 'b', oneLineDescription: 'c' }, 'd'] }), 'a\nb\nc\nd');
assert.equal(summaryText('plain'), 'plain');
assert.equal(summaryText(null), '');

console.log('aiLanguage: ok');
