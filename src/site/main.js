import { BUILTIN_WORLDS } from '../core/worlds.js';
import { createState } from '../core/state.js';
import { step } from '../core/rules.js';
import { BoardRenderer } from '../render/renderer.js';
import { CHAPTERS } from '../labyrinth/campaign.js';
import { generateMaze, N, E, S, W, edgeKey } from '../labyrinth/maze.js';
import { mulberry32 } from '../labyrinth/rng.js';
import { QUESTIONS } from '../labyrinth/questions.js';
import fr from '../i18n/fr.js';

const DIR_ARROWS = { up: '↑', right: '→', down: '↓', left: '←' };
const CAT_LABELS = {
  all: 'Toutes',
  histoire: 'Histoire',
  sciences: 'Sciences',
  geographie: 'Géographie',
  art: 'Art & Culture',
  logique: 'Logique',
};

// =============================================================================
// 1. LECTEUR DE SOLUTIONS SOKOBAN (80 NIVEAUX — MOTEUR NATIF KINETIK)
// =============================================================================

const sokoCanvas = document.getElementById('soko-canvas');
const renderer = new BoardRenderer(sokoCanvas);
renderer.start();

const SECTOR_DESCRIPTIONS = {
  assembly: 'Les bases du protocole : pousser les conteneurs sur les plaques sans jamais se bloquer.',
  foundry: 'Puits à combler avec des conteneurs et dalles fragiles qui s’effondrent après passage.',
  cryo: 'Sols verglacés : le drone et les conteneurs glissent jusqu’au prochain obstacle.',
  reactor: 'Tapis roulants directionnels qui déplacent automatiquement tout ce qui y entre.',
  core: 'Téléporteurs appairés (A ↔ B) permettant de franchir murs et zones isolées.',
  transit: 'Interrupteurs au sol et sas verrouillés à maintenir ouverts au bon moment.',
  vault: 'Serrures et portes blindées nécessitant des clés de déverrouillage.',
  mirror: 'Conteneurs jumeaux liés par symétrie : pousser l’un déplace l’autre.',
};

const MECH_CHECKS = [
  { glyph: 'o', label: 'Puits' },
  { glyph: '~', label: 'Fragile' },
  { glyph: '_', label: 'Glace' },
  { glyph: '^>v<', label: 'Tapis' },
  { glyph: 'ab', label: 'Téléporteur' },
  { glyph: 'sg', label: 'Interrupteur' },
  { glyph: 'kK', label: 'Serrure' },
  { glyph: '12', label: 'Jumeaux' },
];

function detectMechanics(level) {
  const joined = [...(level.terrain || []), ...(level.entities || [])].join('');
  const found = [];
  for (const m of MECH_CHECKS) {
    if ([...m.glyph].some((c) => joined.includes(c))) {
      found.push(m.label);
    }
  }
  return found.length ? found : ['Classique'];
}

let currentWorldIdx = 0;
let currentLevelIdx = 0;
let viewAllSectors = false;
let states = [];
let moves = [];
let stepIdx = 0;
let playing = false;
let speed = 1;
let playTimer = null;
let recording = false;

const elSectorTabs = document.getElementById('sector-tabs');
const elSectorBanner = document.getElementById('sector-banner');
const elLevelGrid = document.getElementById('level-grid');
const elPlayerShell = document.getElementById('soko-player-shell');
const elViewBySector = document.getElementById('view-by-sector');
const elViewAllSectors = document.getElementById('view-all-sectors');
const elSokoBadge = document.getElementById('soko-badge');
const elSokoTitle = document.getElementById('soko-title');
const elSokoStep = document.getElementById('soko-step-info');
const elSokoPar = document.getElementById('soko-par-info');
const elSokoScrubber = document.getElementById('soko-scrubber');
const elSokoPlay = document.getElementById('soko-play');
const elSokoMoves = document.getElementById('soko-moves');
const elExportBtn = document.getElementById('soko-export-btn');
const elRecBadge = document.getElementById('soko-rec-badge');

function worldLabel(world) {
  return fr[`world.${world.id}`] || world.id;
}

function renderSectorTabs() {
  elSectorTabs.hidden = viewAllSectors;
  elSectorTabs.innerHTML = '';
  BUILTIN_WORLDS.forEach((world, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tab-btn' + (idx === currentWorldIdx ? ' active' : '');
    btn.style.setProperty('--tab-accent', world.accent);
    btn.textContent = `${idx + 1}. ${worldLabel(world)}`;
    btn.addEventListener('click', () => selectLevel(idx, 0));
    elSectorTabs.appendChild(btn);
  });
}

function createSectorBannerEl(world, wIdx) {
  const banner = document.createElement('div');
  banner.className = 'sector-banner';
  banner.style.setProperty('--banner-accent', world.accent);
  banner.innerHTML = `
    <div>
      <h3>Secteur ${wIdx + 1} — ${worldLabel(world)}</h3>
      <p>${SECTOR_DESCRIPTIONS[world.id] || 'Secteur de la campagne KINETIK.'}</p>
    </div>
    <span class="mono-pill">${world.levels.length} niveaux</span>
  `;
  return banner;
}

function createLevelCardEl(world, wIdx, lvl, lIdx, scrollToPlayer) {
  const card = document.createElement('button');
  card.type = 'button';
  const active = wIdx === currentWorldIdx && lIdx === currentLevelIdx;
  card.className = 'level-card' + (active ? ' active' : '');
  card.style.setProperty('--card-accent', world.accent);
  const optMoves = lvl.solution ? lvl.solution.length : 0;
  const mechs = detectMechanics(lvl).slice(0, 3);

  card.innerHTML = `
    <div class="level-card-top">
      <span class="level-num">NIVEAU ${String(lIdx + 1).padStart(2, '0')}</span>
      <span class="level-play-tag">${active ? '● En lecture' : '▶ Voir'}</span>
    </div>
    <div class="level-card-stats">
      <span>Solution : ${optMoves} coups</span>
      <span>Par ${lvl.par}</span>
    </div>
    <div class="level-card-tags">
      ${mechs.map((m) => `<span class="mech-tag">${m}</span>`).join('')}
    </div>
  `;
  card.addEventListener('click', () => {
    selectLevel(wIdx, lIdx);
    if (scrollToPlayer) {
      elPlayerShell.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
  return card;
}

function renderLevelCatalog() {
  elLevelGrid.innerHTML = '';
  elLevelGrid.classList.toggle('all-mode', viewAllSectors);

  if (!viewAllSectors) {
    const world = BUILTIN_WORLDS[currentWorldIdx];
    elSectorBanner.hidden = false;
    elSectorBanner.style.setProperty('--banner-accent', world.accent);
    elSectorBanner.innerHTML = `
      <div>
        <h3>Secteur ${currentWorldIdx + 1} — ${worldLabel(world)}</h3>
        <p>${SECTOR_DESCRIPTIONS[world.id] || 'Secteur de la campagne KINETIK.'}</p>
      </div>
      <span class="mono-pill">${world.levels.length} niveaux · Solutions exactes</span>
    `;
    world.levels.forEach((lvl, lIdx) => {
      elLevelGrid.appendChild(createLevelCardEl(world, currentWorldIdx, lvl, lIdx, false));
    });
  } else {
    elSectorBanner.hidden = true;
    BUILTIN_WORLDS.forEach((world, wIdx) => {
      const group = document.createElement('div');
      group.className = 'sector-group';
      group.appendChild(createSectorBannerEl(world, wIdx));
      const sub = document.createElement('div');
      sub.className = 'level-subgrid';
      world.levels.forEach((lvl, lIdx) => {
        sub.appendChild(createLevelCardEl(world, wIdx, lvl, lIdx, true));
      });
      group.appendChild(sub);
      elLevelGrid.appendChild(group);
    });
  }
}

function buildStatesForLevel(level) {
  const list = [createState(level)];
  const seq = level.solution || [];
  let cur = list[0];
  for (const dir of seq) {
    const res = step(cur, dir);
    if (!res) break;
    cur = res.state;
    list.push(cur);
  }
  return { list, seq };
}

function renderMovesStrip() {
  elSokoMoves.innerHTML = '';
  moves.forEach((dir, i) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'move-chip';
    chip.textContent = DIR_ARROWS[dir] || '?';
    chip.title = `Coup ${i + 1}`;
    chip.addEventListener('click', () => {
      stopPlayback();
      goToStep(i + 1, false);
    });
    elSokoMoves.appendChild(chip);
  });
}

function updateMovesStripHighlight() {
  const chips = elSokoMoves.children;
  for (let i = 0; i < chips.length; i++) {
    chips[i].classList.toggle('done', i < stepIdx - 1);
    chips[i].classList.toggle('current', i === stepIdx - 1);
  }
  if (stepIdx > 0 && chips[stepIdx - 1]) {
    chips[stepIdx - 1].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function goToStep(index, animate = true) {
  stepIdx = Math.max(0, Math.min(states.length - 1, index));
  renderer.setState(states[stepIdx], { animate });
  elSokoScrubber.value = String(stepIdx);
  elSokoStep.textContent = `Coup ${stepIdx} / ${states.length - 1}`;
  updateMovesStripHighlight();
}

function stopPlayback() {
  playing = false;
  if (playTimer) {
    clearTimeout(playTimer);
    playTimer = null;
  }
  elSokoPlay.textContent = '▶ Lecture';
}

function scheduleNextStep() {
  if (!playing) return;
  if (stepIdx >= states.length - 1) {
    stopPlayback();
    return;
  }
  const delay = Math.max(90, Math.round(520 / speed));
  playTimer = setTimeout(() => {
    goToStep(stepIdx + 1, true);
    scheduleNextStep();
  }, delay);
}

function startPlayback() {
  if (stepIdx >= states.length - 1) {
    goToStep(0, false);
  }
  playing = true;
  elSokoPlay.textContent = '⏸ Pause';
  scheduleNextStep();
}

function selectLevel(wIdx, lIdx) {
  stopPlayback();
  currentWorldIdx = wIdx;
  currentLevelIdx = lIdx;
  const world = BUILTIN_WORLDS[wIdx];
  const level = world.levels[lIdx];

  renderer.configure({ accent: world.accent, glow: true, showGrid: true });
  const built = buildStatesForLevel(level);
  states = built.list;
  moves = built.seq;

  elSokoBadge.textContent = `SECTEUR ${wIdx + 1}`;
  elSokoBadge.style.color = world.accent;
  elSokoBadge.style.borderColor = world.accent;
  elSokoTitle.textContent = `${worldLabel(world)} — Niveau ${lIdx + 1}`;
  elSokoPar.textContent = `Par : ${level.par}`;
  elSokoScrubber.max = String(Math.max(0, states.length - 1));

  renderSectorTabs();
  renderLevelCatalog();
  renderMovesStrip();
  goToStep(0, false);
}

elViewBySector.addEventListener('click', () => {
  viewAllSectors = false;
  elViewBySector.classList.add('active');
  elViewAllSectors.classList.remove('active');
  renderSectorTabs();
  renderLevelCatalog();
});

elViewAllSectors.addEventListener('click', () => {
  viewAllSectors = true;
  elViewAllSectors.classList.add('active');
  elViewBySector.classList.remove('active');
  renderSectorTabs();
  renderLevelCatalog();
});

document.getElementById('soko-prev-lvl').addEventListener('click', () => {
  if (currentLevelIdx > 0) {
    selectLevel(currentWorldIdx, currentLevelIdx - 1);
  } else if (currentWorldIdx > 0) {
    const prevW = currentWorldIdx - 1;
    selectLevel(prevW, BUILTIN_WORLDS[prevW].levels.length - 1);
  }
});

document.getElementById('soko-next-lvl').addEventListener('click', () => {
  const world = BUILTIN_WORLDS[currentWorldIdx];
  if (currentLevelIdx + 1 < world.levels.length) {
    selectLevel(currentWorldIdx, currentLevelIdx + 1);
  } else if (currentWorldIdx + 1 < BUILTIN_WORLDS.length) {
    selectLevel(currentWorldIdx + 1, 0);
  }
});

document.getElementById('soko-play').addEventListener('click', () => {
  if (playing) stopPlayback();
  else startPlayback();
});
document.getElementById('soko-reset').addEventListener('click', () => { stopPlayback(); goToStep(0, false); });
document.getElementById('soko-prev').addEventListener('click', () => { stopPlayback(); goToStep(stepIdx - 1, false); });
document.getElementById('soko-next').addEventListener('click', () => { stopPlayback(); goToStep(stepIdx + 1, true); });
document.getElementById('soko-end').addEventListener('click', () => { stopPlayback(); goToStep(states.length - 1, false); });
elSokoScrubber.addEventListener('input', () => {
  stopPlayback();
  goToStep(Number(elSokoScrubber.value), false);
});

document.querySelectorAll('.speed-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    speed = Number(btn.dataset.speed);
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.getElementById('soko-copy-moves').addEventListener('click', (e) => {
  const txt = moves.map((d) => DIR_ARROWS[d]).join(' ');
  navigator.clipboard?.writeText(txt).then(() => {
    const old = e.target.textContent;
    e.target.textContent = '✓ Séquence copiée !';
    setTimeout(() => { e.target.textContent = old; }, 1800);
  });
});

// Export vidéo (.webm) en direct depuis le canvas KINETIK
elExportBtn.addEventListener('click', () => {
  if (recording) return;
  if (typeof MediaRecorder === 'undefined' || !sokoCanvas.captureStream) {
    alert('Votre navigateur ne supporte pas l’export vidéo Canvas (essayez Chrome, Edge ou Firefox).');
    return;
  }
  stopPlayback();
  recording = true;
  elExportBtn.disabled = true;
  elRecBadge.hidden = false;

  const stream = sokoCanvas.captureStream(30);
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  recorder.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data); };
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const world = BUILTIN_WORLDS[currentWorldIdx];
    a.href = url;
    a.download = `KINETIK-${world.id}-niveau-${currentLevelIdx + 1}.webm`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    recording = false;
    elExportBtn.disabled = false;
    elRecBadge.hidden = true;
  };

  goToStep(0, false);
  recorder.start();
  let idx = 0;
  const tick = () => {
    if (idx >= states.length - 1) {
      setTimeout(() => recorder.stop(), 650);
      return;
    }
    idx++;
    goToStep(idx, true);
    setTimeout(tick, Math.max(120, Math.round(460 / speed)));
  };
  setTimeout(tick, 350);
});

// =============================================================================
// 2. SOLUTIONS DU LABYRINTHE MÉDIÉVAL (7 CHAPITRES DETERMINISTES)
// =============================================================================

const labCanvas = document.getElementById('lab-canvas');
const labCtx = labCanvas.getContext('2d');
const elChapterGrid = document.getElementById('chapter-grid');
const elLabBadge = document.getElementById('lab-badge');
const elLabTitle = document.getElementById('lab-title');
const elLabSize = document.getElementById('lab-size-info');
const elLabGates = document.getElementById('lab-gates-info');
const elLabSecrets = document.getElementById('lab-secrets-info');
const elLabVision = document.getElementById('lab-vision-info');
const elLabScrubber = document.getElementById('lab-scrubber');
const elLabPlay = document.getElementById('lab-play');
const elLabShowSecrets = document.getElementById('lab-show-secrets');

let labIdx = 0;
let labMaze = null;
let labStep = 0;
let labPlaying = false;
let labTimer = null;

function renderChapterTabs() {
  elChapterGrid.innerHTML = '';
  CHAPTERS.forEach((ch, idx) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'chapter-card' + (idx === labIdx ? ' active' : '');
    const visionTxt = ch.vision ? `Torche ${ch.vision}c` : 'Vue complète';
    card.innerHTML = `
      <span class="chapter-card-num">CHAPITRE ${String(idx + 1).padStart(2, '0')}</span>
      <span class="chapter-card-name">${ch.name}</span>
      <span class="chapter-card-meta">${ch.width}×${ch.height} · ${ch.gateCount} grilles · ${ch.secretCount} secret${ch.secretCount > 1 ? 's' : ''}</span>
      <span class="chapter-card-meta">${visionTxt}</span>
    `;
    card.addEventListener('click', () => selectChapter(idx));
    elChapterGrid.appendChild(card);
  });
}

function resizeLabCanvas() {
  const host = labCanvas.parentElement;
  const rect = host.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  labCanvas.width = Math.round(rect.width * dpr);
  labCanvas.height = Math.round(rect.height * dpr);
  labCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabMaze();
}

function drawLabMaze() {
  if (!labMaze) return;
  const host = labCanvas.parentElement;
  const rect = host.getBoundingClientRect();
  const Wpx = rect.width;
  const Hpx = rect.height;
  labCtx.clearRect(0, 0, Wpx, Hpx);

  const { width, height, cells, start, exit, path, gates, secrets } = labMaze;
  const pad = 20;
  const cell = Math.floor(Math.min((Wpx - pad * 2) / width, (Hpx - pad * 2) / height));
  const ox = Math.round((Wpx - cell * width) / 2);
  const oy = Math.round((Hpx - cell * height) / 2);

  // Sol en pierre sombre
  labCtx.fillStyle = '#18130e';
  labCtx.fillRect(ox, oy, cell * width, cell * height);

  const gateSet = new Set(gates);
  const secretSet = new Set(secrets);
  const showSecrets = elLabShowSecrets.checked;

  // Murs & passages
  labCtx.lineCap = 'square';
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const mask = cells[y * width + x];
      const cx = ox + x * cell;
      const cy = oy + y * cell;

      // Légère texture de dalles
      labCtx.fillStyle = (x + y) % 2 === 0 ? 'rgba(255, 224, 178, 0.03)' : 'rgba(0, 0, 0, 0.08)';
      labCtx.fillRect(cx + 1, cy + 1, cell - 2, cell - 2);

      // Murs Nord & Ouest (et bordures Sud & Est)
      const drawWall = (x1, y1, x2, y2) => {
        labCtx.strokeStyle = '#6c5a44';
        labCtx.lineWidth = Math.max(2, cell * 0.1);
        labCtx.beginPath();
        labCtx.moveTo(x1, y1);
        labCtx.lineTo(x2, y2);
        labCtx.stroke();
      };
      if (!(mask & N)) drawWall(cx, cy, cx + cell, cy);
      if (!(mask & W)) drawWall(cx, cy, cx, cy + cell);
      if (y === height - 1 && !(mask & S)) drawWall(cx, cy + cell, cx + cell, cy + cell);
      if (x === width - 1 && !(mask & E)) drawWall(cx + cell, cy, cx + cell, cy + cell);
    }
  }

  // Chemin optimal animé jusqu'à labStep
  const limit = Math.min(labStep, path.length - 1);
  if (limit >= 1) {
    labCtx.save();
    labCtx.strokeStyle = '#ffb300';
    labCtx.shadowColor = '#ffb300';
    labCtx.shadowBlur = 10;
    labCtx.lineWidth = Math.max(3, cell * 0.22);
    labCtx.lineCap = 'round';
    labCtx.lineJoin = 'round';
    labCtx.beginPath();
    for (let i = 0; i <= limit; i++) {
      const px = ox + path[i].x * cell + cell / 2;
      const py = oy + path[i].y * cell + cell / 2;
      if (i === 0) labCtx.moveTo(px, py);
      else labCtx.lineTo(px, py);
    }
    labCtx.stroke();
    labCtx.restore();
  }

  // Grilles obligatoires & passages secrets
  const drawEdgeMarker = (x1, y1, x2, y2, color) => {
    const mx = ox + ((x1 + x2 + 1) * cell) / 2;
    const my = oy + ((y1 + y2 + 1) * cell) / 2;
    const horizontal = y1 !== y2;
    labCtx.save();
    labCtx.strokeStyle = color;
    labCtx.shadowColor = color;
    labCtx.shadowBlur = 8;
    labCtx.lineWidth = Math.max(3, cell * 0.16);
    labCtx.beginPath();
    if (horizontal) {
      labCtx.moveTo(mx - cell * 0.34, my);
      labCtx.lineTo(mx + cell * 0.34, my);
    } else {
      labCtx.moveTo(mx, my - cell * 0.34);
      labCtx.lineTo(mx, my + cell * 0.34);
    }
    labCtx.stroke();
    labCtx.restore();
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x + 1 < width) {
        const k = edgeKey(x, y, x + 1, y);
        if (gateSet.has(k)) drawEdgeMarker(x, y, x + 1, y, '#ff4d6d');
        else if (showSecrets && secretSet.has(k)) drawEdgeMarker(x, y, x + 1, y, '#c084fc');
      }
      if (y + 1 < height) {
        const k = edgeKey(x, y, x, y + 1);
        if (gateSet.has(k)) drawEdgeMarker(x, y, x, y + 1, '#ff4d6d');
        else if (showSecrets && secretSet.has(k)) drawEdgeMarker(x, y, x, y + 1, '#c084fc');
      }
    }
  }

  // Départ & Sortie
  const drawMarker = (pt, color, label) => {
    const cx = ox + pt.x * cell + cell / 2;
    const cy = oy + pt.y * cell + cell / 2;
    labCtx.save();
    labCtx.fillStyle = color;
    labCtx.shadowColor = color;
    labCtx.shadowBlur = 10;
    labCtx.beginPath();
    labCtx.arc(cx, cy, Math.max(6, cell * 0.28), 0, Math.PI * 2);
    labCtx.fill();
    labCtx.shadowBlur = 0;
    labCtx.fillStyle = '#060911';
    labCtx.font = `800 ${Math.max(9, Math.round(cell * 0.32))}px monospace`;
    labCtx.textAlign = 'center';
    labCtx.textBaseline = 'middle';
    labCtx.fillText(label, cx, cy + 1);
    labCtx.restore();
  };
  drawMarker(start, '#54e08a', 'D');
  drawMarker(exit, '#00e5ff', 'S');

  // Position actuelle de l'explorateur
  const cur = path[limit];
  if (cur) {
    const cx = ox + cur.x * cell + cell / 2;
    const cy = oy + cur.y * cell + cell / 2;
    labCtx.save();
    labCtx.fillStyle = '#fff5cc';
    labCtx.shadowColor = '#ffb300';
    labCtx.shadowBlur = 14;
    labCtx.beginPath();
    labCtx.arc(cx, cy, Math.max(5, cell * 0.2), 0, Math.PI * 2);
    labCtx.fill();
    labCtx.restore();
  }
}

function stopLabPlay() {
  labPlaying = false;
  if (labTimer) {
    clearTimeout(labTimer);
    labTimer = null;
  }
  elLabPlay.textContent = '▶ Parcourir';
}

function stepLabPlay() {
  if (!labPlaying || !labMaze) return;
  if (labStep >= labMaze.path.length - 1) {
    stopLabPlay();
    return;
  }
  labTimer = setTimeout(() => {
    labStep++;
    elLabScrubber.value = String(labStep);
    drawLabMaze();
    stepLabPlay();
  }, 210);
}

function selectChapter(idx) {
  stopLabPlay();
  labIdx = idx;
  const ch = CHAPTERS[idx];
  const rng = mulberry32(ch.seed);
  labMaze = generateMaze(ch.width, ch.height, rng, {
    gateCount: ch.gateCount,
    secretCount: ch.secretCount,
  });
  labStep = labMaze.path.length - 1;

  elLabBadge.textContent = `CHAPITRE ${idx + 1}`;
  elLabTitle.textContent = ch.name;
  elLabSize.textContent = `${ch.width} × ${ch.height}`;
  elLabGates.textContent = `${ch.gateCount} grilles`;
  elLabSecrets.textContent = `${ch.secretCount} secret${ch.secretCount > 1 ? 's' : ''}`;
  elLabVision.textContent = ch.vision ? `Torche : ${ch.vision} cases` : 'Vision complète';
  elLabScrubber.max = String(labMaze.path.length - 1);
  elLabScrubber.value = String(labStep);

  renderChapterTabs();
  resizeLabCanvas();
}

elLabPlay.addEventListener('click', () => {
  if (labPlaying) {
    stopLabPlay();
  } else {
    if (labStep >= labMaze.path.length - 1) {
      labStep = 0;
      elLabScrubber.value = '0';
      drawLabMaze();
    }
    labPlaying = true;
    elLabPlay.textContent = '⏸ Pause';
    stepLabPlay();
  }
});
document.getElementById('lab-reset').addEventListener('click', () => { stopLabPlay(); labStep = 0; elLabScrubber.value = '0'; drawLabMaze(); });
document.getElementById('lab-prev').addEventListener('click', () => { stopLabPlay(); labStep = Math.max(0, labStep - 1); elLabScrubber.value = String(labStep); drawLabMaze(); });
document.getElementById('lab-next').addEventListener('click', () => { stopLabPlay(); labStep = Math.min(labMaze.path.length - 1, labStep + 1); elLabScrubber.value = String(labStep); drawLabMaze(); });
document.getElementById('lab-end').addEventListener('click', () => { stopLabPlay(); labStep = labMaze.path.length - 1; elLabScrubber.value = String(labStep); drawLabMaze(); });
elLabScrubber.addEventListener('input', () => { stopLabPlay(); labStep = Number(elLabScrubber.value); drawLabMaze(); });
elLabShowSecrets.addEventListener('change', drawLabMaze);
window.addEventListener('resize', resizeLabCanvas);

// =============================================================================
// 3. ENCYCLOPÉDIE DES ÉNIGMES (ANTI-SPOILER)
// =============================================================================

const elRiddleSearch = document.getElementById('riddle-search');
const elRiddleCats = document.getElementById('riddle-cats');
const elRiddleCount = document.getElementById('riddle-count');
const elRiddleGrid = document.getElementById('riddle-grid');
const elRevealAll = document.getElementById('riddle-reveal-all');

let activeCat = 'all';
let revealAll = false;
const revealedIds = new Set();

function renderRiddleCats() {
  elRiddleCats.innerHTML = '';
  Object.entries(CAT_LABELS).forEach(([key, label]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-pill' + (key === activeCat ? ' active' : '');
    btn.style.setProperty('--pill-accent', '#ffb300');
    btn.textContent = label;
    btn.addEventListener('click', () => {
      activeCat = key;
      renderRiddleCats();
      renderRiddles();
    });
    elRiddleCats.appendChild(btn);
  });
}

function renderRiddles() {
  const q = elRiddleSearch.value.trim().toLowerCase();
  const filtered = QUESTIONS.filter((item) => {
    if (activeCat !== 'all' && item.category !== activeCat) return false;
    if (!q) return true;
    return item.prompt.toLowerCase().includes(q) || item.choices[item.answer].toLowerCase().includes(q);
  });

  elRiddleCount.textContent = `${filtered.length} énigme${filtered.length > 1 ? 's' : ''} affichée${filtered.length > 1 ? 's' : ''} sur ${QUESTIONS.length}`;
  elRiddleGrid.innerHTML = '';

  filtered.forEach((item) => {
    const card = document.createElement('article');
    card.className = 'riddle-card';

    const meta = document.createElement('div');
    meta.className = 'riddle-meta';
    meta.innerHTML = `<span>${CAT_LABELS[item.category] || item.category}</span><span>${'★'.repeat(item.difficulty)}</span>`;

    const prompt = document.createElement('p');
    prompt.className = 'riddle-prompt';
    prompt.textContent = item.prompt;

    card.append(meta, prompt);

    const isShown = revealAll || revealedIds.has(item.id);
    if (isShown) {
      const ans = document.createElement('div');
      ans.className = 'riddle-answer';
      ans.textContent = `✓ ${item.choices[item.answer]}`;
      card.appendChild(ans);
    } else {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'riddle-spoiler-btn';
      btn.textContent = 'Révéler la réponse';
      btn.addEventListener('click', () => {
        revealedIds.add(item.id);
        renderRiddles();
      });
      card.appendChild(btn);
    }
    elRiddleGrid.appendChild(card);
  });
}

elRiddleSearch.addEventListener('input', renderRiddles);
elRevealAll.addEventListener('click', () => {
  revealAll = !revealAll;
  elRevealAll.textContent = revealAll ? 'Tout masquer' : 'Tout révéler';
  renderRiddles();
});

// =============================================================================
// 4. PARTAGE PAR URL (#secteur-niveau / #labyrinthe-chapitre), RACCOURCIS & OS
// =============================================================================

function copyShareUrl(hash, btn) {
  const url = `${window.location.origin}${window.location.pathname}#${hash}`;
  window.history.replaceState(null, '', `#${hash}`);
  navigator.clipboard?.writeText(url).then(() => {
    const old = btn.textContent;
    btn.textContent = '✓ Lien copié !';
    setTimeout(() => { btn.textContent = old; }, 1800);
  });
}

document.getElementById('soko-share-btn')?.addEventListener('click', (e) => {
  const world = BUILTIN_WORLDS[currentWorldIdx];
  copyShareUrl(`${world.id}-${currentLevelIdx + 1}`, e.currentTarget);
});

document.getElementById('lab-share-btn')?.addEventListener('click', (e) => {
  const ch = CHAPTERS[labIdx];
  copyShareUrl(`labyrinthe-${ch.id}`, e.currentTarget);
});

function applyHashRoute() {
  const raw = window.location.hash.replace(/^#/, '').trim().toLowerCase();
  if (!raw) return;

  if (raw.startsWith('labyrinthe-')) {
    const chId = raw.slice('labyrinthe-'.length);
    const cIdx = CHAPTERS.findIndex((c) => c.id === chId);
    if (cIdx >= 0) {
      selectChapter(cIdx);
      document.getElementById('lab-player-shell')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }

  const m = raw.match(/^([a-z]+)-(\d+)$/);
  if (m) {
    const wIdx = BUILTIN_WORLDS.findIndex((w) => w.id === m[1]);
    const lIdx = Number(m[2]) - 1;
    if (wIdx >= 0 && lIdx >= 0 && lIdx < BUILTIN_WORLDS[wIdx].levels.length) {
      selectLevel(wIdx, lIdx);
      elPlayerShell?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

window.addEventListener('hashchange', applyHashRoute);

// Raccourcis clavier pour le lecteur (Espace = lecture/pause, ←/→ = pas-à-pas)
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (playing) stopPlayback();
    else startPlayback();
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    stopPlayback();
    goToStep(stepIdx + 1, true);
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    stopPlayback();
    goToStep(stepIdx - 1, false);
  }
});

// Détection automatique de l'OS pour mettre en avant le bon téléchargement
function detectAndHighlightOS() {
  const ua = (navigator.userAgent || '').toLowerCase();
  const plat = (navigator.platform || '').toLowerCase();
  let os = null;
  let label = null;
  if (plat.includes('mac') || ua.includes('mac os')) {
    os = 'macos';
    label = 'macOS';
  } else if (plat.includes('win') || ua.includes('windows')) {
    os = 'windows';
    label = 'Windows';
  } else if (plat.includes('linux') || ua.includes('linux')) {
    os = 'linux';
    label = 'Linux';
  }
  if (!os) return;

  const heroBtn = document.getElementById('hero-dl-btn');
  if (heroBtn) {
    heroBtn.textContent = `⬇ Télécharger pour ${label}`;
  }
  const card = document.querySelector(`.dl-card[data-os="${os}"]`);
  if (card) {
    card.classList.add('recommended');
    const badge = card.querySelector('.dl-rec');
    if (badge) badge.hidden = false;
  }
}

// =============================================================================
// INITIALISATION
// =============================================================================

selectLevel(0, 0);
selectChapter(0);
renderRiddleCats();
renderRiddles();
detectAndHighlightOS();
applyHashRoute();
