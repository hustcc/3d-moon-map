// Estate draw: l7-draw integration (polygon mode) plus the sold-plots layer.
// v3 note: Draw has no class export — use map.addComponent({ type: 'draw' }).

const PLOT_LAYER = 'estate-plots';
const DRAW_ID = 'estate-draw';

function plotsFC(plots) {
  return {
    type: 'FeatureCollection',
    features: plots.map((p) => ({
      type: 'Feature',
      id: p.id,
      geometry: { type: 'Polygon', coordinates: [JSON.parse(p.polygon)] },
      properties: { name: p.name, gate: p.gate }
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
    data: { type: 'FeatureCollection', features: [] },
    fill: '#f4c86a47',
    stroke: '#f4c86a',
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
        fill: (d) => (d.properties.conflict ? '#f0876a80' : '#f4c86a47'),
        stroke: (d) => (d.properties.conflict ? '#f0876a' : '#f4c86a')
      }).then(() => setTimeout(() => map.updateLayer(PLOT_LAYER, {
        data: plotsFC(plots),
        fill: '#f4c86a47',
        stroke: '#f4c86a'
      }).catch(() => {}), 1800)).catch(() => {});
    }
  };
}
