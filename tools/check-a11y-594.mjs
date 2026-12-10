// 594 audit A-001 and A-002 (MSG-6417 item 2; findings in docs/audits/594-screen-audit.md, angel-log).
// A-001 (WCAG 2.4.7, 1.4.11): the focus outline must reach 3:1 against what is behind it. The outline sits outside the
// element (outline-offset), so it is drawn on the section's background: --bg/--card on light sections, --ink inside
// .on-ink and .footer. Volt on --bg is 1.06:1, so light sections take the ink outline and only the dark ones keep Volt.
// A-002 (WCAG 2.5.3): the header's language pill shows "ES"/"EN" under 640 px and "Español"/"English" above it, so its
// accessible name must start with the short text and contain the long one, or voice control can't find it.
// Usage: node tools/check-a11y-594.mjs [root]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lum = (h) => {
  const [r, g, b] = hex(h).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two #RRGGBB colours. */
export const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** styles.css's focus problems: each surface's outline colour, resolved from :root, must reach 3:1 on that surface. */
export function focusProblems(css) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const vars = Object.fromEntries([...(plain.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '').matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]));
  const colourOf = (selector) => {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    // The selector must start a selector (after a rule's end or a comma), so ':focus-visible' never matches '.on-ink :focus-visible'.
    const rules = [...plain.matchAll(new RegExp(`(?:^|[},])\\s*${esc}\\s*[,{][^}]*`, 'g'))].map((m) => m[0]);
    let colour = null;
    for (const rule of rules) {
      const body = rule.slice(rule.indexOf('{') + 1);
      const m = body.match(/outline(?:-color)?:[^;}]*?(var\(--([\w-]+)\)|#[0-9A-Fa-f]{6})/);
      if (m) colour = m[2] ? vars[m[2]] : m[1];
    }
    return colour;
  };
  const problems = [];
  const base = colourOf(':focus-visible');
  if (!base) return ['no :focus-visible outline colour'];
  for (const surface of ['bg', 'card']) {
    const r = contrast(base, vars[surface]);
    if (r < 3) problems.push(`the light-section focus outline is ${r.toFixed(2)}:1 on --${surface} (needs 3:1)`);
  }
  for (const dark of ['.on-ink', '.footer']) {
    const c = colourOf(`${dark} :focus-visible`) ?? base;
    const r = contrast(c, vars.ink);
    if (r < 3) problems.push(`the focus outline inside ${dark} is ${r.toFixed(2)}:1 on --ink (needs 3:1)`);
  }
  return problems;
}

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** A page's language-pill problems: the name must start with the short label and contain the long one. */
export function pillProblems(html, name) {
  const problems = [];
  for (const m of html.matchAll(/<a\b[^>]*class="[^"]*\blang\b[^"]*"[^>]*>[\s\S]*?<\/a>/g)) {
    const tag = m[0];
    const label = tag.match(/aria-label="([^"]*)"/)?.[1];
    const short = tag.match(/class="lang__short">([^<]*)</)?.[1];
    const long = tag.match(/class="lang__long">([^<]*)</)?.[1];
    if (label === undefined) continue;
    if (short && !fold(label).startsWith(fold(short))) problems.push(`${name}: "${label}" doesn't start with "${short}"`);
    if (long && !fold(label).includes(fold(long))) problems.push(`${name}: "${label}" doesn't contain "${long}"`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const fail = (why) => {
    console.log(`A-001/A-002 fail: ${why}`);
    process.exit(1);
  };
  // Planted cases: a Volt outline on light sections fails, an ink outline with Volt only on the dark sections passes,
  // an ink outline everywhere fails inside .on-ink; a pill named "Cambiar a español" fails, "ES, cambiar a español" passes.
  const root4 = ':root { --ink: #161412; --bg: #F5F5F3; --card: #FFFFFF; --volt: #CFFF5E; }\n';
  const pill = (label) => `<a class="pill lang" href="/es" aria-label="${label}"><span class="lang__long">Español</span><span class="lang__short">ES</span></a>`;
  const planted = [
    [focusProblems(`${root4}:focus-visible { outline: 2px solid var(--volt); }`).length > 0, 'a Volt outline on light sections passed'],
    [focusProblems(`${root4}:focus-visible { outline: 2px solid var(--ink); }\n.on-ink :focus-visible, .footer :focus-visible { outline-color: var(--volt); }`).length === 0, 'ink with Volt on dark sections failed'],
    [focusProblems(`${root4}:focus-visible { outline: 2px solid var(--ink); }`).length > 0, 'an ink outline inside .on-ink passed'],
    [pillProblems(pill('Cambiar a español'), 'a').length > 0, 'a pill named without its visible "ES" passed'],
    [pillProblems(pill('ES, cambiar a español'), 'a').length === 0, 'a pill named "ES, cambiar a español" failed'],
  ];
  for (const [ok, why] of planted) if (!ok) fail(`the check's own planted case went wrong: ${why}`);

  const root = resolve(process.argv[2] ?? '.');
  const problems = focusProblems(readFileSync(join(root, 'styles.css'), 'utf8'));
  let pills = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name.startsWith('.') || ['node_modules', 'docs', 'tools'].includes(name)) continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.html')) {
        const html = readFileSync(path, 'utf8');
        pills += (html.match(/class="[^"]*\blang\b[^"]*"/g) ?? []).length;
        problems.push(...pillProblems(html, relative(root, path)));
      }
    }
  };
  walk(root);
  if (pills === 0) problems.push('no language pills found');
  if (problems.length) fail(problems.join('; '));
  console.log('A-001/A-002 ok: focus outlines reach 3:1 on every surface; every language pill is named from its visible text');
}
