// @ts-nocheck: plugin code, run inside Penpot with its `penpot` global, not by Node.
// Draws the boards of grid.recorded.page.json on a new page "Grid" of the open Penpot file, through Penpot's plugin
// API (README.md, "Recording again"): a grid with tracks of three kinds, two gaps and four paddings, and a grid whose
// columns are spread apart.
(async () => {
  const log = (k, v) => console.log('UIV ' + k + ' ' + JSON.stringify(v));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // addGridLayout answers before the layout exists; wait for it.
  const gridOf = async (b) => b.addGridLayout() || (async () => { for (let i = 0; i < 60 && !b.grid; i++) await wait(50); return b.grid; })();
  const rect = (name, color) => {
    const r = penpot.createRectangle();
    r.name = name;
    r.fills = [{ fillColor: color, fillOpacity: 1 }];
    return r;
  };
  try {
    const page = penpot.createPage();
    page.name = 'Grid';
    await penpot.openPage(page);
    await wait(500);

    const board = penpot.createBoard();
    board.name = 'Grid / Desktop';
    board.x = 0; board.y = 0; board.resize(800, 640);
    board.fills = [{ fillColor: '#F3F4F6', fillOpacity: 1 }];

    const gallery = penpot.createBoard();
    gallery.name = 'Gallery #gallery';
    board.appendChild(gallery);
    gallery.x = 40; gallery.y = 40; gallery.resize(720, 420);
    gallery.fills = [{ fillColor: '#FFFFFF', fillOpacity: 1 }];
    const g = await gridOf(gallery);
    while (g.columns.length) g.removeColumn(0);
    while (g.rows.length) g.removeRow(0);
    g.addColumn('flex', 1); g.addColumn('fixed', 160); g.addColumn('flex', 1);
    g.addRow('fixed', 120); g.addRow('flex', 1);
    g.columnGap = 16; g.rowGap = 12;
    g.topPadding = 24; g.rightPadding = 20; g.bottomPadding = 16; g.leftPadding = 8;
    g.appendChild(rect('Tile A #tile-a', '#EF4444'), 1, 1);
    g.appendChild(rect('Tile B #tile-b', '#3B82F6'), 1, 2);
    g.appendChild(rect('Tile C #tile-c', '#10B981'), 2, 1);
    g.appendChild(rect('Tile D #tile-d', '#F59E0B'), 2, 3);

    const spread = penpot.createBoard();
    spread.name = 'Spread #spread';
    board.appendChild(spread);
    spread.x = 40; spread.y = 500; spread.resize(400, 80);
    spread.fills = [{ fillColor: '#FFFFFF', fillOpacity: 1 }];
    const s = await gridOf(spread);
    while (s.columns.length) s.removeColumn(0);
    while (s.rows.length) s.removeRow(0);
    s.addColumn('fixed', 100); s.addColumn('fixed', 100);
    s.addRow('fixed', 40);
    s.columnGap = 10; s.rowGap = 6;
    s.justifyContent = 'space-between';
    s.topPadding = 20; s.rightPadding = 20; s.bottomPadding = 20; s.leftPadding = 20;
    s.appendChild(rect('Left', '#6B7280'), 1, 1);
    s.appendChild(rect('Right', '#6B7280'), 1, 2);

    log('grid', { page: page.id, board: board.id, gallery: gallery.id, spread: spread.id,
      columns: g.columns, rows: g.rows, tiles: gallery.children.map((c) => [c.name, c.x, c.y, c.width, c.height]) });
  } catch (e) {
    log('error', String(e && e.stack || e));
  }
})();
