// Estate draw: l7-draw integration (polygon mode) plus the sold-plots layer.
// v3 note: Draw has no class export — use map.addComponent({ type: 'draw' }).

const PLOT_LAYER = 'estate-plots';
const DRAW_ID = 'estate-draw';

// 24 vivid-but-harmonious hues for plot fills on the dark basemap.
export const PALETTE = [
  '#f4c86a', '#f4a259', '#f0876a', '#f4788c',
  '#f498c0', '#d98ee0', '#c792ea', '#a58cf4',
  '#8f9bf4', '#79b8f4', '#6fc3e8', '#7fd4d4',
  '#8fd6b1', '#a8d977', '#b8e05a', '#d3e060',
  '#e0c95a', '#e8b06a', '#d4958a', '#c48ab8',
  '#b0a0d8', '#8fb0d8', '#8ac4c4', '#a3c9a0'
];

// Plots bought before colors existed get a stable hue derived from their id.
export function colorOf(plot) {
  if (plot.color && /^#[0-9a-f]{6}$/i.test(plot.color)) return plot.color;
  let h = 0;
  const id = String(plot.id || '');
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function plotsFC(plots) {
  return {
    type: 'FeatureCollection',
    features: plots.map((p) => ({
      type: 'Feature',
      id: p.id,
      geometry: { type: 'Polygon', coordinates: [JSON.parse(p.polygon)] },
      properties: { name: p.name, gate: p.gate, color: colorOf(p) }
    }))
  };
}

/**
 * Adds the sold-plots layer and a hidden (static-mode) draw component to a map.
 * Returns { draw, showPlots, flashConflict }.
 */
export async function setupEstate(map) {
  const draw = await map.addComponent({
    id: DRAW_ID,
    type: 'draw',
    mode: 'static', // static hides the draw toolbar until the user starts
    autoSelect: false,
    buttons: [], // draw mode is toggled from the estate panel; no edit toolbar
    modeOptions: { polygon: { continueDrawing: true } }, // stay in polygon mode after each plot
    position: 'bottom-left',
    hints: {
      draw: 'Click the Moon to start drawing',
      drawContinue: 'Click to add points, double-click to close',
      drawFinish: 'Double-click or Enter to finish, Esc to cancel'
    },
    styles: {
      normalColor: '#f4c86a',
      activeColor: '#f4c86a',
      draftColor: '#f4c86a',
      normalFill: '#f4c86a40',
      activeFill: '#f4c86a4d',
      draftFill: '#f4c86a4d'
    }
  });

  await map.addLayer({
    id: PLOT_LAYER,
    type: 'polygon',
    zIndex: 8, // above site-labels (7) so plots are never buried by the basemap
    data: { type: 'FeatureCollection', features: [] },
    fill: (d) => d.properties.color + '47',
    stroke: (d) => d.properties.color,
    strokeWidth: 1.5,
    opacity: 0.9
  });

  return {
    draw,
    showPlots(plots) {
      map.updateLayer(PLOT_LAYER, { data: plotsFC(plots) }).catch(() => {});
    },
    // briefly highlight a conflicting plot in red
    flashConflict(plotId, plots) {
      const fc = plotsFC(plots);
      const hit = fc.features.find((f) => f.id === plotId);
      if (!hit) return;
      hit.properties.conflict = true;
      map.updateLayer(PLOT_LAYER, {
        data: fc,
        fill: (d) => (d.properties.conflict ? '#f0876a80' : d.properties.color + '47'),
        stroke: (d) => (d.properties.conflict ? '#f0876a' : d.properties.color)
      }).then(() => setTimeout(() => map.updateLayer(PLOT_LAYER, {
        data: plotsFC(plots)
      }).catch(() => {}), 1800)).catch(() => {});
    }
  };
}
