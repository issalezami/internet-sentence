// Country flags on Windows. Windows has no flag emoji, so 🇴🇲 shows as the letters "OM".
// Where that happens we load a small font that contains only the flags.
// Detection adapted from country-flag-emoji-polyfill (MIT, © 2022 TalkJS).
// Flag art: Twemoji (https://github.com/twitter/twemoji), CC BY 4.0.
const EMOJI_FONTS = '"Twemoji Mozilla","Apple Color Emoji","Segoe UI Emoji","Segoe UI Symbol","Noto Color Emoji","EmojiOne Color","Android Emoji",sans-serif';
function paints(text) {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.textBaseline = 'top';
  g.font = `100px ${EMOJI_FONTS}`;
  g.scale(0.01, 0.01);
  const sample = (color) => { g.clearRect(0, 0, 100, 100); g.fillStyle = color; g.fillText(text, 0, 0); return g.getImageData(0, 0, 1, 1).data.join(','); };
  const onWhite = sample('#fff'), onBlack = sample('#000');
  return onBlack === onWhite && !onBlack.startsWith('0,0,0,'); // colour glyph, not plain letters
}
export function ensureFlags() {
  try {
    if (!paints('\u{1F60A}') || paints('\u{1F1F4}\u{1F1F2}')) return false; // no colour emoji at all, or flags already work
    const s = document.createElement('style');
    s.textContent = `@font-face{font-family:"Twemoji Country Flags";unicode-range:U+1F1E6-1F1FF,U+1F3F4,U+E0062-E0063,U+E0065,U+E0067,U+E006C,U+E006E,U+E0073-E0074,U+E0077,U+E007F;src:url('/fonts/TwemojiCountryFlags.woff2') format('woff2');font-display:swap}`;
    document.head.appendChild(s);
    return true;
  } catch { return false; }
}
