// @ts-nocheck: plugin code, run inside Penpot with its `penpot` global, not by Node.
// Penpot's own CSS for every shape of the open file: on each page, generateStyle for each shape (its own rules, not its
// children's), the values compare.js reads, stored as the page's plugin data "uiv" so that get-page returns them.
// Run it as test/fixtures/penpot/README.md runs draw-login.js ("Recording again"), with 'content:read' and
// 'content:write'; it logs `UIV collected {…}`.
(async () => {
  const log = (k, v) => console.log('UIV ' + k + ' ' + JSON.stringify(v));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const blocks = (css) => css.split('}').map((b) => {
    const i = b.indexOf('{');
    if (i < 0) return null;
    const sel = b.slice(0, i).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const d = {};
    for (const line of b.slice(i + 1).split(';')) {
      const j = line.indexOf(':');
      if (j > 0) { const v = line.slice(j + 1).trim(); if (v) d[line.slice(0, j).trim()] = v; }
    }
    return { sel, d };
  }).filter(Boolean);
  const pick = (d, keys) => { const o = {}; for (const [k, n] of keys) if (d[k] !== undefined) o[n] = d[k]; return o; };
  const SHAPE = [['width', 'w'], ['height', 'h'], ['background', 'bg'], ['transform', 'tf'], ['opacity', 'op'],
    ['border-start-start-radius', 'r1'], ['border-start-end-radius', 'r2'], ['border-end-end-radius', 'r3'], ['border-end-start-radius', 'r4'],
    ['display', 'd'], ['flex-direction', 'fd'], ['flex-wrap', 'fw'], ['justify-content', 'jc'], ['row-gap', 'rg'], ['column-gap', 'cg'], ['gap', 'g'],
    ['padding-block-start', 'pt'], ['padding-inline-end', 'pr'], ['padding-block-end', 'pb'], ['padding-inline-start', 'pl'],
    ['grid-template-columns', 'gc'], ['grid-template-rows', 'gr']];
  const SPAN = [['font-family', 'ff'], ['font-size', 'fs'], ['font-weight', 'fwt'], ['color', 'c']];
  try {
    const started = Date.now();
    let total = 0;
    const pages = penpot.currentFile.pages;
    for (const page of pages) {
      await penpot.openPage(page);
      await wait(400);
      const all = [];
      const walk = (s) => { all.push(s); for (const c of s.children || []) walk(c); };
      for (const s of penpot.currentPage.root.children) walk(s);
      const facts = {};
      for (const s of all) {
        let css;
        try { css = penpot.generateStyle([s], { type: 'css', includeChildren: false }); } catch (e) { facts[s.id] = { err: String(e).slice(0, 80) }; continue; }
        const bs = blocks(css);
        if (!bs.length) continue;
        const main = bs.filter((x) => /^\.[\w-]+$/.test(x.sel) && !/-wrapper$/.test(x.sel)).pop() || bs[0];
        const f = pick(main.d, SHAPE);
        f.sel = bs.map((x) => x.sel).join(' | ').slice(0, 200);
        if (s.type === 'text') {
          const para = bs.find((b) => /-paragraph-\d+$/.test(b.sel));
          const span = bs.find((b) => /-paragraph-\d+-text-\d+$/.test(b.sel));
          if (para && para.d['line-height']) f.lh = para.d['line-height'];
          if (span) Object.assign(f, pick(span.d, SPAN));
        }
        facts[s.id] = f;
      }
      total += all.length;
      penpot.currentPage.setPluginData('uiv', JSON.stringify(facts));
    }
    log('collected', { file: penpot.currentFile.id, pages: pages.length, shapes: total, ms: Date.now() - started });
  } catch (e) {
    log('error', String(e && e.stack || e));
  }
})();
