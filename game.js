// Labyrinth of Hallucinations — Act II, with hazards and an unreliable guide.
const WIDTH = 1280;
const HEIGHT = 720;
const PLAYER_WIDTH = 30;
const PLAYER_HEIGHT = 40;
const GRAVITY = 0.5;
const MOVE_SPEED = 5;
const JUMP_VELOCITY = -12;
const SEGMENT_WIDTH = 800;
const TOTAL_SEGMENTS = 12;
const LEVEL_START_X = 70;
const PLATFORM_MIN_ELEVATION = 50;
const PLATFORM_MAX_ELEVATION = 140;
const PLATFORM_MIN_GAP = 10;
const PLATFORM_MAX_GAP = 100;
const WIDE_GAP_THRESHOLD = 60;
const CAMERA_PLAYER_X = 360;
const INITIAL_HINT_DELAY = 500;
const ACT2_MESSAGE_DURATION = 3000;
const ACT3_MESSAGE_DURATION = 3000;
const ACT3_LIE_CHANCE = 0.70;
const CRUMBLE_DURATION = 1000;
const MOVE_PLATFORM_RANGE = 100;
const FAKE_CHANCE = 0.30;
const SPIKE_CHANCE = 0.40;
const LIE_CHANCE = 0.30;
const HEIGHT_STEPS = [-80, -55, -30, 30, 55, 80];
const SPIKE_WIDTH = 24;
const SPIKE_HEIGHT = 22;

const canvas = document.querySelector('#game');
const ctx = canvas.getContext('2d');
const keys = new Set();
let platforms = [];
let nextPlatformId = 1;
let player;
let currentPlatform = null;
let lastLandingPlatformId = null;
let guideHint = '';
let initialHintElapsed = 0;
let initialHintPending = true;
let cameraX = 0;
let lastGeneratedX = 0;
let segmentCount = 0;
let segmentsPassed = 0;
let coreSegment = null;
let victory = false;
let gameOver = false;
let previousTime = 0;
let act2MessageStarted = false;
let act2MessageElapsed = 0;
let act3MessageStarted = false;
let act3MessageElapsed = 0;
let gameElapsed = 0;

function resizeCanvas() {
  const scale = Math.min(window.innerWidth / WIDTH, window.innerHeight / HEIGHT);
  canvas.style.width = Math.floor(WIDTH * scale) + 'px';
  canvas.style.height = Math.floor(HEIGHT * scale) + 'px';
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function makeSpikes(x, width) {
  const spikes = [];
  const count = randomInt(1, Math.min(3, Math.max(1, Math.floor(width / 36))));
  const spacing = width / (count + 1);
  for (let i = 0; i < count; i++) {
    spikes.push({ x: x + spacing * (i + 1) - SPIKE_WIDTH / 2, width: SPIKE_WIDTH, height: SPIKE_HEIGHT });
  }
  return spikes;
}

function addPlatform(x, width, elevation, fake = false, rollHazards = true, type = 'normal') {
  const platform = {
    id: nextPlatformId++,
    x, baseX: x, previousX: x, y: HEIGHT - elevation, width, height: 18,
    fake, type, spikes: [], timedSpikes: [], crumbleRemaining: null,
    moveDirection: Math.random() < 0.5 ? -1 : 1, moveSpeed: 1.2
  };
  if (!fake && rollHazards && segmentsPassed >= 2 && Math.random() < SPIKE_CHANCE) {
    platform.spikes = makeSpikes(x, width);
  }
  if (!fake && rollHazards && segmentsPassed >= 5 && Math.random() < 0.30) {
    platform.timedSpikes = makeSpikes(x, width);
  }
  platforms.push(platform);
  return platform;
}

function platformReachable(from, to) {
  const elevationChange = (HEIGHT - to.y) - (HEIGHT - from.y);
  if (elevationChange > 144) return false;
  // The descending root of the jump trajectory; a lower target extends airtime.
  const flightFrames = 24 + 2 * Math.sqrt(144 - elevationChange);
  const horizontalGap = to.x - (from.x + from.width);
  return horizontalGap <= MOVE_SPEED * flightFrames;
}

// Find a route from the previous segment's safe endpoint to this segment's
// safe endpoint. If the random spikes block every route, remove spikes from
// the least-hazardous reachable route before the segment becomes playable.
function ensureSafePath(previousSafe, realPlatforms) {
  const nodes = [previousSafe, ...realPlatforms];
  const costs = Array(nodes.length).fill(Infinity);
  const parents = Array(nodes.length).fill(-1);
  costs[0] = 0;

  for (let to = 1; to < nodes.length; to++) {
    const landingCost = nodes[to].spikes.length || nodes[to].timedSpikes.length || nodes[to].type === 'crumbling' ? 1 : 0;
    for (let from = 0; from < to; from++) {
      if (costs[from] === Infinity || !platformReachable(nodes[from], nodes[to])) continue;
      const total = costs[from] + landingCost;
      if (total < costs[to]) {
        costs[to] = total;
        parents[to] = from;
      }
    }
  }

  // Adjacent real platforms are generated within jump range. This fallback
  // keeps a safe route even if future tuning makes the graph more restrictive.
  if (costs[nodes.length - 1] === Infinity) {
    for (const platform of realPlatforms) {
      platform.spikes = [];
      platform.timedSpikes = [];
      if (platform.type === 'crumbling') platform.type = 'normal';
    }
    return;
  }

  const safeRoute = [];
  for (let at = nodes.length - 1; at > 0; at = parents[at]) safeRoute.push(nodes[at]);
  for (const platform of safeRoute) {
    platform.spikes = [];
    platform.timedSpikes = [];
    if (platform.type === 'crumbling') platform.type = 'normal';
  }
}

function generateSegment() {
  // The final segment is a continuous, hazard-free approach to the system core.
  if (segmentCount >= TOTAL_SEGMENTS - 1) {
    const previous = platforms.find(platform => !platform.fake && platform.baseX + platform.width === lastGeneratedX)
      || [...platforms].reverse().find(platform => !platform.fake);
    const width = 1200;
    const elevation = previous ? HEIGHT - previous.y : 90;
    const x = lastGeneratedX;
    const platform = addPlatform(x, width, elevation, false, false, 'core');
    platform.spikes = [];
    platform.timedSpikes = [];
    coreSegment = { x, width, platform, xCenter: x + width - 70, yCenter: platform.y - 58, radius: 40 };
    lastGeneratedX = x + width;
    segmentCount++;
    return;
  }

  // Real path platforms span exactly 800px, with a 10–100px gap before each.
  const count = randomInt(4, 5);
  const gaps = Array.from({ length: count }, () => randomInt(PLATFORM_MIN_GAP, PLATFORM_MAX_GAP));
  const segmentEnd = lastGeneratedX + SEGMENT_WIDTH;
  const types = Array.from({ length: count }, () => {
    if (segmentsPassed < 5) return 'normal';
    const roll = Math.random();
    if (roll < 0.20) return 'moving';
    if (roll < 0.40) return 'crumbling';
    if (roll < 0.60) return 'small';
    return 'normal';
  });
  // Keep enough width in the segment for a traversable route if every roll is small.
  if (types.every(type => type === 'small')) types[count - 1] = 'normal';
  const gapTotal = gaps.reduce((sum, gap) => sum + gap, 0);
  const smallCount = types.filter(type => type === 'small').length;
  const flexibleWidth = (SEGMENT_WIDTH - gapTotal - smallCount * 40) / (count - smallCount);
  const widths = types.map(type => type === 'small' ? 40 : flexibleWidth);
  let x = lastGeneratedX;
  const previous = platforms.find(platform => !platform.fake && platform.baseX + platform.width === lastGeneratedX)
    || [...platforms].reverse().find(platform => !platform.fake);
  let elevation = HEIGHT - previous.y;
  const gapInfo = [];
  const realPlatforms = [];

  for (let i = 0; i < count; i++) {
    const possibleHeights = HEIGHT_STEPS
      .map(change => elevation + change)
      .filter(height => height >= PLATFORM_MIN_ELEVATION && height <= PLATFORM_MAX_ELEVATION);
    elevation = possibleHeights[randomInt(0, possibleHeights.length - 1)];
    const gapStart = x;
    x += gaps[i];
    gapInfo.push({ x: gapStart, gap: gaps[i], elevation });
    const width = i === count - 1 ? segmentEnd - x : widths[i];
    realPlatforms.push(addPlatform(x, width, elevation, false, true, types[i]));
    x += width;
  }

  // Fake platforms sit inside/near a path gap and below the real route. They
  // never participate in collisions, so ignoring them leaves the safe route intact.
  if (segmentsPassed >= 2 && Math.random() < FAKE_CHANCE) {
    const gap = gapInfo[randomInt(0, gapInfo.length - 1)];
    const fakeWidth = Math.min(100, Math.max(58, gap.gap + 32));
    const fakeX = gap.x + gap.gap / 2 - fakeWidth / 2;
    const fakeElevation = Math.max(PLATFORM_MIN_ELEVATION, gap.elevation - randomInt(15, 30));
    addPlatform(fakeX, fakeWidth, fakeElevation, true, false);
  }

  // Verify a route composed exclusively of real, spike-free platforms.
  ensureSafePath(previous, realPlatforms);
  lastGeneratedX = segmentEnd;
  segmentCount++;
}

function nextPlatform() {
  const currentRight = currentPlatform
    ? currentPlatform.x + currentPlatform.width
    : player.x + PLAYER_WIDTH;
  return platforms
    .filter(platform => platform !== currentPlatform && platform.x + platform.width > currentRight)
    .sort((a, b) => Math.max(0, a.x - currentRight) - Math.max(0, b.x - currentRight))[0] || null;
}

function isRedemptionPhase() {
  return segmentsPassed >= TOTAL_SEGMENTS - 3 && segmentsPassed < TOTAL_SEGMENTS - 1;
}

function updateGuideHint() {
  if (isRedemptionPhase()) {
    const redemptionHints = ['Almost there...', 'The core is ahead.', "I'm sorry for the lies..."];
    guideHint = redemptionHints[randomInt(0, redemptionHints.length - 1)];
    return;
  }
  // The guide only inspects the single closest platform beyond the one the
  // player most recently landed on. It never searches farther down the path.
  const next = nextPlatform();
  if (!currentPlatform || !next) {
    guideHint = 'Move right';
    return;
  }

  const act = segmentsPassed < 2 ? 1 : segmentsPassed < 5 ? 2 : 3;
  const lieChance = act === 1 ? 0 : act === 2 ? 0.3 : 0.7;
  const shouldLie = Math.random() < lieChance;
  const isHazardous = next.fake || next.spikes.length > 0;
  if (isHazardous) {
    if (shouldLie) {
      guideHint = next.fake
        ? 'Land on this flickering platform — it will hold you!'
        : 'Jump here, it is safe!';
    } else {
      guideHint = next.fake ? 'That platform is fake!' : 'Careful, spikes!';
    }
    return;
  }

  if (next.timedSpikes.length) {
    const active = timedSpikesAreOn();
    if (shouldLie) {
      guideHint = active ? 'It is safe to land!' : 'Wait, spikes!';
    } else {
      guideHint = active ? 'Careful, spikes!' : 'Jump now, it is safe!';
    }
    return;
  }

  if (next.type === 'crumbling') {
    guideHint = shouldLie
      ? 'This platform will never crumble!'
      : 'Careful, it crumbles after one second!';
    return;
  }

  if (next.type === 'moving') {
    const currentVelocity = currentPlatform.type === 'moving'
      ? currentPlatform.moveDirection * currentPlatform.moveSpeed
      : 0;
    const relativeVelocity = next.moveDirection * next.moveSpeed - currentVelocity;
    const movingAway = relativeVelocity > 0;
    if (shouldLie) {
      guideHint = movingAway ? 'Jump now!' : 'Wait, it is moving away!';
    } else {
      guideHint = movingAway ? 'Wait, it is moving away.' : 'It is moving toward you.';
    }
    return;
  }

  const gap = Math.max(0, next.x - (currentPlatform.x + currentPlatform.width));
  const isLongJump = gap >= WIDE_GAP_THRESHOLD;
  const heightChange = (HEIGHT - next.y) - (HEIGHT - currentPlatform.y);
  const trueDistance = isLongJump ? 'Long jump!' : 'Short jump.';
  let trueHeight = '';
  if (heightChange > 0) trueHeight = 'Jump up!';
  else if (heightChange < 0) trueHeight = 'Drop down.';
  const truthfulParts = [trueHeight, trueDistance].filter(Boolean);

  // Safe platforms may receive a false jump instruction, but never a false
  // hazard claim. Only distance or vertical direction can be inverted.
  if (!shouldLie) {
    guideHint = truthfulParts.join(' ');
    return;
  }

  const lieType = randomInt(0, 1);
  if (lieType === 0) {
    const falseDistance = isLongJump ? 'Short jump.' : 'Long jump!';
    guideHint = [trueHeight, falseDistance].filter(Boolean).join(' ');
  } else {
    const falseHeight = heightChange > 0
      ? 'Drop down.'
      : heightChange < 0
        ? 'Jump up!'
        : (Math.random() < 0.5 ? 'Jump up!' : 'Drop down.');
    guideHint = [falseHeight, trueDistance].filter(Boolean).join(' ');
  }
}

function resetGame() {
  platforms = [];
  nextPlatformId = 1;
  lastLandingPlatformId = null;
  initialHintElapsed = 0;
  initialHintPending = true;
  guideHint = '';
  coreSegment = null;
  victory = false;
  keys.clear();
  const start = addPlatform(-100, 420, 90, false, false);
  lastGeneratedX = 320;
  segmentCount = 0;
  segmentsPassed = 0;
  player = {
    x: 70,
    y: HEIGHT - 90 - PLAYER_HEIGHT,
    vx: 0,
    vy: 0,
    grounded: true
  };
  currentPlatform = start;
  cameraX = 0;
  gameOver = false;
  gameElapsed = 0;
  act2MessageStarted = false;
  act2MessageElapsed = 0;
  act3MessageStarted = false;
  act3MessageElapsed = 0;
  while (lastGeneratedX < 1900) generateSegment();
}
resetGame();

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y;
}

function movePlayer() {
  const left = keys.has('ArrowLeft') || keys.has('KeyA');
  const right = keys.has('ArrowRight') || keys.has('KeyD');
  player.vx = (right ? MOVE_SPEED : 0) - (left ? MOVE_SPEED : 0);

  // Real platforms stop the player on their sides.
  player.x += player.vx;
  for (const platform of platforms) {
    if (platform.fake || !overlaps(player, platform)) continue;
    if (player.vx > 0) player.x = platform.x - PLAYER_WIDTH;
    else if (player.vx < 0) player.x = platform.x + platform.width;
  }

  const oldY = player.y;
  player.vy += GRAVITY;
  player.y += player.vy;
  player.grounded = false;
  const oldBottom = oldY + PLAYER_HEIGHT;
  const newBottom = player.y + PLAYER_HEIGHT;

  // Landing on a fake removes it instantly without stopping the fall.
  const fakeLandings = platforms.filter(platform => platform.fake && player.vy >= 0 &&
    player.x < platform.x + platform.width && player.x + PLAYER_WIDTH > platform.x &&
    oldBottom <= platform.y && newBottom >= platform.y);
  if (fakeLandings.length) {
    const fallenThrough = new Set(fakeLandings);
    platforms = platforms.filter(platform => !fallenThrough.has(platform));
  }

  let landedOn = null;
  for (const platform of platforms) {
    if (platform.fake) continue;
    const horizontalOverlap = player.x < platform.x + platform.width &&
      player.x + PLAYER_WIDTH > platform.x;
    if (!horizontalOverlap) continue;
    if (player.vy >= 0 && oldBottom <= platform.y && player.y + PLAYER_HEIGHT >= platform.y) {
      player.y = platform.y - PLAYER_HEIGHT;
      player.vy = 0;
      player.grounded = true;
      landedOn = platform;
    } else if (player.vy < 0 && oldY >= platform.y + platform.height &&
      player.y <= platform.y + platform.height) {
      player.y = platform.y + platform.height;
      player.vy = 0;
    }
  }
  return landedOn;
}

function timedSpikesAreOn() {
  return Math.floor(gameElapsed / 1000) % 2 === 0;
}

function updatePlatformStates(delta) {
  gameElapsed += delta;
  const expired = new Set();
  for (const platform of platforms) {
    if (platform.type === 'moving') {
      const oldX = platform.x;
      platform.previousX = oldX;
      const limit = MOVE_PLATFORM_RANGE / 2;
      platform.x += platform.moveDirection * platform.moveSpeed * (delta / (1000 / 60));
      if (platform.x > platform.baseX + limit) {
        platform.x = platform.baseX + limit;
        platform.moveDirection = -1;
      } else if (platform.x < platform.baseX - limit) {
        platform.x = platform.baseX - limit;
        platform.moveDirection = 1;
      }
      const dx = platform.x - oldX;
      for (const spike of [...platform.spikes, ...platform.timedSpikes]) spike.x += dx;
      if (player.grounded && currentPlatform === platform) player.x += dx;
    } else {
      platform.previousX = platform.x;
    }
    if (platform.crumbleRemaining !== null) {
      platform.crumbleRemaining -= delta;
      if (platform.crumbleRemaining <= 0) expired.add(platform);
    }
  }
  if (expired.size) {
    platforms = platforms.filter(platform => !expired.has(platform));
    if (expired.has(currentPlatform)) currentPlatform = null;
  }
}

function pointInTriangle(px, py, a, b, c) {
  const sign = (p1, p2, p3) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const point = { x: px, y: py };
  const d1 = sign(point, a, b);
  const d2 = sign(point, b, c);
  const d3 = sign(point, c, a);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

function playerTouchesSpikes() {
  const corners = [
    { x: player.x, y: player.y },
    { x: player.x + PLAYER_WIDTH, y: player.y },
    { x: player.x, y: player.y + PLAYER_HEIGHT },
    { x: player.x + PLAYER_WIDTH, y: player.y + PLAYER_HEIGHT }
  ];
  for (const platform of platforms) {
    if (platform.fake) continue;
    const activeSpikes = timedSpikesAreOn()
      ? [...platform.spikes, ...platform.timedSpikes]
      : platform.spikes;
    for (const spike of activeSpikes) {
      const a = { x: spike.x, y: platform.y };
      const b = { x: spike.x + spike.width / 2, y: platform.y - spike.height };
      const c = { x: spike.x + spike.width, y: platform.y };
      const rectOverlaps = player.x < c.x && player.x + PLAYER_WIDTH > a.x &&
        player.y < b.y && player.y + PLAYER_HEIGHT > platform.y - 0.5;
      if (!rectOverlaps) continue;
      if (corners.some(point => pointInTriangle(point.x, point.y, a, b, c)) ||
          (b.x >= player.x && b.x <= player.x + PLAYER_WIDTH && b.y >= player.y && b.y <= player.y + PLAYER_HEIGHT) ||
          (a.x >= player.x && a.x <= player.x + PLAYER_WIDTH && a.y >= player.y && a.y <= player.y + PLAYER_HEIGHT) ||
          (c.x >= player.x && c.x <= player.x + PLAYER_WIDTH && c.y >= player.y && c.y <= player.y + PLAYER_HEIGHT)) return true;
      // A descending player's feet intersect the triangle's sloped face.
      const bottom = player.y + PLAYER_HEIGHT;
      if (bottom >= b.y && bottom <= platform.y && player.x + PLAYER_WIDTH > a.x && player.x < c.x) return true;
    }
  }
  return false;
}

function maintainWorld() {
  while (!coreSegment && lastGeneratedX < cameraX + WIDTH + SEGMENT_WIDTH) generateSegment();
  const cutoff = cameraX - WIDTH;
  platforms = platforms.filter(platform => platform.x + platform.width >= cutoff);
}

function transitionMessageActive() {
  return (act2MessageStarted && act2MessageElapsed < ACT2_MESSAGE_DURATION) ||
    (act3MessageStarted && act3MessageElapsed < ACT3_MESSAGE_DURATION);
}

function update(delta) {
  if (gameOver || victory) return;
  updatePlatformStates(delta);
  const landedOn = movePlayer();
  if (playerTouchesSpikes()) {
    gameOver = true;
    return;
  }
  if (landedOn && landedOn !== currentPlatform) {
    currentPlatform = landedOn;
    if (landedOn.type === 'crumbling' && landedOn.crumbleRemaining === null) {
      landedOn.crumbleRemaining = CRUMBLE_DURATION;
    }
  }
  // Count full 800px stretches of player progress; hazards are not rolled
  // until the player has moved at least two complete segments from the start.
  const previousSegmentsPassed = segmentsPassed;
  segmentsPassed = Math.max(segmentsPassed, Math.floor((player.x - LEVEL_START_X) / SEGMENT_WIDTH));
  if (!act2MessageStarted && previousSegmentsPassed < 2 && segmentsPassed >= 2) {
    act2MessageStarted = true;
    act2MessageElapsed = 0;
  }
  if (!act3MessageStarted && previousSegmentsPassed < 5 && segmentsPassed >= 5) {
    act3MessageStarted = true;
    act3MessageElapsed = 0;
  }
  if (act3MessageStarted && act3MessageElapsed < ACT3_MESSAGE_DURATION) {
    act3MessageElapsed = Math.min(ACT3_MESSAGE_DURATION, act3MessageElapsed + delta);
  }
  if (act2MessageStarted && act2MessageElapsed < ACT2_MESSAGE_DURATION) {
    act2MessageElapsed = Math.min(ACT2_MESSAGE_DURATION, act2MessageElapsed + delta);
  }
  if (landedOn && landedOn.id !== lastLandingPlatformId) {
    lastLandingPlatformId = landedOn.id;
    if (!transitionMessageActive()) {
      updateGuideHint();
      initialHintPending = false;
    }
  }
  initialHintElapsed += delta;
  if (initialHintPending && initialHintElapsed >= INITIAL_HINT_DELAY && player.grounded && currentPlatform && !transitionMessageActive()) {
    updateGuideHint();
    lastLandingPlatformId = currentPlatform.id;
    initialHintPending = false;
  }
  cameraX = Math.max(0, player.x - CAMERA_PLAYER_X);
  if (coreSegment) {
    const closestX = Math.max(player.x, Math.min(coreSegment.xCenter, player.x + PLAYER_WIDTH));
    const closestY = Math.max(player.y, Math.min(coreSegment.yCenter, player.y + PLAYER_HEIGHT));
    const dx = closestX - coreSegment.xCenter;
    const dy = closestY - coreSegment.yCenter;
    if (dx * dx + dy * dy <= coreSegment.radius * coreSegment.radius) {
      victory = true;
      return;
    }
  }
  maintainWorld();
  if (player.y > HEIGHT + 100) {
    gameOver = true;
    return;
  }
}

function drawBackground() {
  const gradient = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  gradient.addColorStop(0, '#0A0E27');
  gradient.addColorStop(1, '#000000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (coreSegment) {
    const left = coreSegment.x - cameraX;
    const right = left + coreSegment.width;
    const coreGradient = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    coreGradient.addColorStop(0, '#1A1E3A');
    coreGradient.addColorStop(1, '#0A0E27');
    ctx.fillStyle = coreGradient;
    ctx.fillRect(Math.max(0, left), 0, Math.min(WIDTH, right) - Math.max(0, left), HEIGHT);
  }
}

function drawCore(now) {
  if (!coreSegment) return;
  const x = coreSegment.xCenter - cameraX;
  const y = coreSegment.yCenter;
  const pulse = 1 + Math.sin(now * 0.004) * 0.08;
  ctx.save();
  const glow = ctx.createRadialGradient(x, y, 8, x, y, 82 * pulse);
  glow.addColorStop(0, 'rgba(0,255,255,0.36)');
  glow.addColorStop(0.48, 'rgba(0,255,255,0.13)');
  glow.addColorStop(1, 'rgba(0,255,255,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, 82 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, coreSegment.radius * pulse, 0, Math.PI * 2);
  ctx.fillStyle = '#00FFFF';
  ctx.shadowColor = '#00FFFF';
  ctx.shadowBlur = 28;
  ctx.fill();
  ctx.restore();
}

function drawPlatform(platform, now) {
  const x = platform.x - cameraX;
  const fill = platform.type === 'moving' ? '#5A8FBF'
    : platform.type === 'crumbling' ? '#6A9FCF' : '#4A6FA5';

  if (platform.type === 'moving' && Math.abs(platform.x - platform.previousX) > 0.1) {
    ctx.save();
    ctx.globalAlpha = 0.24;
    ctx.beginPath();
    ctx.roundRect(platform.previousX - cameraX, platform.y, platform.width, platform.height, 7);
    ctx.fillStyle = '#5A8FBF';
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  if (platform.fake) ctx.globalAlpha = 0.58 + (Math.sin(now * 0.012) + 1) * 0.14;
  ctx.beginPath();
  ctx.roundRect(x, platform.y, platform.width, platform.height, 7);
  ctx.fillStyle = fill;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (platform.type === 'crumbling') {
    ctx.beginPath();
    ctx.moveTo(x + platform.width * 0.30, platform.y + 2);
    ctx.lineTo(x + platform.width * 0.42, platform.y + 8);
    ctx.lineTo(x + platform.width * 0.36, platform.y + 15);
    ctx.moveTo(x + platform.width * 0.67, platform.y + 2);
    ctx.lineTo(x + platform.width * 0.58, platform.y + 9);
    ctx.lineTo(x + platform.width * 0.72, platform.y + 15);
    ctx.strokeStyle = 'rgba(20,40,60,0.75)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const visibleSpikes = platform.fake ? [] : timedSpikesAreOn()
    ? [...platform.spikes, ...platform.timedSpikes]
    : platform.spikes;
  for (const spike of visibleSpikes) {
    ctx.beginPath();
    ctx.moveTo(spike.x - cameraX, platform.y);
    ctx.lineTo(spike.x + spike.width / 2 - cameraX, platform.y - spike.height);
    ctx.lineTo(spike.x + spike.width - cameraX, platform.y);
    ctx.closePath();
    ctx.fillStyle = '#FF0000';
    ctx.fill();
  }
}

function draw() {
  drawBackground();
  const now = Date.now();
  for (const platform of platforms) {
    const screenX = platform.x - cameraX;
    if (screenX <= WIDTH && screenX + platform.width >= 0) drawPlatform(platform, now);
  }
  drawCore(now);

  const px = player.x - cameraX;
  ctx.fillStyle = '#FF6B35';
  ctx.fillRect(px, player.y, PLAYER_WIDTH, PLAYER_HEIGHT);
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(px + 9, player.y + 13, 4, 0, Math.PI * 2);
  ctx.arc(px + 21, player.y + 13, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '16px monospace';
  const hintWidth = ctx.measureText(guideHint).width + 32;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect((WIDTH - hintWidth) / 2, HEIGHT - 54, hintWidth, 34);
  ctx.fillStyle = isRedemptionPhase() ? '#99CCFF' : '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(guideHint, WIDTH / 2, HEIGHT - 37);

  if (act2MessageStarted && act2MessageElapsed < ACT2_MESSAGE_DURATION && !gameOver) {
    const fadeStart = ACT2_MESSAGE_DURATION - 800;
    const alpha = act2MessageElapsed > fadeStart
      ? (ACT2_MESSAGE_DURATION - act2MessageElapsed) / 800
      : 1;
    const message = 'ACT 2: THE HALLUCINATIONS BEGIN';
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(0,0,0,0.68)';
    ctx.fillRect(250, HEIGHT / 2 - 42, 780, 84);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '28px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(message, WIDTH / 2, HEIGHT / 2);
    ctx.restore();
  }

  if (act3MessageStarted && act3MessageElapsed < ACT3_MESSAGE_DURATION && !gameOver) {
    const fadeStart = ACT3_MESSAGE_DURATION - 800;
    const alpha = act3MessageElapsed > fadeStart
      ? (ACT3_MESSAGE_DURATION - act3MessageElapsed) / 800
      : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(0,0,0,0.68)';
    ctx.fillRect(250, HEIGHT / 2 - 42, 780, 84);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '28px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ACT 3: THE CORE OF LIES', WIDTH / 2, HEIGHT / 2);
    ctx.restore();
  }

  if (victory) {
    ctx.fillStyle = 'rgba(0,0,0,0.8)';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 36px monospace';
    ctx.fillText('CORE REACHED', WIDTH / 2, HEIGHT / 2 - 72);
    ctx.fillStyle = '#CCCCCC';
    ctx.font = '20px monospace';
    ctx.fillText("You have restored the AI's logic.", WIDTH / 2, HEIGHT / 2 - 20);
    ctx.fillStyle = '#99CCFF';
    ctx.font = '18px monospace';
    ctx.fillText('The Voice is silent. The labyrinth fades.', WIDTH / 2, HEIGHT / 2 + 20);
    ctx.fillStyle = '#AAAAAA';
    ctx.font = '16px monospace';
    ctx.fillText('Press Enter to play again', WIDTH / 2, HEIGHT / 2 + 68);
  }

  if (gameOver) {
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '32px monospace';
    ctx.fillText('Game Over', WIDTH / 2, HEIGHT / 2 - 18);
    ctx.fillStyle = '#CCCCCC';
    ctx.font = '18px monospace';
    ctx.fillText('Press Enter to restart', WIDTH / 2, HEIGHT / 2 + 24);
  }
}

function frame(time) {
  const delta = previousTime ? Math.min(50, time - previousTime) : 16.67;
  previousTime = time;
  update(delta);
  draw();
  requestAnimationFrame(frame);
}

window.addEventListener('keydown', event => {
  const key = event.code;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space'].includes(key)) event.preventDefault();
  if (key === 'Enter' && (gameOver || victory)) {
    resetGame();
    return;
  }
  if (!keys.has(key) && ['Space', 'ArrowUp', 'KeyW'].includes(key) && player.grounded && !gameOver && !victory) {
    player.vy = JUMP_VELOCITY;
    player.grounded = false;
  }
  keys.add(key);
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());
requestAnimationFrame(frame);
