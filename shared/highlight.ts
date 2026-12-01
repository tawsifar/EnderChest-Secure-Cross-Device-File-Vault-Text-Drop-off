// Tiny language-agnostic syntax highlighter. Returns tokens, so React renders them safely.

export type TokenKind = 'kw' | 'str' | 'com' | 'num' | 'link' | 'txt';
export interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORDS =
  'abstract and as async await break case catch class const continue def default del delete do elif else enum export extends false final finally fn for from func function go if impl import in interface is lambda let match mod new nil not null or package pass private protected pub public return self static struct super switch this throw true try type typeof undefined use var void while with yield';
const KW = new Set(KEYWORDS.split(' '));

const PATTERN =
  /(https?:\/\/[^\s<>"')\]]+)|(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)/g;

/** True when text looks like source code rather than prose. */
export function looksLikeCode(text: string) {
  return /[{};]\s*$|=>|^\s*(def|function|import|from|class|const|let|var|#include|SELECT|<\w+[\s>])/im.test(text);
}

export function highlight(text: string, code = looksLikeCode(text)): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const m of text.matchAll(PATTERN)) {
    const [whole, link, comment, string, number, word] = m;
    const i = m.index ?? 0;
    let kind: TokenKind | null = null;
    if (link) kind = 'link';
    else if (!code) kind = null;
    else if (comment && !(comment.startsWith('#') && i > 0 && text[i - 1] !== '\n' && !/\s/.test(text[i - 1]))) kind = 'com';
    else if (string) kind = 'str';
    else if (number) kind = 'num';
    else if (word && KW.has(word)) kind = 'kw';
    if (!kind) continue;
    if (i > last) tokens.push({ kind: 'txt', text: text.slice(last, i) });
    tokens.push({ kind, text: whole });
    last = i + whole.length;
  }
  if (last < text.length) tokens.push({ kind: 'txt', text: text.slice(last) });
  return tokens;
}
