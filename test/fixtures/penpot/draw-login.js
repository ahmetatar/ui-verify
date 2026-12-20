// @ts-nocheck: plugin code, run inside Penpot with its `penpot` global, not by Node.
// Draws the board of login-desktop.recorded.page.json in the open Penpot file, through Penpot's plugin API. It is
// plugin code: run it from the browser console of the workspace (README.md, "Recording again"). It first removes
// every shape on the current page.
const PNG = [137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,4,0,0,0,4,8,2,0,0,0,38,147,9,41,0,0,0,39,73,68,65,84,120,156,5,193,129,0,0,0,0,194,176,131,5,22,88,16,199,106,3,12,22,135,16,19,27,23,161,166,182,174,194,204,236,220,60,23,242,23,193,56,197,78,153,0,0,0,0,73,69,78,68,174,66,96,130]; // a 4×4 PNG for the hero's image fill
(async () => {
  const log = (k, v) => console.log('UIV ' + k + ' ' + JSON.stringify(v));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // addFlexLayout answers before the layout exists; wait for it.
  const flexOf = async (b) => b.addFlexLayout() || (async () => { for (let i = 0; i < 60 && !b.flex; i++) await wait(50); return b.flex; })();
  try {
    for (const s of [...penpot.currentPage.root.children]) s.remove();
    await wait(300);
    // findByName('Inter') answers Inter Tight.
    const inter = penpot.fonts.findAllByName('Inter').find((f) => f.name === 'Inter');
    const variant = (w) => inter.variants.find((v) => v.fontWeight === w && v.fontStyle === 'normal');
    const text = (chars, size, weight, lh, color, grow) => {
      const t = penpot.createText(chars);
      inter.applyToText(t, variant(weight));
      t.fontSize = size; t.lineHeight = lh; t.growType = grow;
      t.fills = [{ fillColor: color, fillOpacity: 1 }];
      return t;
    };
    const board = penpot.createBoard();
    board.name = 'Login / Desktop';
    board.x = -2000; board.y = 100; board.resize(1440, 900);
    board.fills = [{ fillColor: '#F3F4F6', fillOpacity: 1 }];

    const hero = penpot.createRectangle();
    hero.name = 'Hero #hero-image';
    board.appendChild(hero);
    hero.x = -2000; hero.y = 100; hero.resize(1440, 160);
    const img = await penpot.uploadMediaData('hero', new Uint8Array(PNG), 'image/png');
    hero.fills = [{ fillOpacity: 1, fillImage: img }];
    hero.borderRadiusTopLeft = 12; hero.borderRadiusTopRight = 12; hero.borderRadiusBottomRight = 0; hero.borderRadiusBottomLeft = 0;

    const badge = penpot.createBoard();
    badge.name = 'Badge #promo-badge';
    board.appendChild(badge);
    badge.x = -1100.5; badge.y = 120.25; badge.resize(80.5, 24);
    badge.fills = [{ fillColor: '#EF4444', fillOpacity: 0.5 }];
    badge.borderRadius = 12;
    const isNew = text('NEW', '12', '700', '1.5', '#FFFFFF', 'auto-width');
    isNew.name = 'New';
    badge.appendChild(isNew);
    isNew.x = -1080; isNew.y = 124.25;

    const card = penpot.createBoard();
    card.name = 'Card #login-card';
    board.appendChild(card);
    card.x = -1480; card.y = 300; card.resize(400, 520);
    card.fills = [{ fillColor: '#FFFFFF', fillOpacity: 1 }];
    card.borderRadius = 16;
    const cflex = await flexOf(card);
    cflex.dir = 'column'; cflex.rowGap = 24; cflex.columnGap = 0;
    cflex.topPadding = 32; cflex.rightPadding = 32; cflex.bottomPadding = 32; cflex.leftPadding = 32;
    cflex.verticalSizing = 'fix'; cflex.horizontalSizing = 'fix';

    const title = text('Sign in', '24', '700', '1.25', '#111827', 'auto-height');
    title.name = 'Title #login-title';
    card.appendChild(title);
    title.resize(336, title.height);

    const email = penpot.createBoard();
    email.name = 'Email #email-field';
    card.appendChild(email);
    email.resize(336, 48);
    email.fills = [{ fillColor: '#FFFFFF', fillOpacity: 1 }];
    email.borderRadius = 8;
    email.strokes = [{ strokeColor: '#D1D5DB', strokeOpacity: 1, strokeWidth: 1, strokeAlignment: 'inner', strokeStyle: 'solid' }];
    const eflex = await flexOf(email);
    eflex.dir = 'row'; eflex.alignItems = 'center';
    eflex.topPadding = 12; eflex.rightPadding = 16; eflex.bottomPadding = 12; eflex.leftPadding = 16;
    const placeholder = text('you@example.com', '16', '400', '1.2', '#6B7280', 'auto-width');
    placeholder.name = 'Placeholder';
    email.appendChild(placeholder);

    const old = penpot.createBoard();
    old.name = 'Old #login-button';
    card.appendChild(old);
    old.resize(336, 48);
    old.hidden = true;

    const button = penpot.createBoard();
    button.name = 'Primary CTA #login-button';
    card.appendChild(button);
    button.fills = [{ fillColor: '#1F6FEB', fillOpacity: 1 }];
    button.borderRadius = 8;
    const bflex = await flexOf(button);
    bflex.dir = 'row'; bflex.columnGap = 8; bflex.alignItems = 'center';
    bflex.topPadding = 12; bflex.rightPadding = 24; bflex.bottomPadding = 12; bflex.leftPadding = 24;
    bflex.horizontalSizing = 'auto'; bflex.verticalSizing = 'auto';
    const spinner = text('…', '16', '400', '1.5', '#FFFFFF', 'auto-width');
    spinner.name = 'Spinner';
    button.appendChild(spinner);
    spinner.hidden = true;
    const label = text('Sign in', '16', '600', '1.5', '#FFFFFF', 'auto-width');
    label.name = 'Label';
    button.appendChild(label);
    if (button.layoutChild) button.layoutChild.alignSelf = 'center';

    const footer = penpot.createBoard();
    footer.name = 'Footer #footer-links';
    card.appendChild(footer);
    footer.resize(336, 40);
    footer.fills = [];
    const fflex = await flexOf(footer);
    fflex.dir = 'row'; fflex.wrap = 'wrap'; fflex.justifyContent = 'space-between'; fflex.rowGap = 4; fflex.columnGap = 8;
    fflex.topPadding = 0; fflex.rightPadding = 0; fflex.bottomPadding = 0; fflex.leftPadding = 0;
    fflex.verticalSizing = 'fix'; fflex.horizontalSizing = 'fix';
    const forgot = text('Forgot password?', '16', '400', '1.125', '#1F6FEB', 'auto-width');
    forgot.name = 'Forgot';
    footer.appendChild(forgot);
    const signup = text('Sign up', '16', '400', '1.125', '#1F6FEB', 'auto-width');
    signup.name = 'Sign up';
    footer.appendChild(signup);

    const legal = text('By signing in you accept the terms', '12', '400', '1.4', '#6B7280', 'fixed');
    legal.name = 'Legal #legal-text';
    card.appendChild(legal);
    legal.resize(336, 40);
    inter.applyToRange(legal.getRange(29, 34), variant('700'));

    const tokens = penpot.library.local.tokens;
    const set = tokens.sets.find((s) => s.name === 'core') || tokens.addSet({ name: 'core', active: true });
    const accent = set.tokens.find((t) => t.name === 'color.accent.default') || set.addToken({ type: 'color', name: 'color.accent.default', value: '#1F6FEB' });
    log('editable', tokens.isEditableTokens);
    button.applyToken(accent, ['fill']);

    // The badge goes over the hero, as in the Figma frame.
    badge.bringToFront();

    log('done', { board: board.id, page: penpot.currentPage.id,
      card: card.children.map((c) => c.name), button: button.children.map((c) => c.name), footer: footer.children.map((c) => c.name) });
  } catch (e) {
    log('error', String(e && e.stack || e));
  }
})();
