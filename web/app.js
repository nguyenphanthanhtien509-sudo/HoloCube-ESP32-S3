const navItems = document.querySelectorAll('.nav-item');
const breadcrumbCurrent = document.querySelector('#breadcrumbCurrent');
const sidebar = document.querySelector('#sidebar');
const sidebarBackdrop = document.querySelector('#sidebarBackdrop');
const menuButton = document.querySelector('#menuButton');
const toast = document.querySelector('#toast');
const sidebarCollapseMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(max-width: 900px)')
  : null;

function isCollapsedSidebarMode() {
  return sidebarCollapseMedia ? sidebarCollapseMedia.matches : window.innerWidth <= 900;
}

let lockedSidebarScrollY = 0;

function setSidebarOpen(open, options = {}) {
  const wasOpen = sidebar.classList.contains('is-open');
  const shouldOpen = Boolean(open) && isCollapsedSidebarMode();
  sidebar.classList.toggle('is-open', shouldOpen);
  if (sidebarBackdrop) {
    sidebarBackdrop.classList.toggle('is-open', shouldOpen);
    sidebarBackdrop.setAttribute('aria-hidden', shouldOpen ? 'false' : 'true');
  }
  if (shouldOpen && !wasOpen) {
    lockedSidebarScrollY = window.scrollY || window.pageYOffset || 0;
    document.documentElement.classList.add('is-sidebar-open');
    document.body.classList.add('is-sidebar-open');
    document.body.style.top = lockedSidebarScrollY ? `-${lockedSidebarScrollY}px` : '0px';
  } else if (!shouldOpen && (wasOpen || document.body.classList.contains('is-sidebar-open'))) {
    const restoreScrollY = lockedSidebarScrollY;
    lockedSidebarScrollY = 0;
    document.documentElement.classList.remove('is-sidebar-open');
    document.body.classList.remove('is-sidebar-open');
    document.body.style.top = '';
    if (restoreScrollY) {
      window.scrollTo(0, restoreScrollY);
    }
  }
  if (menuButton) {
    menuButton.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
  }
  if (!shouldOpen && options.restoreFocus && menuButton && typeof menuButton.focus === 'function') {
    menuButton.focus();
  }
}
const previewStage = document.querySelector('#previewStage');
const overviewView = document.querySelector('#overviewView');
const mediaView = document.querySelector('#mediaView');
const studioView = document.querySelector('#studioView');
const playlistView = document.querySelector('#playlistView');
const networkView = document.querySelector('#networkView');
const previewCustomImage = document.querySelector('#previewCustomImage');
const previewTitle = document.querySelector('#previewTitle');
const dashboardPlaylistBadge = document.querySelector('#dashboardPlaylistBadge');
const resetMediaButton = document.querySelector('#resetMediaButton');
const aquariumButton = document.querySelector('#aquariumButton');
let toastTimer;

const connectionBanner = document.querySelector('#connectionBanner');
const connectionBannerTitle = document.querySelector('#connectionBannerTitle');
const connectionBannerMsg = document.querySelector('#connectionBannerMsg');
const connectionRetryBtn = document.querySelector('#connectionRetryBtn');
const liveIndicator = document.querySelector('#liveIndicator');
const liveDot = document.querySelector('#liveDot');
const liveModeLabel = document.querySelector('#liveModeLabel');
const apStateDot = document.querySelector('#apStateDot');
const footerModeStatus = document.querySelector('#footerModeStatus');
const perfSparkline = document.querySelector('#perfSparkline');
const fpsHistory = [];

let lastTransportSig = '';
function updateTransportIndicators(connected, errorMsg, isSimulation, issue = '') {
  const sim = Boolean(isSimulation);
  const sig = `${sim ? 1 : 0}|${connected ? 1 : 0}|${issue}|${errorMsg || ''}`;
  if (sig === lastTransportSig) return;
  lastTransportSig = sig;
  const health = document.querySelector('#deviceHealthText');
  document.querySelectorAll('[data-sim-badge="true"]').forEach((el) => {
    el.hidden = !sim;
  });
  if (sim) {
    if (health) health.textContent = 'Simulated';
    if (liveDot) { liveDot.className = 'status-dot is-sim'; }
    if (liveModeLabel) liveModeLabel.textContent = 'SIMULATION · Local';
    if (apStateDot) apStateDot.className = 'status-dot is-sim';
    if (footerModeStatus) footerModeStatus.innerHTML = 'Mock API (SIMULATION) <i class="status-dot is-sim"></i> Chế độ mô phỏng';
    if (connectionBanner) connectionBanner.hidden = true;
    return;
  }
  if (connected && !issue) {
    if (health) health.textContent = 'Connected';
    if (liveDot) liveDot.className = 'status-dot';
    if (liveModeLabel) liveModeLabel.textContent = 'ESP32 Live · Online';
    if (apStateDot) apStateDot.className = 'status-dot';
    if (footerModeStatus) footerModeStatus.innerHTML = 'REST API <i class="status-dot"></i> ESP32 Connected';
    if (connectionBanner) connectionBanner.hidden = true;
  } else {
    const labels = {
      checking: ['Đang kiểm tra ESP32', 'Checking'],
      api: ['Lỗi phản hồi REST API', 'API error'],
      ui: ['Lỗi hiển thị Dashboard', 'UI error'],
      thermal: ['ESP32 đang tắt để bảo vệ nhiệt', 'Thermal shutdown']
    };
    const [title, detail] = labels[issue] || ['REST API của ESP32 không phản hồi', 'REST API · Disconnected'];
    const dotClass = issue === 'checking' || issue === 'ui' ? 'status-dot is-sim' : 'status-dot is-err';
    if (liveDot) liveDot.className = dotClass;
    if (liveModeLabel) liveModeLabel.textContent = detail;
    if (apStateDot) apStateDot.className = dotClass;
    if (health) health.textContent = detail;
    if (footerModeStatus) footerModeStatus.textContent = `REST API · ${detail}`;
    if (connectionBannerTitle) connectionBannerTitle.textContent = title;
    if (connectionBannerMsg) connectionBannerMsg.textContent = errorMsg || 'Không thể liên hệ REST API (/api/status).';
    if (connectionBanner) connectionBanner.hidden = false;
  }
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2600);
}

function formatUptime(totalSeconds) {
  const sec = Number(totalSeconds);
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  return `${String(days).padStart(2, '0')}<span>d</span> ${String(hours).padStart(2, '0')}<span>h</span> ${String(minutes).padStart(2, '0')}<span>m</span>`;
}

function renderTemperature(status) {
  const tempEl = document.querySelector('#temperatureValue');
  if (tempEl) {
    if (status.temperature != null && Number.isFinite(Number(status.temperature))) {
      tempEl.innerHTML = Number(status.temperature).toFixed(1) + '°<span>C</span>';
    } else {
      tempEl.textContent = 'N/A';
    }
    tempEl.title = Number.isFinite(status.temperatureRaw)
      ? 'Nhiệt thô: ' + status.temperatureRaw.toFixed(1) + ' °C' : '';
  }
  const thresholdEl = document.querySelector('#thermalShutdownThresholdValue');
  if (thresholdEl) {
    const threshold = status.thermalShutdownThreshold;
    thresholdEl.textContent = Number.isFinite(threshold) ? threshold + ' °C (raw)' : '—';
  }
}

// Local illustration. The device reports playback state, not individual LCD frames.
function createAquariumPreview(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / 240, canvas.height / 240);
  ctx.lineCap = ctx.lineJoin = 'round';
  const { sin, cos, PI } = Math;
  const tau = PI * 2;
  const paths = new Map();
  function shape(d, stroke, fill, width = 1) {
    if (!paths.has(d)) paths.set(d, new Path2D(d));
    const path = paths.get(d);
    if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
    if (stroke) { ctx.lineWidth = width; ctx.strokeStyle = stroke; ctx.stroke(path); }
  }
  function oval(x, y, rx, ry, fill, stroke) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = .8; ctx.stroke(); }
  }
  // Home range, cruise period, tail beat and colours for each fish.
  const fish = [
    [50,114,116,30,6,23,11.3,.76,-.55,.1,'#ff953e','#ffdf6b','#fff4db'],
    [40,162,148,30,5,31,13.7,.92,2.6,4,'#ffe25f','#ff57a1','#75faff'],
    [33,203,38,11,8,15,9.1,.64,5.8,4,'#54ecff','#348aff','#c2fc6d'],
    [25,54,163,15,8,25,8.3,.7,3,5.3,'#ff73cb','#ac73ff','#ffe4ff']
  ];
  function pose(x, y, phase, pitch, size = 1) {
    const heading = cos(phase);
    const facing = (heading < 0 ? -1 : 1) * Math.max(.4, Math.min(1, Math.abs(heading) * 3));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(pitch * facing);
    ctx.scale(facing * size, size);
  }
  // Interpolate between scattered waypoints without storing frame history.
  function wander(time, seed) {
    const step = Math.floor(time);
    const f = time - step;
    const weight = f * f * (3 - 2 * f);
    const sample = n => {
      const value = sin(n * 127.1 + seed * 311.7) * 43758.5453;
      return 2 * (value - Math.floor(value)) - 1;
    };
    return sample(step) * (1 - weight) + sample(step + 1) * weight;
  }
  function dolphinClearance(t) {
    const cycle = (t + 24) % 24;
    const ramp = Math.max(0, Math.min(1, (4.5 - Math.abs(cycle - 5)) / 2));
    return ramp * ramp * (3 - 2 * ramp);
  }
  const coralBeds = [73, 166];
  const feedingOrder = [2, 0, 1, 3];
  const turtleX = t => 116 + 80 * sin(tau * t / 52 + 5.4);

  function feedingVisit() {
    const lap = Math.floor(elapsed / 24);
    const start = lap * 24 + 13 + 1.5 * wander(lap, 63);
    const t = elapsed - start;
    if (t < 0 || t > 8) return null;

    // Keep the same coral for the visit, away from the turtle at the middle bite.
    const left = turtleX(start + 4) > 120;
    const index = feedingOrder[lap % feedingOrder.length];
    const tipX = coralBeds[left ? 0 : 1] + 3 * .75;
    const tipY = 221 - 32 * .82;
    const [startX] = reefPosition(index, start);
    const direction = index === 2 ? (left ? -1 : 1) : Math.sign(tipX - startX) || 1;
    const reach = 21 * fish[index][0] / 50;
    const bite = Math.max(0, Math.min(2.4, t - 2.8));
    const dip = .5 - .5 * cos(tau * bite / .8);
    const pitch = .75 + .32 * dip;
    const distance = reach + 7 * (1 - dip);
    const ramp = Math.min(1, t / 2.8, (8 - t) / 2.8);
    const lift = Math.max(0, Math.min(1, (t - 5.2) / .85));
    const departure = lift * lift * (3 - 2 * lift);
    const [returnX, returnY] = reefPosition(index, start + 8);
    const returnPitch = Math.atan2(returnY - tipY, Math.abs(returnX - tipX) + 4);
    return {
      index,
      direction: direction + (Math.sign(returnX - tipX) - direction) * departure,
      pitch: pitch + (returnPitch - pitch) * departure,
      weight: ramp * ramp * (3 - 2 * ramp),
      x: tipX - direction * distance * cos(pitch),
      y: tipY - distance * sin(pitch)
    };
  }
  function reefPosition(index, t) {
    const [, x, y, ax, ay, px, py, , dx, dy] = fish[index];
    const a = tau * t / px + dx + .7 * wander(t / 5, index);
    const b = tau * t / py + dy;
    const clearance = dolphinClearance(t);
    const drift = wander(t / 4.7, index + 8);
    let fishX = x + ax * sin(a) + ax * .45 * drift;
    let fishY = y + ay * sin(b) + 11 * wander(t / 3.8, index + 16);
    if (index < 2) {
      const lane = index === 0 ? 97 : 177;
      fishX += (lane + 12 * sin(a) + 5 * drift - fishX) * clearance;
      fishY += (157 + 6 * sin(b) - fishY) * clearance;
    }
    return [fishX, fishY];
  }
  // Side view of a lateral tail beat. Yaw shortens the visible fin and
  // perspective distinguishes the near stroke from the far stroke.
  function tailPose(wave, length, swing = .98) {
    const bend = .44 * sin(wave - .9);
    const yaw = swing * sin(wave - 1.8);
    const depth = sin(yaw);
    const root = -length * cos(bend);
    ctx.translate(root, 0);
    ctx.scale(cos(yaw) * (1 + .12 * depth), 1 + .09 * depth);
    return root;
  }
  function swim(spec, index, visit) {
    const [length, , , , , , , beat, , , body, fin, stripe] = spec;
    let [x, y] = reefPosition(index, elapsed);
    const [x0, y0] = reefPosition(index, elapsed - .3);
    const [x1, y1] = reefPosition(index, elapsed + .3);
    const vx = x1 - x0, vy = y1 - y0;
    let facing = Math.tanh(vx / 1.65);
    let pitch = .55 * Math.atan2(vy, Math.abs(vx) + 2);
    if (visit && visit.index === index) {
      const { weight, direction } = visit;
      x += (visit.x - x) * weight;
      y += (visit.y - y) * weight;
      facing += (direction - facing) * weight;
      pitch += (visit.pitch - pitch) * weight;
      // The blue fish approaches from the surface, curving around the school.
      if (index === 2) {
        const arc = 4 * weight * (1 - weight);
        x += (visit.x > 120 ? -35 : 16) * arc;
        facing += (direction - facing) * arc;
        pitch += (visit.pitch - pitch) * arc;
      }
    }
    const wave = phase(beat) + index + 1.4 * sin(phase(5.7) + index);
    const bend = sin(wave);
    const angelfish = index % 2;
    const size = length / 50;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(pitch * facing);
    ctx.scale(size * (facing < 0 ? -1 : 1) * (.45 + .55 * Math.abs(facing)), size);
    ctx.save();
    const root = tailPose(wave, 14);
    shape('M0 0Q-7 -7 -16 -9L-13 0L-16 9Q-7 7 0 0Z',fin,'#141128',1.5);
    shape('M-2 0L-12 -5M-2 0L-12 5',body);
    ctx.restore();
    ctx.save();
    ctx.translate(.6 * bend, 0);
    if (angelfish) {
      shape('M-12 -3Q-6 -14 -14 -27Q3 -21 9 -8M-10 4Q-3 13 -14 25Q2 20 7 8',fin,'#311333',1.6);
      shape('M6 8Q4 17 -3 25',body);
    } else {
      shape('M-10 -6Q-4 -19 10 -9M-10 6Q-6 15 4 9',fin,'#492530',1.5);
    }
    ctx.restore();
    const height = angelfish ? 17 : 13;
    ctx.beginPath();
    ctx.moveTo(root, 0);
    ctx.bezierCurveTo(-4 + bend, -height, 13, -height, 21, 0);
    ctx.bezierCurveTo(13, height, -4 + bend, height, root, 0);
    ctx.fillStyle = angelfish ? '#22162d' : '#141120';
    ctx.strokeStyle = body;
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    ctx.save();
    ctx.translate(bend, 0);
    if (angelfish) shape('M-5 -8Q-1 0 -6 8M4 -11Q10 0 3 11',stripe,null,2.5);
    else shape('M-7 -6Q-4 0 -7 6M6 -9Q1 0 6 9',stripe,null,3);
    ctx.rotate(.25 * sin(wave + 1));
    shape('M2 1Q-9 -2 -5 6Z',fin,'#141120');
    ctx.restore();
    oval(13,-2,2.2,2.2,'white');
    oval(13.6,-2,1.1,1.1,'black');
    ctx.restore();
  }
  function schoolPosition(t, i) {
    const spread = 1 - dolphinClearance(t);
    const a = tau * t / 15 + 2.95 + .45 * wander(t / 5, 25);
    const offset = (i - 1.5) * (11 + 1.5 * sin(t * .7 + i));
    const x = 108 + offset + spread * (34 * sin(a) + 18 * wander(t / 4, 26));
    const y = 83 + (i % 2 ? 6 : -6) + 2 * sin(.85 * t + i)
      + spread * (7 * sin(t * .95) + 6 * wander(t / 3, 27));
    return [x, y, a];
  }
  function school() {
    for (let i = 0; i < 4; i++) {
      const t = elapsed - .26 * i;
      const [x, y, a] = schoolPosition(t, i);
      const [nextX, nextY] = schoolPosition(t + .25, i);
      const pitch = .45 * Math.atan2(nextY - y, Math.abs(nextX - x) + 2);
      const wave = phase(.48 + i * .03) + i;
      pose(x, y, a, pitch, .93 + .06 * sin(i));
      ctx.save();
      const root = tailPose(wave, 4, 1.23);
      shape('M0 0Q-3 -1 -6 -3L-4.5 0L-6 3Q-3 1 0 0Z', '#73dcff', '#195bbe');
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(root, 0);
      ctx.quadraticCurveTo(1, -5, 7, 0);
      ctx.quadraticCurveTo(1, 5, root, 0);
      ctx.fillStyle = '#195bbe';
      ctx.strokeStyle = '#73dcff';
      ctx.lineWidth = 1;
      ctx.fill();
      ctx.stroke();
      oval(4, -.55, .65, .65, '#e4fbff');
      ctx.restore();
    }
  }
  function dolphin(cycle, clearance) {
    // Insert a six-second vertical loop into the level swim. Match the
    // horizontal speed at entry and exit, then accelerate through the dive.
    const progress = Math.max(0, Math.min(1, (cycle - 2) / 6));
    const travel = tau * (cycle - 2 - progress * 6) / 18;
    const angle = tau * progress - .62 * sin(tau * progress);
    const bank = (1 - cos(angle)) / 2;
    const beat = phase(1.8) + .25 * sin(2 * travel);
    const pink = '#ff68c4';
    const body = '#210c1c';
    // Bank into a shallow dive. The nose leads the turn and the tail follows.
    function spine(u) {
      const heading = Math.tanh(3.3 * cos(travel + .002 * u));
      const dive = Math.sqrt(1 - heading * heading);
      const arch = .0035 * (Math.min(u, 32) - 16) ** 2 - 4 + bank * .004 * u * u;
      const kick = (1 - u / 54) ** 2 * 1.6 * sin(beat + u / 29);
      return [u * heading, u * .53 * dive + (arch + kick) * (1 - .85 * dive)];
    }
    const turn = 1 / Math.cosh(3.3 * cos(travel));
    const facing = Math.tanh(3.3 * cos(travel));
    ctx.save();
    const x = 108 + 45 * sin(travel) + 41 * sin(angle);
    const y = 44 + 4 * sin(3 * travel) + sin(beat) + 80 * bank;
    ctx.translate(x, y);
    ctx.rotate(angle + facing * (.15 * cos(3 * travel) * (1 - clearance) + .04 * cos(beat)));
    const scale = 1 - .18 * clearance;
    ctx.scale(scale, scale);
    ctx.strokeStyle = pink;
    ctx.fillStyle = body;
    ctx.lineWidth = 1.4;

    // Local axes follow the tangent of the spine at each fin.
    function anchor(u) {
      const [x, y] = spine(u);
      const [left, top] = spine(u - 1);
      const [right, bottom] = spine(u + 1);
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(bottom - top, right - left));
    }
    ctx.save();
    anchor(-41);
    ctx.scale(1 - .32 * turn, 1);
    ctx.rotate(.18 * sin(beat - 2));
    shape('M1 0Q-8 -12 -22 -12Q-13 -4 -14 0Q-13 4 -22 12Q-8 12 1 0Z', pink, body, 1.45);
    ctx.restore();

    function flipper(side) {
      ctx.save();
      anchor(10);
      ctx.scale(1, side);
      ctx.translate(0, 3 + 5 * turn);
      ctx.rotate(.09 * sin(beat - .4));
      shape('M5 0Q2 11 -14 17Q-8 10 -6 3Q-4 -2 5 0Z', pink, body, 1.35);
      ctx.restore();
    }
    const near = facing > 0 ? 1 : -1;
    ctx.globalAlpha = turn ** 5;
    flipper(-near);
    ctx.globalAlpha = 1;
    flipper(near);
    ctx.save();
    anchor(-5);
    ctx.scale(1, facing);
    shape('M-9 -7Q-9 -16 -21 -20Q-6 -23 9 -10Z', pink, body, 1.45);
    ctx.restore();

    // A single tapered outline keeps the rostrum distinct at every angle.
    // Longitudinal position, half-width and belly boundary as a fraction of width.
    const widths = [[-42, 1.4, 1], [-30, 4.5, .92], [-16, 8, .74], [0, 11.5, .6],
      [16, 12.5, .54], [26, 11.4, .5], [33, 8.4, .39], [38, 3.6, .18],
      [49, 2.4, .1], [51, 0, 0]];
    const upper = [], lower = [], belly = [];
    for (const [u, radius, boundary] of widths) {
      const [x, y] = spine(u);
      const [x0, y0] = spine(u - 1);
      const [x1, y1] = spine(u + 1);
      const angle = Math.atan2(y1 - y0, x1 - x0);
      const dx = radius * sin(angle), dy = radius * cos(angle);
      upper.push([x + dx, y - dy]);
      lower.push([x - dx, y + dy]);
      belly.push([x - dx * near * boundary, y + dy * near * boundary]);
    }
    function trace(points) {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i];
        const [nextX, nextY] = points[i + 1] || points[i];
        ctx.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
      }
    }
    trace(upper.concat(lower.slice(0, -1).reverse()));
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.globalAlpha = facing ** 4;
    trace(belly.concat((near > 0 ? lower : upper).slice(0, -1).reverse()));
    ctx.fillStyle = '#87355f';
    ctx.fill();
    ctx.restore();
    trace(upper.concat(lower.slice(0, -1).reverse()));
    ctx.closePath();
    ctx.stroke();

    ctx.globalAlpha = facing ** 4;
    trace(belly.slice(-4));
    ctx.lineWidth = .85;
    ctx.stroke();
    flipper(near);
    anchor(29);
    for (const side of [-1, 1]) {
      ctx.globalAlpha = side === near ? 1 : turn ** 4;
      oval(0, -side * (3 + 4 * turn), 1.2, 1.2, pink);
    }
    ctx.restore();
  }
  function jelly(x, y, size, beat, color) {
    ctx.save();
    ctx.translate(x, y - sin(beat) * 3);
    ctx.scale(size, size);
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i*5,0);
      for (let j = 1; j <= 13 - Math.abs(i)*2; j++) {
        ctx.lineTo(i*5 + 3*sin(j*.65 - beat + i), j*2.5);
      }
      ctx.lineWidth = .9;
      ctx.strokeStyle = i % 2 ? '#9386ff' : color;
      ctx.stroke();
    }
    ctx.scale(1 + .12*sin(beat), 1 - .13*sin(beat));
    shape('M-18 0C-17 -22 17 -22 18 0Q14 6 9 1Q5 6 0 1Q-5 6 -9 1Q-14 6 -18 0Z',color,'#251438',1.5);
    shape('M-10 0Q-9 -17 0 -16Q9 -17 10 0M0 -15V0M-16 -3Q0 -7 16 -3',color);
    ctx.restore();
  }
  function swordfish() {
    // Pass between dolphin loops, with a different start time on each lap.
    const lap = Math.floor(elapsed / 24);
    const start = lap === 0 ? 10 : 14 + 4 * wander(lap, 41);
    const progress = (elapsed % 24 - start) / 1.5;
    if (progress < 0 || progress > 1) return;

    const direction = lap % 2 ? -1 : 1;
    const height = 106 + 25 * wander(lap, 42);
    const rise = 17 * wander(lap, 43);
    const wave = phase(.32);
    const silver = '#bcf7ff';
    const blue = '#429cff';
    ctx.save();
    ctx.translate(120 + direction * (progress - .5) * 356,
                  height + rise * (progress - .5) - 8 * sin(PI * progress));
    ctx.scale(direction, 1);
    ctx.rotate(Math.atan2(rise - 8 * PI * cos(PI * progress), 356));

    ctx.save();
    const root = tailPose(wave, 25, .88);
    shape('M0 0Q-5 -9 -14 -15Q-5 0 -14 15Q-5 9 0 0Z', blue, '#09244c', 1.4);
    ctx.restore();
    shape('M-7 -4Q-5 -11 -13 -16Q2 -15 9 -4Z', blue, '#0b3962', 1.35);
    ctx.beginPath();
    ctx.moveTo(root, 0);
    ctx.bezierCurveTo(-9, -2, 0, -13, 22, -2);
    ctx.lineTo(53, -4);
    ctx.lineTo(21, 0);
    ctx.bezierCurveTo(9, 10, -8, 3, root, 0);
    ctx.fillStyle = '#071d38';
    ctx.strokeStyle = silver;
    ctx.lineWidth = 1.3;
    ctx.fill();
    ctx.stroke();
    shape('M-19 0Q0 -4 19 -1M10 -5Q7 -1 10 3', blue);
    shape('M7 1Q-1 9 -13 11L1 1Z', blue, '#0c305b');
    oval(15, -2, 1.3, 1.3, silver);
    ctx.restore();
  }
  function crab(home, range, size, period, offset, shell) {
    const travel = phase(period) + offset;
    const stride = phase(.62) + offset;
    const speed = Math.abs(cos(travel));
    const x = home + range * sin(travel);
    const sand = 232 + 1.4 * sin(x / 9);
    ctx.save();
    ctx.translate(x, sand - size * (6 + .6 * speed * cos(2 * stride)));
    ctx.scale(size, size);
    ctx.strokeStyle = shell;
    ctx.lineWidth = 1.2;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      // Alternate the feet on each side and settle them as the crab slows.
      for (let leg = 0; leg < 4; leg++) {
        const step = stride + leg * PI + side * PI / 2;
        const foot = 14 - 2.5 * leg + side * 1.6 * speed * sin(step);
        const lift = 2 * speed * Math.max(0, cos(step));
        ctx.beginPath();
        ctx.moveTo(5 - leg, 1);
        ctx.lineTo(11 - 1.9 * leg, -.5 + leg - lift);
        ctx.lineTo(foot, 6 - lift);
        ctx.stroke();
      }
      ctx.save();
      ctx.translate(6, -1);
      ctx.rotate(.22 * sin(phase(3.7) + offset + side));
      shape('M0 0Q5 1 6 -4', shell, null, 1.6);
      shape('M6 -3Q1 -4 3 -10L6 -7L8 -12Q12 -6 6 -3Z', shell, '#421420', 1.3);
      ctx.restore();
      ctx.restore();
    }
    shape('M-8 -1Q-7 -5 0 -5Q7 -5 8 -1Q7 5 0 5Q-7 5 -8 -1Z', shell, '#39121b', 1.5);
    shape('M-3 -4L-4 -7M3 -4L4 -7', shell, null, 1.4);
    for (const eye of [-4, 4]) {
      oval(eye, -7, 1.7, 1.7, '#ffeacf');
      oval(eye + .45 * cos(travel), -7, .85, .85, '#140a12');
    }
    ctx.restore();
  }
  let elapsed = 0;
  const phase = seconds => tau * elapsed / seconds;
  // The 150 sand grains never move: paint them once into a transparent strip and blit it each frame.
  const SAND_TOP = 208;
  const sandLayer = document.createElement('canvas');
  sandLayer.width = canvas.width;
  sandLayer.height = canvas.height;
  {
    const sand = sandLayer.getContext('2d');
    sand.scale(canvas.width / 240, canvas.height / 240);
    for (let i = 0; i < 150; i++) {
      const back = i % 3 === 0;
      const y = (back ? 220 : 231) + 4 * sin(i * 13) + 3 * cos(i);
      sand.beginPath();
      sand.ellipse(i * 73 % 240, y, 1, .55, 0, 0, tau);
      sand.fillStyle = back ? '#826139' : '#dbaa64';
      sand.fill();
    }
  }
  const sandSy = SAND_TOP * canvas.height / 240;
  const sandSh = canvas.height - sandSy;
  function draw() {
    ctx.fillStyle = '#000';
    ctx.fillRect(0,0,240,240);
    for (let i=0; i<14; i++) {
      const y = 225 - (i*53 + elapsed*(6+i%5)) % 220;
      oval(10 + i*37%220 + 3*sin(y/15+i), y, 1+i%3, 1+i%3, null, '#3883ab');
    }
    ctx.drawImage(sandLayer, 0, sandSy, sandLayer.width, sandSh, 0, SAND_TOP, 240, 240 - SAND_TOP);
    for (const x of [8,28,82,151,202,229]) {
      ctx.save();
      ctx.translate(x,219);
      ctx.scale(1,.55+.24*cos(x));
      for (let i=-2; i<=2; i++) {
        ctx.save();
        ctx.rotate(i*.23 + .13*sin(phase(5)+x+i));
        ctx.scale(1,1-.13*Math.abs(i));
        shape('M0 0C-12 -18 6 -29 0 -51C14 -33 -4 -16 0 0Z',i%2?'#1cbe92':'#63e6a7','#042d2a');
        ctx.restore();
      }
      ctx.restore();
    }
    for (const x of coralBeds) {
      ctx.save();
      ctx.translate(x,221);
      ctx.scale(.75, .82);
      shape('M0 0L-2 -19L3 -32M-1 -12L-11 -18L-13 -26M-10 -18L-19 -18M-2 -19L-6 -28M-1 -8L10 -16L11 -26M10 -16L17 -20','#ff707e',null,2.6);
      ctx.restore();
    }
    jelly(209+7*sin(phase(29)),89+10*sin(phase(17)),1,phase(2.6),'#ff8bcf');
    jelly(26+8*sin(phase(22)+2),124+10*sin(phase(14.3)+3.1),.7,phase(2.1)+1.9,'#b894ff');
    pose(turtleX(elapsed),190+9*sin(phase(15.7)+.8),phase(52)+5.4,.1);
    oval(21,-4,6,5,'#063934','#67efbe');
    oval(23,-5,1,1,'white');
    shape('M-21 0Q-5 -29 17 -3L14 3Q-2 8 -21 0Z','#83efa6','#053c3b',1.4);
    shape('M-12 -8L-7 -2L2 -3L6 -11M-7 -2L-10 3M2 -3L7 4M-16 2L-22 9L-9 4','#53d69e');
    ctx.rotate(.32*sin(phase(2.4)));
    shape('M10 0Q10 9 0 15Q14 15 15 2','#80ffe0','#084a44');
    ctx.restore();
    school();
    const visit = feedingVisit();
    fish.forEach((spec, index) => swim(spec, index, visit));
    dolphin(elapsed % 24, dolphinClearance(elapsed));
    swordfish();
    crab(38, 20, .75, 17, -.4, '#ff8266');
    crab(116, 22, 1, 23, .3, '#ff624f');
    crab(202, 18, .82, 19, 2.2, '#ffab59');
  }

  // rAF keeps drawing in step with the browser's paint, and the preview stops while scrolled out of view.
  let rafId = 0, previous = 0, frameMs = 0, lastDraw = 0;
  function tick(now) {
    rafId = requestAnimationFrame(tick);
    const since = now - lastDraw;
    if (since < frameMs - 1) return;
    lastDraw = now - (since % frameMs);
    elapsed += Math.min(0.25, (now - previous) / 1000);
    previous = now;
    draw();
  }
  draw();
  let active = false, rate = 20, onScreen = true;
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      sync();
    }).observe(canvas);
  }
  function sync(playing = active, fps = rate) {
    active = playing;
    rate = fps;
    const run = playing && onScreen && !overviewView.hidden && !document.hidden;
    const next = run ? 1000 / Math.min(PREVIEW_MAX_FPS, fps || 20) : 0;
    if (frameMs === next) return;
    cancelAnimationFrame(rafId);
    rafId = 0;
    frameMs = next;
    if (frameMs) {
      previous = lastDraw = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }
  return sync;
}

// Browser previews only illustrate the LCD; capping them saves phone CPU and battery without affecting the device.
const PREVIEW_MAX_FPS = 30;
const syncAquariumPreview = createAquariumPreview(document.querySelector('#aquariumPreview'));
document.addEventListener('visibilitychange', () => syncAquariumPreview());


// Brightness slider state. Commits are coalesced: one POST in flight, then the latest value.
const brightnessCommit = { value: null, pending: null, inFlight: false, dragging: false, timer: 0, holdUntil: 0 };
const BRIGHTNESS_HOLD_MS = 1500;
const previewDimmer = document.querySelector('#previewDimmer');

// Returns the user's value while it should win over device telemetry, otherwise null.
function brightnessHeldValue() {
  const c = brightnessCommit;
  if (c.value == null) return null;
  const busy = c.dragging || c.inFlight || c.pending != null || c.timer || Date.now() < c.holdUntil;
  return busy ? c.value : null;
}

// A black layer with opacity 1 - b matches CSS brightness(b) but only needs compositing, not a filter pass per frame.
function setPreviewDimmer(percent) {
  if (!previewDimmer) return;
  const opacity = (1 - Math.max(0, Math.min(100, Number(percent) || 0)) / 100).toFixed(2);
  if (previewDimmer.style.opacity !== opacity) previewDimmer.style.opacity = opacity;
}

function renderStatus(status) {
  if (!status) return;
  const isSim = Boolean(status.simulation) || HoloCubeAdapter.getTransportMode() === 'simulation';

  const playing = Boolean(status.playing);
  const displayOn = status.displayOn !== false;
  const isVideo = status.activeMediaKind === 'video' && Boolean(status.activeMediaId);
  const isAquarium = status.activeMediaKind === 'aquarium';
  const isStaticImage = !isVideo && !isAquarium && Boolean(status.customImageUrl || (status.activeMediaKind === 'image' && status.activeMediaId));
  const hasCustomMedia = isVideo || isStaticImage;
  const brightnessValue = Number.isFinite(Number(status.brightness)) ? Number(status.brightness) : 82;
  const targetFps = Number(status.targetFps) || 20;

  const playStatePill = document.querySelector('#playState');
  playStatePill.classList.toggle('is-off', !displayOn);
  playStatePill.classList.toggle('is-static', displayOn && isStaticImage);
  if (!displayOn) {
    document.querySelector('#playStateText').textContent = 'Màn hình đang tắt';
  } else if (isStaticImage) {
    document.querySelector('#playStateText').textContent = 'Ảnh tĩnh';
  } else {
    document.querySelector('#playStateText').textContent = playing ? 'Đang phát' : 'Đã tạm dừng';
  }

  // While the user drags or a commit is pending, the slider owns the value; an older poll must not snap it back.
  const brightnessShown = brightnessHeldValue() ?? brightnessValue;
  if (brightnessShown === brightnessValue) {
    document.querySelector('#brightnessValue').textContent = `${brightnessValue}%`;
    document.querySelector('#brightnessInput').value = brightnessValue;
  }

  const activeFps = isVideo ? (status.activeMediaFps || targetFps) : targetFps;
  const effectiveRenderFps = isVideo ? Math.min(activeFps, targetFps) : targetFps;
  document.querySelector('#previewFps').textContent = isStaticImage ? 'IMG' : effectiveRenderFps;
  const simFpsEl = document.querySelector('#simulatedFps');
  const perfBadgeEl = document.querySelector('#perfSourceBadge');
  let chartFpsSample = null;
  if (!displayOn) {
    simFpsEl.textContent = '0.0';
    chartFpsSample = 0;
  } else if (isStaticImage) {
    simFpsEl.textContent = 'Static';
    chartFpsSample = isSim ? 0 : (status.actualFps ?? null);
  } else if (!playing) {
    simFpsEl.textContent = '0.0';
    chartFpsSample = 0;
  } else if (isSim) {
    simFpsEl.textContent = Number(effectiveRenderFps).toFixed(1);
    chartFpsSample = effectiveRenderFps;
  } else {
    simFpsEl.textContent = status.actualFps != null ? Number(status.actualFps).toFixed(1) : '—';
    chartFpsSample = status.actualFps != null ? Number(status.actualFps) : null;
  }
  if (perfBadgeEl) {
    perfBadgeEl.textContent = isSim ? 'simulated' : (status.actualFps != null ? 'measured' : 'waiting fw');
  }
  if (typeof updatePerfSparkline === 'function') {
    updatePerfSparkline(chartFpsSample, status.supportedFpsRange?.max || 40);
  }

  const hwProfileEl = document.querySelector('#hardwareProfile');
  const hwKey = `${status.board || 'ESP32-S3'}|${isSim ? 1 : 0}`;
  if (hwProfileEl.dataset.hwKey !== hwKey) {
    hwProfileEl.dataset.hwKey = hwKey;
    hwProfileEl.textContent = status.board || 'ESP32-S3';
    if (isSim) {
      const badge = document.createElement('span');
      badge.className = 'fake-label';
      badge.textContent = 'SIMULATION';
      hwProfileEl.append(' ', badge);
    }
  }
  renderTemperature(status);
  document.querySelector('#uptimeValue').innerHTML = formatUptime(status.uptimeSeconds);
  const resetReasonEl = document.querySelector('#resetReasonValue');
  if (resetReasonEl) {
    if (status.resetReason) {
      resetReasonEl.textContent = status.resetReasonCode != null
        ? `${status.resetReason} (${status.resetReasonCode})`
        : String(status.resetReason);
    } else {
      resetReasonEl.textContent = isSim ? 'SIMULATION' : '—';
    }
  }
  const networkMode = status.networkMode || 'CONFIG';
  const liveApSsid = status.ap || '—';
  const apIp = status.apIp || status.apConfiguredIp || '';
  if (typeof renderApAccess === 'function') renderApAccess(apIp);
  document.querySelector('#apStateLabel').textContent = networkMode === 'DISPLAY'
    ? 'Wi‑Fi đang tắt'
    : (isSim ? 'Đã kết nối (mô phỏng)' : 'Đã kết nối');
  const networkAddress = document.querySelector('#apAddress');
  networkAddress.title = [status.networkState, status.networkTransitionReason].filter(Boolean).join(' · ');
  if (networkMode === 'DISPLAY') {
    networkAddress.textContent = apIp ? `${apIp} · nhấn EN để mở Wi-Fi` : 'Wi-Fi tắt (nhấn EN mở AP)';
  } else {
    const clients = status.apClientCount ?? 0;
    const remaining = status.apTimeoutRemainingMs ? ' · ' + Math.ceil(status.apTimeoutRemainingMs / 1000) + 's' : '';
    networkAddress.textContent = `${liveApSsid} · ${apIp || '—'} · ${clients} client${remaining}`;
  }
  const overviewApIpEl = document.querySelector('#overviewApIpValue');
  const overviewApMetaEl = document.querySelector('#overviewApMeta');
  if (overviewApIpEl) {
    overviewApIpEl.textContent = apIp || '—';
  }
  if (overviewApMetaEl) {
    const cliLabel = ` · ${status.apClientCount ?? 0} client`;
    overviewApMetaEl.textContent = networkMode === 'DISPLAY'
      ? 'Wi-Fi tắt. Nhấn EN để mở lại.'
      : `${liveApSsid}${cliLabel}${isSim ? ' (SIM)' : ''}`;
  }
  document.querySelector('#currentMedia').textContent = status.media || 'orbital-bloom.mjpeg';

  // Warn only when Target FPS exceeds what the SPI clock can transfer as full frames.
  const spiWarnEl = document.querySelector('#perfSpiWarning');
  if (spiWarnEl) {
    const effHz = Number(status.spiClockActualHz) || Number(status.spiClockConfiguredHz) || 0;
    // Full-frame 240x240 RGB565 = 240 * 240 * 16 = 921,600 bits per frame.
    const theoreticalFps = effHz / (240 * 240 * 16);
    const exceeded = effHz > 0 && targetFps > theoreticalFps;
    spiWarnEl.hidden = !exceeded;
    spiWarnEl.textContent = exceeded
      ? `Lưu ý: Target FPS (${targetFps}) vượt giới hạn truyền toàn khung 240×240 RGB565 ở SPI ${(effHz / 1000000).toFixed(1)} MHz (~${theoreticalFps.toFixed(1)} FPS).`
      : '';
  }

  const plValEl = document.querySelector('#overviewPlaylistVal');
  const plNoteEl = document.querySelector('#overviewPlaylistNote');
  if (plValEl && plNoteEl) {
    if (status.activePlaylistId && status.activePlaylistTotal > 0) {
      plValEl.innerHTML = `${status.activePlaylistIndex + 1}/${status.activePlaylistTotal} <small>mục</small>`;
      plNoteEl.textContent = `${status.activePlaylistName || 'Playlist'} · Tiếp: ${status.nextMediaName || 'Lặp/Dừng'}`;
    } else {
      plValEl.textContent = 'Không';
      plNoteEl.textContent = hasCustomMedia ? (status.media || 'Media đang phát') : 'Hologram mặc định';
    }
  }

  // Runtime SRAM & PSRAM (strictly separated; never double-counted or mixed with static build RAM).
  const memValEl = document.querySelector('#memoryStatusValue');
  const sramBarEl = document.querySelector('#sramUsageBar');
  const sramPctEl = document.querySelector('#sramPctLabel');
  const sramLineEl = document.querySelector('#sramDetailLine');
  const sramSubEl = document.querySelector('#sramSubLine');
  const psramBarEl = document.querySelector('#psramUsageBar');
  const psramPctEl = document.querySelector('#psramPctLabel');
  const psramLineEl = document.querySelector('#psramDetailLine');
  const psramSubEl = document.querySelector('#psramSubLine');

  const applyBarState = (barEl, pct, baseCls) => {
    if (!barEl) return;
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    barEl.style.width = `${clamped.toFixed(1)}%`;
    barEl.className = `hw-bar-fill ${baseCls}${clamped >= 90 ? ' is-high' : (clamped >= 75 ? ' is-warn' : '')}`;
  };

  if (memValEl && sramLineEl && psramLineEl) {
    const sramFree = status.sramFreeBytes != null && Number.isFinite(Number(status.sramFreeBytes)) ? Number(status.sramFreeBytes) : null;
    const sramTotal = status.sramTotalBytes != null && Number.isFinite(Number(status.sramTotalBytes)) && Number(status.sramTotalBytes) > 0 ? Number(status.sramTotalBytes) : null;
    const sramUsed = status.sramUsedBytes != null && Number.isFinite(Number(status.sramUsedBytes))
      ? Number(status.sramUsedBytes)
      : (sramTotal != null && sramFree != null ? Math.max(0, sramTotal - sramFree) : null);
    const sramMinFree = status.sramMinFreeBytes != null && Number.isFinite(Number(status.sramMinFreeBytes)) ? Number(status.sramMinFreeBytes) : null;

    if (sramTotal != null && sramFree != null) {
      const sramPct = (sramUsed / sramTotal) * 100;
      memValEl.textContent = `${formatBytes(sramFree)} SRAM free`;
      if (sramPctEl) sramPctEl.textContent = `${sramPct.toFixed(1)}%`;
      applyBarState(sramBarEl, sramPct, 'is-sram');
      sramLineEl.textContent = `SRAM: ${formatBytes(sramFree)} / ${formatBytes(sramTotal)}`;
      if (sramSubEl) {
        sramSubEl.textContent = `Đã dùng: ${formatBytes(sramUsed)} · Trống: ${formatBytes(sramFree)} · Min Free: ${sramMinFree != null ? formatBytes(sramMinFree) : 'N/A'}`;
      }
    } else if (sramFree != null || sramTotal != null) {
      memValEl.textContent = sramFree != null ? `${formatBytes(sramFree)} free` : 'Available';
      if (sramPctEl) sramPctEl.textContent = 'N/A';
      applyBarState(sramBarEl, 0, 'is-sram');
      sramLineEl.textContent = sramFree != null ? `SRAM: ${formatBytes(sramFree)} free` : `SRAM: ${formatBytes(sramTotal)} total`;
      if (sramSubEl) sramSubEl.textContent = `Min Free Heap: ${sramMinFree != null ? formatBytes(sramMinFree) : 'N/A'}`;
    } else {
      memValEl.textContent = isSim ? 'SIMULATION' : 'N/A';
      if (sramPctEl) sramPctEl.textContent = 'N/A';
      applyBarState(sramBarEl, 0, 'is-sram');
      sramLineEl.textContent = 'SRAM: Chờ firmware';
      if (sramSubEl) sramSubEl.textContent = 'Min Free Heap: N/A';
    }

    const psramFree = status.psramFreeBytes != null && Number.isFinite(Number(status.psramFreeBytes)) ? Number(status.psramFreeBytes) : null;
    const psramTotal = status.psramTotalBytes != null && Number.isFinite(Number(status.psramTotalBytes)) && Number(status.psramTotalBytes) > 0 ? Number(status.psramTotalBytes) : null;
    const psramUsed = status.psramUsedBytes != null && Number.isFinite(Number(status.psramUsedBytes))
      ? Number(status.psramUsedBytes)
      : (psramTotal != null && psramFree != null ? Math.max(0, psramTotal - psramFree) : null);
    const psramExplicitMissing = status.psramAvailable === false || (!isSim && psramTotal === 0);

    if (psramTotal != null && psramFree != null && status.psramAvailable !== false) {
      const psramPct = (psramUsed / psramTotal) * 100;
      if (psramPctEl) psramPctEl.textContent = `${psramPct.toFixed(1)}%`;
      applyBarState(psramBarEl, psramPct, 'is-psram');
      psramLineEl.textContent = `PSRAM: ${formatBytes(psramFree)} / ${formatBytes(psramTotal)}`;
      if (psramSubEl) psramSubEl.textContent = `Đã dùng: ${formatBytes(psramUsed)} · Trống: ${formatBytes(psramFree)}`;
    } else if (psramExplicitMissing) {
      if (psramPctEl) psramPctEl.textContent = 'Không có';
      applyBarState(psramBarEl, 0, 'is-psram');
      psramLineEl.textContent = 'PSRAM: Không phát hiện hoặc khởi tạo thất bại';
      if (psramSubEl) psramSubEl.textContent = 'Không gộp chung với SRAM nội bộ';
    } else {
      if (psramPctEl) psramPctEl.textContent = 'N/A';
      applyBarState(psramBarEl, 0, 'is-psram');
      psramLineEl.textContent = 'PSRAM: Chờ firmware';
      if (psramSubEl) psramSubEl.textContent = isSim ? 'Chế độ giả lập' : 'Chưa có số liệu runtime';
    }
  }

  previewStage.classList.toggle('has-custom-image', hasCustomMedia);
  previewCustomImage.hidden = !hasCustomMedia;
  if (isStaticImage) {
    if (typeof stopDashboardMjpeg === 'function') stopDashboardMjpeg();
    const imgSrc = status.customImageUrl || `/api/media/${encodeURIComponent(status.activeMediaId)}/file`;
    if (typeof syncDashboardStaticImageOrientation === 'function') {
      syncDashboardStaticImageOrientation(status, imgSrc);
    } else if (previewCustomImage.getAttribute('src') !== imgSrc) {
      previewCustomImage.src = imgSrc;
    }
    previewTitle.textContent = status.media || 'Custom 240×240';
  } else if (isVideo) {
    previewTitle.textContent = status.media || 'Video MJPEG';
    if (typeof syncDashboardMjpeg === 'function') syncDashboardMjpeg(status);
  } else {
    if (typeof stopDashboardMjpeg === 'function') stopDashboardMjpeg();
    previewCustomImage.classList?.remove('is-device-flipped');
    previewCustomImage.removeAttribute('src');
    previewTitle.textContent = isAquarium ? 'Live Aquarium' : 'Hồ cá';
  }

  previewStage.classList.toggle('is-aquarium', isAquarium);
  syncAquariumPreview(!hasCustomMedia && displayOn && playing, effectiveRenderFps);
  if (aquariumButton) {
    // Hidden on firmware without the mode.
    aquariumButton.hidden = status.aquariumAvailable !== true;
    aquariumButton.setAttribute('aria-pressed', String(isAquarium));
    aquariumButton.textContent = isAquarium ? 'Tắt hồ cá' : 'Bật hồ cá';
  }
  resetMediaButton.hidden = !hasCustomMedia;
  if (dashboardPlaylistBadge) {
    if (status.activePlaylistId && status.activePlaylistTotal > 0) {
      dashboardPlaylistBadge.hidden = false;
      dashboardPlaylistBadge.textContent = `PLAYLIST: ${status.activePlaylistName} (${status.activePlaylistIndex + 1}/${status.activePlaylistTotal})`;
    } else {
      dashboardPlaylistBadge.hidden = true;
    }
  }
  if (typeof syncPlaylistAdvanceTimer === 'function') syncPlaylistAdvanceTimer(status);
  if (typeof renderDisplaySettingsView === 'function') renderDisplaySettingsView(status);
  if (typeof syncEncodeDeviceCapabilities === 'function') syncEncodeDeviceCapabilities(status);
  setPreviewDimmer(displayOn ? brightnessShown : 0);
  previewStage.classList.toggle('is-paused', !playing || !displayOn);
  previewStage.classList.toggle('is-display-off', !displayOn);
  previewStage.setAttribute('aria-label', `${displayOn ? 'Bật' : 'Tắt'} màn hình, ${isStaticImage ? 'ảnh tĩnh 240x240' : (playing ? 'đang phát' : 'đã tạm dừng')}, độ sáng ${brightnessValue}%`);
  renderPlainOverview(status, { isSim, playing, displayOn, isVideo, isStaticImage, isAquarium, targetFps, effectiveRenderFps });
}

// Tổng quan: thông số viết bằng lời thường cho người không chuyên. Số gốc vẫn ở "Chi tiết kỹ thuật".
function setPlainTile(stateId, detailId, text, tone, detail) {
  const stateEl = document.querySelector(stateId);
  const detailEl = document.querySelector(detailId);
  if (stateEl) {
    stateEl.textContent = text;
    stateEl.className = `ov-tile-value${tone ? ` is-${tone}` : ''}`;
  }
  if (detailEl) detailEl.textContent = detail;
}

function renderPlainOverview(status, view) {
  const { isSim, playing, displayOn, isVideo, isStaticImage, isAquarium, targetFps, effectiveRenderFps } = view;

  // Nhiệt độ
  const temp = status.temperature != null && Number.isFinite(Number(status.temperature)) ? Number(status.temperature) : null;
  const limit = Number.isFinite(Number(status.thermalShutdownThreshold)) ? Number(status.thermalShutdownThreshold) : 85;
  if (status.thermalState === 'THERMAL_SHUTDOWN') {
    setPlainTile('#ovTempState', '#ovTempDetail', 'Quá nóng', 'bad', `Máy đang tự tắt để bảo vệ (ngưỡng ${limit}°C).`);
  } else if (temp == null) {
    setPlainTile('#ovTempState', '#ovTempDetail', isSim ? 'Mát' : 'Chưa rõ', isSim ? 'good' : '', isSim ? `Mô phỏng · tự tắt bảo vệ ở ${limit}°C` : 'Máy chưa gửi nhiệt độ.');
  } else {
    const tone = temp < limit - 25 ? 'good' : (temp < limit - 10 ? 'warn' : 'bad');
    const word = tone === 'good' ? 'Mát' : (tone === 'warn' ? 'Ấm' : 'Nóng');
    setPlainTile('#ovTempState', '#ovTempDetail', word, tone, `${temp.toFixed(0)}°C · tự tắt bảo vệ ở ${limit}°C`);
  }

  // Chuyển động
  const measured = isSim ? effectiveRenderFps : (status.actualFps != null ? Number(status.actualFps) : null);
  if (!displayOn) {
    setPlainTile('#ovMotionState', '#ovMotionDetail', 'Tắt', '', 'Màn hình đang tắt.');
  } else if (isStaticImage) {
    setPlainTile('#ovMotionState', '#ovMotionDetail', 'Ảnh tĩnh', 'good', 'Đang chiếu một ảnh, không cần chuyển động.');
  } else if (!playing) {
    setPlainTile('#ovMotionState', '#ovMotionDetail', 'Tạm dừng', '', 'Bấm nút phát để chạy tiếp.');
  } else if (measured == null || !Number.isFinite(measured)) {
    setPlainTile('#ovMotionState', '#ovMotionDetail', 'Đang đo…', '', `Mục tiêu ${effectiveRenderFps} hình/giây.`);
  } else {
    const goal = isVideo || isAquarium ? effectiveRenderFps : targetFps;
    const ratio = goal > 0 ? measured / goal : 1;
    const tone = ratio >= 0.9 ? 'good' : (ratio >= 0.7 ? 'warn' : 'bad');
    const word = tone === 'good' ? 'Mượt' : (tone === 'warn' ? 'Hơi giật' : 'Giật');
    const detail = tone === 'good'
      ? `${Math.round(measured)} hình/giây, không bị giật`
      : `${Math.round(measured)}/${goal} hình/giây · thử chế độ nhẹ hơn`;
    setPlainTile('#ovMotionState', '#ovMotionDetail', word, tone, detail);
  }

  // Dòng ngữ cảnh trên tên media
  const contextEl = document.querySelector('#ovContext');
  if (contextEl) {
    let context = !displayOn ? 'Màn hình đang tắt' : (playing || isStaticImage ? 'Đang chiếu' : 'Đã tạm dừng');
    if (status.activePlaylistId && status.activePlaylistTotal > 0) {
      context += ` · ${status.activePlaylistIndex + 1}/${status.activePlaylistTotal} trong “${status.activePlaylistName || 'Danh sách phát'}”`;
    } else if (isAquarium) {
      context += ' · hồ cá tự vẽ';
    }
    if (displayOn && !isStaticImage && !isVideo && !isAquarium) context = 'Xem trước';
    contextEl.textContent = context;
  }

  // Nút phát / tạm dừng / trước / sau
  const hasPlaylist = Boolean(status.activePlaylistId && status.activePlaylistTotal > 0);
  const playBtn = document.querySelector('#ovPlayBtn');
  const playIcon = document.querySelector('#ovPlayIcon');
  if (playBtn) {
    const showPause = playing && displayOn;
    playBtn.setAttribute('aria-label', showPause ? 'Tạm dừng' : 'Phát');
    playBtn.dataset.playing = showPause ? '1' : '0';
    playBtn.disabled = !displayOn || isStaticImage;
    if (playIcon) {
      playIcon.innerHTML = showPause
        ? '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>'
        : '<path d="M7 4.5v15l13-7.5z"/>';
    }
  }
  document.querySelectorAll('#ovPrevBtn, #ovNextBtn').forEach((btn) => {
    btn.disabled = !hasPlaylist;
    btn.title = hasPlaylist ? btn.getAttribute('aria-label') : 'Chỉ dùng khi đang phát một danh sách';
  });

  // Wi-Fi
  const wifiEl = document.querySelector('#ovWifiLine');
  const wifiDot = document.querySelector('#ovWifiDot');
  if (wifiEl) {
    const offline = (status.networkMode || 'CONFIG') === 'DISPLAY';
    const clients = status.apClientCount ?? 0;
    wifiEl.textContent = offline
      ? 'Wi‑Fi đang tắt · nhấn nút EN trên máy để bật lại'
      : `Wi‑Fi “${status.ap || 'HOLOCUBE'}” · ${clients} thiết bị · tự tắt sau 30 giây khi không ai dùng`;
    if (wifiDot) wifiDot.className = offline ? 'status-dot is-sim' : 'status-dot';
  }
}

function renderFlashStorageTelemetry(status, storage) {
  const storageEl = document.querySelector('#storageValue');
  const barEl = document.querySelector('#storageProgressBar');
  const pctEl = document.querySelector('#mediaFsPctLabel');
  const noteEl = document.querySelector('#storageCapacityNote');
  const totalEl = document.querySelector('#flashTotalVal');
  const fwEl = document.querySelector('#flashFirmwareVal');
  const webEl = document.querySelector('#flashWebVal');
  const mediaPartEl = document.querySelector('#flashMediaPartVal');
  const mediaUsageEl = document.querySelector('#flashMediaUsageVal');
  const uploadLimEl = document.querySelector('#flashUploadLimitVal');

  const fl = status?.flash || null;
  const numOrNull = (v) => (v != null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);

  const flashTotal = numOrNull(fl?.totalBytes);
  const fwBytes = numOrNull(fl?.firmwareBytes);
  const fwPart = numOrNull(fl?.firmwarePartitionBytes);
  const webPart = numOrNull(fl?.webPartitionBytes);
  const webFsTotal = numOrNull(fl?.webFsTotalBytes);
  const webFsUsed = numOrNull(fl?.webFsUsedBytes);
  const mediaPart = numOrNull(fl?.mediaPartitionBytes);
  const mediaFsTotal = numOrNull(fl?.mediaFsTotalBytes);
  const mediaUsed = numOrNull(fl?.mediaUsedBytes) ?? numOrNull(storage?.usedBytes);
  const mediaFree = numOrNull(fl?.mediaFreeBytes) ?? (mediaFsTotal != null && mediaUsed != null ? Math.max(0, mediaFsTotal - mediaUsed) : null);
  const maxUpload = numOrNull(fl?.maxUploadBytes) ?? numOrNull(storage?.maxUploadBytes);
  const itemCount = numOrNull(fl?.itemCount) ?? numOrNull(storage?.itemCount);

  if (storageEl) {
    if (mediaUsed != null && mediaFsTotal != null) {
      storageEl.textContent = `${formatBytes(mediaUsed)} / ${formatBytes(mediaFsTotal)}`;
    } else if (itemCount != null && itemCount > 0 && mediaUsed != null) {
      storageEl.textContent = `${itemCount} mục · ${formatBytes(mediaUsed)}`;
    } else {
      storageEl.textContent = status?.storageUsed || 'TBD';
    }
  }

  const barDenom = mediaFsTotal && mediaFsTotal > 0 ? mediaFsTotal : (maxUpload && maxUpload > 0 ? maxUpload : 0);
  if (barEl) {
    if (barDenom > 0 && mediaUsed != null) {
      const pct = Math.min(100, (mediaUsed / barDenom) * 100);
      barEl.style.width = `${pct.toFixed(1)}%`;
      barEl.className = `hw-bar-fill is-flash${pct >= 90 ? ' is-high' : (pct >= 75 ? ' is-warn' : '')}`;
      if (pctEl) pctEl.textContent = `${pct.toFixed(1)}%`;
    } else {
      barEl.style.width = '0%';
      barEl.className = 'hw-bar-fill is-flash';
      if (pctEl) pctEl.textContent = 'N/A';
    }
  }

  if (noteEl) {
    if (maxUpload != null && mediaFsTotal != null) {
      noteEl.textContent = `${itemCount ?? 0} mục · Giới hạn upload an toàn: ${formatBytes(maxUpload)} (trừ vùng dự phòng catalog)`;
    } else if (maxUpload != null) {
      noteEl.textContent = `Giới hạn upload firmware: ${formatBytes(maxUpload)}`;
    } else {
      noteEl.textContent = 'Giới hạn lưu trữ lấy từ API firmware';
    }
  }

  if (totalEl) totalEl.textContent = flashTotal != null ? formatBytes(flashTotal) : 'N/A';
  if (fwEl) {
    if (fwBytes != null && fwPart != null && fwPart > 0) {
      fwEl.textContent = `${formatBytes(fwBytes)} / ${formatBytes(fwPart)} part`;
    } else if (fwBytes != null) {
      fwEl.textContent = formatBytes(fwBytes);
    } else {
      fwEl.textContent = 'N/A';
    }
  }
  if (webEl) {
    if (webPart != null && webPart > 0) {
      webEl.textContent = webFsTotal != null && webFsTotal > 0
        ? `${formatBytes(webPart)} part · FS ${formatBytes(webFsUsed ?? 0)}/${formatBytes(webFsTotal)}`
        : `${formatBytes(webPart)} part`;
    } else {
      webEl.textContent = 'N/A';
    }
  }
  if (mediaPartEl) {
    if (mediaPart != null && mediaPart > 0) {
      mediaPartEl.textContent = mediaFsTotal != null && mediaFsTotal > 0
        ? `${formatBytes(mediaPart)} part · FS ${formatBytes(mediaFsTotal)}`
        : `${formatBytes(mediaPart)} part`;
    } else if (mediaFsTotal != null && mediaFsTotal > 0) {
      mediaPartEl.textContent = `FS ${formatBytes(mediaFsTotal)}`;
    } else {
      mediaPartEl.textContent = 'N/A';
    }
  }
  if (mediaUsageEl) {
    if (mediaUsed != null && mediaFree != null) {
      mediaUsageEl.textContent = `${formatBytes(mediaUsed)} / trống ${formatBytes(mediaFree)}`;
    } else if (mediaUsed != null) {
      mediaUsageEl.textContent = formatBytes(mediaUsed);
    } else {
      mediaUsageEl.textContent = 'N/A';
    }
  }
  if (uploadLimEl) {
    uploadLimEl.textContent = maxUpload != null ? formatBytes(maxUpload) : 'Chưa xác định';
  }

  const countText = itemCount != null ? (itemCount > 0 ? `${itemCount} ảnh/video đã lưu` : 'Chưa có ảnh/video nào') : '';
  if (mediaFree != null) {
    const usedPct = mediaFsTotal ? ((mediaUsed ?? 0) / mediaFsTotal) * 100 : 0;
    const tone = usedPct >= 90 ? 'bad' : (usedPct >= 75 ? 'warn' : '');
    const word = usedPct >= 90 ? 'Sắp đầy' : `Còn ${formatBytes(mediaFree)}`;
    const detail = [countText, usedPct >= 90 ? `còn ${formatBytes(mediaFree)}, nên xóa bớt` : ''].filter(Boolean).join(' · ');
    setPlainTile('#ovStorageState', '#ovStorageDetail', word, tone, detail || 'Dung lượng cho ảnh và video');
  } else {
    setPlainTile('#ovStorageState', '#ovStorageDetail', 'Chưa rõ', '', countText || 'Máy chưa gửi dung lượng.');
  }
}

let telemetryPollTimerId = 0;
let telemetryPollController = null;
let telemetryInFlightPromise = null;
let consecutivePollErrors = 0;
let consecutiveTransportErrors = 0;
let mediaMutationActive = false;
let mediaLibraryRevision = 0;
let latestStatusCache = null;
let latestStatusFetchedAt = 0;
let latestStorageCache = null;
let latestStorageFetchedAt = 0;
const TELEMETRY_POLL_ACTIVE_MS = 5000;
const TELEMETRY_POLL_INACTIVE_VIEW_MS = 20000;
const TELEMETRY_POLL_ERROR_MAX_MS = 15000;
const TELEMETRY_FAILURE_LIMIT = 3;
const TRANSPORT_FAILURE_LIMIT = 2;

function stopTelemetryPolling() {
  if (telemetryPollTimerId) {
    clearTimeout(telemetryPollTimerId);
    telemetryPollTimerId = 0;
  }
}

function scheduleTelemetryPolling() {
  stopTelemetryPolling();
  if (document.hidden || mediaMutationActive || consecutivePollErrors >= TELEMETRY_FAILURE_LIMIT) return;
  const onOverview = !overviewView.hidden;
  let delay = onOverview ? TELEMETRY_POLL_ACTIVE_MS : TELEMETRY_POLL_INACTIVE_VIEW_MS;
  if (consecutivePollErrors > 0) {
    const backoff = Math.min(TELEMETRY_POLL_ERROR_MAX_MS, TELEMETRY_POLL_ACTIVE_MS * (consecutivePollErrors + 1));
    delay = onOverview ? backoff : Math.max(TELEMETRY_POLL_INACTIVE_VIEW_MS, backoff);
  }
  telemetryPollTimerId = setTimeout(async () => {
    telemetryPollTimerId = 0;
    if (document.hidden) return;
    if (typeof encodeState !== 'undefined' && (encodeState.encoding || encodeState.saving)) {
      scheduleTelemetryPolling();
      return;
    }
    await refreshStatus({ fromPoll: true });
    scheduleTelemetryPolling();
  }, delay);
}

function beginMediaMutation() {
  if (mediaMutationActive) return false;
  mediaMutationActive = true;
  ++mediaLibraryRevision;
  stopTelemetryPolling();
  telemetryPollController?.abort();
  cancelDashboardMjpegLoad();
  if (mediaState.previewController) clearMediaPreviewFrames();
  return true;
}

function finishMediaMutation() {
  mediaMutationActive = false;
  scheduleTelemetryPolling();
}

function storageFromStatus(status) {
  if (!status?.flash) return null;
  const flash = status.flash;
  return {
    used: status.storageUsed || formatBytes(flash.mediaUsedBytes || 0),
    usedBytes: Number(flash.mediaUsedBytes) || 0,
    itemCount: Number(flash.itemCount) || 0,
    capacity: formatBytes(flash.mediaFsTotalBytes || 0),
    capacityBytes: flash.mediaFsTotalBytes != null ? Number(flash.mediaFsTotalBytes) : null,
    freeBytes: flash.mediaFreeBytes != null ? Number(flash.mediaFreeBytes) : null,
    maxUploadBytes: flash.maxUploadBytes != null ? Number(flash.maxUploadBytes) : null,
    safeUploadBudgetBytes: flash.safeUploadBudgetBytes != null ? Number(flash.safeUploadBudgetBytes) : null,
    simulation: Boolean(status.simulation)
  };
}

function applyTelemetryStatus(status, storage = storageFromStatus(status)) {
  const telemetrySig = `${status?.ap || ''}|${status?.apIp || ''}|${status?.apConfiguredIp || ''}|${status?.networkState || ''}|${status?.networkMode || ''}|${status?.networkTransitionReason || ''}|${Boolean(status?.apPendingRestart)}`;
  const wasDisconnected = consecutivePollErrors > 0 || (
    typeof HoloCubeAdapter.getTransportMode === 'function' &&
    HoloCubeAdapter.getTransportMode() !== 'simulation' &&
    typeof HoloCubeAdapter.isHardwareConnected === 'function' &&
    !HoloCubeAdapter.isHardwareConnected()
  );
  latestStatusCache = status;
  latestStatusFetchedAt = Date.now();
  consecutivePollErrors = 0;
  consecutiveTransportErrors = 0;
  if (storage) {
    latestStorageCache = storage;
    latestStorageFetchedAt = latestStatusFetchedAt;
  }
  const isSim = Boolean(status?.simulation) || HoloCubeAdapter.getTransportMode() === 'simulation';
  try {
    renderStatus(status);
    if (typeof syncNetworkUiOnBackendUpdate === 'function') {
      syncNetworkUiOnBackendUpdate(status, { wasDisconnected, telemetrySig });
    }
    renderFlashStorageTelemetry(status, storage);
    if (typeof updateMediaStatusBanner === 'function') updateMediaStatusBanner(status, storage);
    if (typeof syncEncodeStorageLimit === 'function') syncEncodeStorageLimit(storage);
    updateTransportIndicators(true, null, isSim);
  } catch (error) {
    console.error('Dashboard render failed after a valid REST response', error);
    updateTransportIndicators(true, error?.message, isSim, 'ui');
  }
}

async function refreshStatus({ fromPoll = false } = {}) {
  if (mediaMutationActive) return null;
  if (telemetryInFlightPromise) {
    if (fromPoll) return null;
    if (!telemetryPollController?.signal.aborted) return telemetryInFlightPromise;
    await telemetryInFlightPromise;
    return refreshStatus();
  }
  const controller = new AbortController();
  telemetryPollController = controller;
  telemetryInFlightPromise = (async () => {
    try {
      const status = await HoloCubeAdapter.getStatus(controller.signal);
      if (controller.signal.aborted) return null;
      let storage = storageFromStatus(status);
      if (!storage) {
        try {
          storage = await HoloCubeAdapter.getStorage(controller.signal);
        } catch (_) {
          storage = null;
        }
      }
      if (controller.signal.aborted) return null;
      applyTelemetryStatus(status, storage);
      return status;
    } catch (err) {
      if (controller?.signal.aborted) return null;
      const thermal = err?.code === 'THERMAL_SHUTDOWN';
      const transport = err?.code === 'TIMEOUT' || err?.code === 'DISCONNECTED';
      consecutiveTransportErrors = transport ? consecutiveTransportErrors + 1 : 0;
      consecutivePollErrors = thermal ? TELEMETRY_FAILURE_LIMIT
        : Math.min(TELEMETRY_FAILURE_LIMIT, consecutivePollErrors + 1);
      if (consecutivePollErrors >= TELEMETRY_FAILURE_LIMIT) stopTelemetryPolling();
      const isSim = HoloCubeAdapter.getTransportMode() === 'simulation';
      const offline = consecutiveTransportErrors >= TRANSPORT_FAILURE_LIMIT;
      const issue = thermal ? 'thermal' : transport ? (offline ? '' : 'checking') : 'api';
      updateTransportIndicators(false, err?.message, isSim, issue);
      if ((thermal || offline) && typeof stopDashboardMjpeg === 'function') stopDashboardMjpeg();
      return null;
    } finally {
      telemetryPollController = null;
      telemetryInFlightPromise = null;
      if (!fromPoll) scheduleTelemetryPolling();
    }
  })();
  return telemetryInFlightPromise;
}

async function resumeTelemetry() {
  if (telemetryPollController?.signal.aborted) await telemetryInFlightPromise;
  if (document.hidden) return null;
  consecutivePollErrors = 0;
  consecutiveTransportErrors = 0;
  return refreshStatus();
}

window.addEventListener('online', () => {
  if (consecutivePollErrors > 0) void resumeTelemetry();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopTelemetryPolling();
    telemetryPollController?.abort();
    if (typeof stopDashboardMjpegTimer === 'function') stopDashboardMjpegTimer();
    cancelDashboardMjpegLoad();
    if (typeof clearMediaPreviewFrames === 'function') clearMediaPreviewFrames();
    if (typeof videoState !== 'undefined' && videoState.el && !videoState.el.paused) videoState.el.pause();
    if (typeof stopVideoLoop === 'function') stopVideoLoop();
    if (typeof stopEncodedPreview === 'function') stopEncodedPreview();
  } else {
    resumeTelemetry().then((st) => {
      if (st && !overviewView.hidden && typeof syncDashboardMjpeg === 'function' && st.activeMediaKind === 'video' && st.activeMediaId) {
        syncDashboardMjpeg(st);
      }
      if (typeof updateMediaPreviewPanel === 'function' && !mediaView.hidden) void updateMediaPreviewPanel();
    });
  }
});

function switchView(viewName) {
  const targetView = ['overview', 'media', 'studio', 'playlist', 'network'].includes(viewName) ? viewName : 'overview';
  if (targetView !== 'overview' && typeof stopDashboardMjpegTimer === 'function') {
    stopDashboardMjpegTimer();
  }
  if (targetView !== 'studio') {
    if (typeof cancelScheduledEditorRender === 'function') cancelScheduledEditorRender();
    if (typeof videoState !== 'undefined' && videoState.el && !videoState.el.paused) {
      videoState.el.pause();
    }
    if (typeof stopVideoLoop === 'function') stopVideoLoop();
    if (typeof stopEncodedPreview === 'function') stopEncodedPreview();
  }
  if (targetView !== 'media') {
    if (typeof clearMediaPreviewFrames === 'function') clearMediaPreviewFrames();
    else if (typeof stopMediaPreviewVideo === 'function') stopMediaPreviewVideo();
  }
  overviewView.hidden = targetView !== 'overview';
  syncAquariumPreview();
  if (overviewView.hidden) cancelDashboardMjpegLoad();
  mediaView.hidden = targetView !== 'media';
  studioView.hidden = targetView !== 'studio';
  playlistView.hidden = targetView !== 'playlist';
  networkView.hidden = targetView !== 'network';
  navItems.forEach((navItem) => navItem.classList.toggle('is-active', navItem.dataset.view === targetView));
  const activeNav = document.querySelector(`.nav-item[data-view="${targetView}"] span`);
  if (activeNav) breadcrumbCurrent.textContent = activeNav.textContent;
  setSidebarOpen(false);
  if (targetView === 'overview') {
    if (consecutivePollErrors > 0 || Date.now() - latestStatusFetchedAt > 2500 || !latestStatusCache) {
      refreshStatus();
    } else if (latestStatusCache.activeMediaKind === 'video' && latestStatusCache.activeMediaId && typeof syncDashboardMjpeg === 'function') {
      syncDashboardMjpeg(latestStatusCache);
    }
  }
  if (targetView === 'media' && typeof refreshMediaLibrary === 'function') {
    refreshMediaLibrary();
  }
  if (targetView === 'studio' && typeof refreshEncodeStorageLimit === 'function') {
    if (latestStorageCache && (Date.now() - latestStorageFetchedAt) < 10000) {
      syncEncodeStorageLimit(latestStorageCache);
    } else {
      refreshEncodeStorageLimit();
    }
  }
  if (targetView === 'playlist' && typeof refreshPlaylistView === 'function') {
    refreshPlaylistView();
  }
  if (targetView === 'network' && typeof refreshNetworkView === 'function') {
    refreshNetworkView();
  }
  if (typeof scheduleTelemetryPolling === 'function') {
    scheduleTelemetryPolling();
  }
}

if (connectionRetryBtn) {
  connectionRetryBtn.addEventListener('click', async () => {
    const ok = await resumeTelemetry();
    if (ok) showToast('Đã kết nối lại ESP32 REST API.');
    else showToast('Vẫn chưa kết nối được thiết bị ESP32.');
  });
}

navItems.forEach((item) => {
  item.addEventListener('click', () => {
    const view = item.dataset.view;
    if (['overview', 'media', 'studio', 'playlist', 'network'].includes(view)) {
      switchView(view);
      return;
    }
    setSidebarOpen(false);
    showToast(`Chưa triển khai: trang ${item.querySelector('span').textContent} chưa thuộc phạm vi hiện tại.`);
  });
});

document.querySelector('#openMediaButton').addEventListener('click', () => switchView('media'));
document.querySelector('#mediaImportToStudioBtn').addEventListener('click', () => switchView('studio'));
document.querySelector('#mediaEmptyToStudioBtn').addEventListener('click', () => switchView('studio'));
aquariumButton?.addEventListener('click', async () => {
  const enable = aquariumButton.getAttribute('aria-pressed') !== 'true';
  aquariumButton.disabled = true;
  try {
    await HoloCubeAdapter.setAquarium(enable);
    await refreshStatus();
    showToast(enable ? 'Đã bật hồ cá.' : 'Đã quay lại nội dung trước đó.');
  } catch (err) {
    showToast(err?.message || 'Không đổi được chế độ Aquarium.');
  } finally {
    aquariumButton.disabled = false;
  }
});

resetMediaButton.addEventListener('click', async () => {
  try {
    await HoloCubeAdapter.clearMediaPreview();
    await refreshStatus();
    showToast('Đã khôi phục hologram mặc định.');
  } catch (err) {
    showToast(err?.message || 'Lỗi khi khôi phục mặc định.');
  }
});

async function runOverviewTransport(button, action, failMessage) {
  if (!button) return;
  button.disabled = true;
  try {
    await action();
    await refreshStatus();
  } catch (err) {
    showToast(err?.message || failMessage);
    button.disabled = false;
  }
}
document.querySelector('#ovPlayBtn')?.addEventListener('click', (event) => {
  const btn = event.currentTarget;
  runOverviewTransport(btn, () => (btn.dataset.playing === '1' ? HoloCubeAdapter.pause() : HoloCubeAdapter.play()),
    'Không đổi được trạng thái phát.');
});
document.querySelector('#ovPrevBtn')?.addEventListener('click', (event) => {
  runOverviewTransport(event.currentTarget, () => HoloCubeAdapter.prevPlaylistItem(), 'Không chuyển được về mục trước.');
});
document.querySelector('#ovNextBtn')?.addEventListener('click', (event) => {
  runOverviewTransport(event.currentTarget, () => HoloCubeAdapter.nextPlaylistItem(), 'Không chuyển được sang mục tiếp theo.');
});

if (menuButton) {
  menuButton.addEventListener('click', () => setSidebarOpen(!sidebar.classList.contains('is-open')));
}
if (sidebarBackdrop) {
  sidebarBackdrop.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });
  sidebarBackdrop.addEventListener('touchstart', (event) => {
    event.stopPropagation();
  }, { passive: true });
  sidebarBackdrop.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    setSidebarOpen(false);
  });
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && isCollapsedSidebarMode() && sidebar.classList.contains('is-open')) {
    event.preventDefault();
    setSidebarOpen(false, { restoreFocus: true });
  }
});
if (sidebarCollapseMedia && typeof sidebarCollapseMedia.addEventListener === 'function') {
  sidebarCollapseMedia.addEventListener('change', (event) => {
    if (!event.matches) setSidebarOpen(false);
  });
}
document.querySelector('#previewButton').addEventListener('click', () => {
  previewStage.classList.add('is-active');
  showToast(HoloCubeAdapter.getTransportMode() === 'simulation'
    ? 'Preview đang chạy ở chế độ mô phỏng (SIMULATION).'
    : 'Preview đồng bộ trạng thái ESP32.');
  setTimeout(() => previewStage.classList.remove('is-active'), 2200);
});

function scheduleBrightnessCommit(value) {
  const val = Math.max(0, Math.min(100, Number(value) || 0));
  const c = brightnessCommit;
  document.querySelector('#brightnessValue').textContent = `${val}%`;
  document.querySelector('#brightnessInput').value = val;
  if (!previewStage.classList.contains('is-display-off')) setPreviewDimmer(val);
  c.value = val;
  c.pending = val;
  clearTimeout(c.timer);
  c.timer = setTimeout(flushBrightnessCommit, 120);
}

// Sends at most one request at a time; values dragged meanwhile collapse into the next request.
async function flushBrightnessCommit() {
  const c = brightnessCommit;
  c.timer = 0;
  if (c.inFlight || c.pending == null) return;
  const val = c.pending;
  c.pending = null;
  c.inFlight = true;
  let saved = false;
  try {
    await HoloCubeAdapter.setBrightness(val);
    saved = true;
  } catch (err) {
    showToast(err?.message || 'Không thể lưu độ sáng LCD.');
  } finally {
    c.inFlight = false;
  }
  if (c.pending != null) {
    flushBrightnessCommit();
    return;
  }
  // A status poll that started before this POST may still report the old value; after a failure, show the device's value.
  c.holdUntil = saved ? Date.now() + BRIGHTNESS_HOLD_MS : 0;
  if (!c.dragging) void refreshStatus();
}

const brightnessInputEl = document.querySelector('#brightnessInput');
brightnessInputEl.addEventListener('input', (event) => {
  scheduleBrightnessCommit(event.target.value);
});
brightnessInputEl.addEventListener('pointerdown', () => {
  brightnessCommit.dragging = true;
  const release = () => {
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    brightnessCommit.dragging = false;
    const c = brightnessCommit;
    if (!c.inFlight && c.pending == null && !c.timer) void refreshStatus();
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
});

document.querySelector('#fullscreenButton').addEventListener('click', async () => {
  if (document.fullscreenEnabled && previewStage.requestFullscreen) {
    try { await previewStage.requestFullscreen(); } catch { showToast('Không thể mở toàn màn hình trên trình duyệt này.'); }
  } else showToast('Fullscreen không được hỗ trợ trong preview này.');
});

function openAdvancedSettings() {
  switchView('overview');
  const sec = document.querySelector('#advancedSettingsSection');
  if (sec) {
    sec.open = true;
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

document.querySelector('#detailsButton').addEventListener('click', openAdvancedSettings);
document.querySelector('#settingsButton').addEventListener('click', openAdvancedSettings);
document.querySelector('.more-button').addEventListener('click', openAdvancedSettings);
document.querySelector('.avatar').addEventListener('click', () => {
  showToast(HoloCubeAdapter.getTransportMode() === 'simulation'
    ? 'SIMULATION · Chạy giả lập IndexedDB & Mock API.'
    : 'REST Mode · Kết nối trực tiếp API thiết bị ESP32.');
});

// --- Phase 3: Holo Studio Image Editor (240x240 Offline Canvas) ---
const EDITOR_SIZE = 240;
const editorCanvas = document.querySelector('#editorCanvas');
const editorCtx = editorCanvas.getContext('2d', { willReadFrequently: true });
const studioFileInput = document.querySelector('#studioFileInput');
const studioDropzone = document.querySelector('#studioDropzone');
const studioEmptyHint = document.querySelector('#studioEmptyHint');
const studioFileName = document.querySelector('#studioFileName');
const studioMeta = document.querySelector('#studioMeta');
const studioGridOverlay = document.querySelector('#studioGridOverlay');
const studioGridToggle = document.querySelector('#studioGridToggle');
const studioSafeZoneOverlay = document.querySelector('#studioSafeZoneOverlay');
const studioSafeZoneToggle = document.querySelector('#studioSafeZoneToggle');
const studioRgb565Toggle = document.querySelector('#studioRgb565Toggle');
const studioImageCompareBar = document.querySelector('#studioImageCompareBar');
const imageCompareQualityInput = document.querySelector('#imageCompareQualityInput');
const imageCompareQualityVal = document.querySelector('#imageCompareQualityVal');
const imageCompareBtn = document.querySelector('#imageCompareBtn');
const videoTimelinePanel = document.querySelector('#videoTimelinePanel');
const videoPlayBtn = document.querySelector('#videoPlayBtn');
const videoTrimPreviewBtn = document.querySelector('#videoTrimPreviewBtn');
const videoLoopBtn = document.querySelector('#videoLoopBtn');
const videoResetTrimBtn = document.querySelector('#videoResetTrimBtn');
const videoStartLabel = document.querySelector('#videoStartLabel');
const videoEndLabel = document.querySelector('#videoEndLabel');
const videoSpanLabel = document.querySelector('#videoSpanLabel');
const videoCurrentLabel = document.querySelector('#videoCurrentLabel');
const timelineTrack = document.querySelector('#timelineTrack');
const timelineThumbs = document.querySelector('#timelineThumbs');
const timelineMaskLeft = document.querySelector('#timelineMaskLeft');
const timelineMaskRight = document.querySelector('#timelineMaskRight');
const timelineSelection = document.querySelector('#timelineSelection');
const timelineHandleLeft = document.querySelector('#timelineHandleLeft');
const timelineHandleRight = document.querySelector('#timelineHandleRight');
const timelinePlayhead = document.querySelector('#timelinePlayhead');

const MAX_TRIM_SECONDS = 5;
const MIN_TRIM_SECONDS = 0.2;
const TIMELINE_THUMB_COUNT = 7;

const editorState = {
  sourceImage: null,
  sourceType: null,
  sourceMediaId: null,
  fileName: 'Chưa chọn nội dung',
  fit: 'contain',
  rotation: 0,
  flipX: false,
  flipY: false,
  zoom: 100,
  panX: 0,
  panY: 0,
  sharpness: 0,
  brightness: 0,
  contrast: 0,
  saturation: 100,
  blackCrush: 0,
  preset: 'none',
  shadowMode: 'detail',
  rgb565Preview: false
};

// Reusable per-pixel buffers & resized geometry cache to prevent GC churn and redundant 240x240 resizes.
const studioLumaBuf = new Float32Array(EDITOR_SIZE * EDITOR_SIZE);
const studioBasePixels = new Uint8ClampedArray(EDITOR_SIZE * EDITOR_SIZE * 4);
const studioWorkImageData = editorCtx.createImageData(EDITOR_SIZE, EDITOR_SIZE);
const studioGeomCache = { key: null, imgW: 0, imgH: 0 };
let studioExportCanvas = null;
let studioExportCtx = null;
let studioUserRenderCanvas = null;
let studioUserRenderCtx = null;
let editorRenderRafId = 0;
let editorRenderPending = false;

function ensureStudioUserRenderCtx() {
  if (!studioUserRenderCanvas) {
    studioUserRenderCanvas = document.createElement('canvas');
    studioUserRenderCanvas.width = EDITOR_SIZE;
    studioUserRenderCanvas.height = EDITOR_SIZE;
    studioUserRenderCtx = studioUserRenderCanvas.getContext('2d', { willReadFrequently: true });
  }
  return studioUserRenderCtx;
}

// Separates User Transform (rendered upright) from Device Output Transform (Pepper's Ghost flipY applied once at export).
function renderDeviceExportFrame(img, isVideo, exportCtx, stateOverride = null) {
  const userCtx = ensureStudioUserRenderCtx();
  const info = renderSourceToContext(img, isVideo, userCtx, stateOverride);
  exportCtx.save();
  exportCtx.setTransform(1, 0, 0, 1, 0, 0);
  exportCtx.fillStyle = '#000000';
  exportCtx.fillRect(0, 0, EDITOR_SIZE, EDITOR_SIZE);
  if (info.imgW && info.imgH) {
    exportCtx.setTransform(1, 0, 0, -1, 0, EDITOR_SIZE);
    exportCtx.drawImage(studioUserRenderCanvas, 0, 0);
  }
  exportCtx.restore();
  return info;
}

function invalidateStudioGeomCache() {
  studioGeomCache.key = null;
}

function cancelScheduledEditorRender() {
  if (editorRenderRafId) {
    cancelAnimationFrame(editorRenderRafId);
    editorRenderRafId = 0;
  }
  editorRenderPending = false;
}

function flushEditorRender() {
  if (!editorRenderPending && !editorRenderRafId) return;
  cancelScheduledEditorRender();
  renderEditorCanvas();
}

function scheduleEditorRender() {
  editorRenderPending = true;
  if (editorRenderRafId) return;
  editorRenderRafId = requestAnimationFrame(() => {
    editorRenderRafId = 0;
    if (!editorRenderPending) return;
    editorRenderPending = false;
    renderEditorCanvas();
  });
}

function applyRgb565Simulation(ctx) {
  const frame = ctx.getImageData(0, 0, EDITOR_SIZE, EDITOR_SIZE);
  const data = frame.data;
  for (let i = 0; i < data.length; i += 4) {
    const r5 = data[i] >> 3;
    const g6 = data[i + 1] >> 2;
    const b5 = data[i + 2] >> 3;
    data[i] = (r5 << 3) | (r5 >> 2);
    data[i + 1] = (g6 << 2) | (g6 >> 4);
    data[i + 2] = (b5 << 3) | (b5 >> 2);
  }
  ctx.putImageData(frame, 0, 0);
}

function getCleanExportCanvas({ deviceFlipY = false } = {}) {
  flushEditorRender();
  if (!deviceFlipY && !editorState.rgb565Preview) return editorCanvas;
  if (!studioExportCanvas) {
    studioExportCanvas = document.createElement('canvas');
    studioExportCanvas.width = EDITOR_SIZE;
    studioExportCanvas.height = EDITOR_SIZE;
    studioExportCtx = studioExportCanvas.getContext('2d', { willReadFrequently: true });
  }
  const isVideo = editorState.sourceType === 'video';
  if (deviceFlipY) {
    renderDeviceExportFrame(editorState.sourceImage, isVideo, studioExportCtx);
  } else {
    renderSourceToContext(editorState.sourceImage, isVideo, studioExportCtx);
  }
  return studioExportCanvas;
}

const videoState = {
  cancelImport: null,
  el: null,
  objectUrl: null,
  fileSize: 0,
  duration: 0,
  trimStart: 0,
  trimEnd: 0,
  trimPreview: true,
  loop: true,
  rafId: 0,
  thumbJobId: 0
};

const gifState = {
  gif: null,
  compositor: null,
  currentTimeSec: 0,
  playing: false,
  lastTickAt: 0
};

function defaultEditorAdjustments() {
  return {
    fit: 'contain',
    rotation: 0,
    flipX: false,
    flipY: false,
    zoom: 100,
    panX: 0,
    panY: 0,
    sharpness: 0,
    brightness: 0,
    contrast: 0,
    saturation: 100,
    blackCrush: 0,
    preset: 'none',
    shadowMode: 'detail'
  };
}

function syncEditorControls() {
  document.querySelector('#studioZoom').value = editorState.zoom;
  document.querySelector('#studioZoomVal').textContent = `${editorState.zoom}%`;
  const sharpInput = document.querySelector('#studioSharpness');
  const sharpVal = document.querySelector('#studioSharpVal');
  if (sharpInput) sharpInput.value = editorState.sharpness;
  if (sharpVal) sharpVal.textContent = `${editorState.sharpness}%`;
  document.querySelector('#studioBrightness').value = editorState.brightness;
  document.querySelector('#studioBrightVal').textContent = editorState.brightness;
  document.querySelector('#studioContrast').value = editorState.contrast;
  document.querySelector('#studioContrastVal').textContent = editorState.contrast;
  document.querySelector('#studioSaturation').value = editorState.saturation;
  document.querySelector('#studioSatVal').textContent = `${editorState.saturation}%`;
  document.querySelector('#studioBlackCrush').value = editorState.blackCrush;
  document.querySelector('#studioBlackVal').textContent = editorState.blackCrush;
  document.querySelector('#studioFlipX').setAttribute('aria-pressed', String(editorState.flipX));
  document.querySelector('#studioFlipY').setAttribute('aria-pressed', String(editorState.flipY));
  document.querySelectorAll('#studioFitGroup button').forEach((btn) => btn.classList.toggle('is-selected', btn.dataset.fit === editorState.fit));
  document.querySelectorAll('#studioPresetGroup button').forEach((btn) => btn.classList.toggle('is-selected', btn.dataset.preset === editorState.preset));
  document.querySelectorAll('#studioShadowGroup button').forEach((btn) => btn.classList.toggle('is-selected', btn.dataset.shadow === editorState.shadowMode));
}

function applyPostResizeSharpness(data, sharpnessPct) {
  const amt = Math.max(0, Math.min(100, Number(sharpnessPct) || 0));
  if (amt <= 0) return;

  const w = EDITOR_SIZE;
  const h = EDITOR_SIZE;
  const total = w * h;
  for (let p = 0, i = 0; p < total; p += 1, i += 4) {
    studioLumaBuf[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  }

  const gain = (amt / 100) * 1.35;
  const coring = 2.5;
  const overshootMargin = 6;

  for (let y = 1; y < h - 1; y += 1) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = rowOff + x;
      const i = p * 4;
      const r0 = data[i];
      const g0 = data[i + 1];
      const b0 = data[i + 2];
      // Protect near-black backdrop & letterbox regions from bright halo fringes.
      if (r0 <= 2 && g0 <= 2 && b0 <= 2) continue;

      const yC = studioLumaBuf[p];
      if (yC <= 1.5) continue;

      const yTL = studioLumaBuf[p - w - 1];
      const yT = studioLumaBuf[p - w];
      const yTR = studioLumaBuf[p - w + 1];
      const yL = studioLumaBuf[p - 1];
      const yR = studioLumaBuf[p + 1];
      const yBL = studioLumaBuf[p + w - 1];
      const yB = studioLumaBuf[p + w];
      const yBR = studioLumaBuf[p + w + 1];
      // Prevent bright-edge ringing into adjacent #000000 void regions.
      if (yT < 6 || yL < 6 || yR < 6 || yB < 6) continue;

      const blurY = (yTL + 2 * yT + yTR + 2 * yL + 4 * yC + 2 * yR + yBL + 2 * yB + yBR) * 0.0625;
      const diff = yC - blurY;
      const absDiff = Math.abs(diff);
      if (absDiff <= coring) continue;

      const cored = diff > 0 ? (diff - coring) : (diff + coring);
      let nextY = yC + cored * gain;

      const minN = Math.min(yC, yTL, yT, yTR, yL, yR, yBL, yB, yBR);
      const maxN = Math.max(yC, yTL, yT, yTR, yL, yR, yBL, yB, yBR);
      const lo = Math.max(0, minN - overshootMargin);
      const hi = Math.min(255, maxN + overshootMargin);
      if (nextY < lo) nextY = lo;
      if (nextY > hi) nextY = hi;

      const scale = nextY / yC;
      data[i] = Math.min(255, Math.max(0, r0 * scale));
      data[i + 1] = Math.min(255, Math.max(0, g0 * scale));
      data[i + 2] = Math.min(255, Math.max(0, b0 * scale));
    }
  }
}

const studioClarityTempBuf = new Float32Array(EDITOR_SIZE * EDITOR_SIZE);
const studioClarityBlurBuf = new Float32Array(EDITOR_SIZE * EDITOR_SIZE);

// Edge-safe 3D volumetric clarity: enhances mid-radius object relief while suppressing dark-border halos.
function applyLocalClarity(data, clarity, blackFloorZero) {
  if (!clarity || clarity <= 0) return;
  const w = EDITOR_SIZE;
  const h = EDITOR_SIZE;
  const total = w * h;
  for (let i = 0, p = 0; p < total; i += 4, p += 1) {
    studioLumaBuf[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.max(0, x - 3);
      const x1 = Math.max(0, x - 2);
      const x2 = Math.max(0, x - 1);
      const x4 = Math.min(w - 1, x + 1);
      const x5 = Math.min(w - 1, x + 2);
      const x6 = Math.min(w - 1, x + 3);
      studioClarityTempBuf[row + x] = (
        studioLumaBuf[row + x0] + 2 * studioLumaBuf[row + x1] + 3 * studioLumaBuf[row + x2] +
        4 * studioLumaBuf[row + x] +
        3 * studioLumaBuf[row + x4] + 2 * studioLumaBuf[row + x5] + studioLumaBuf[row + x6]
      ) * 0.0625;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - 3) * w;
    const y1 = Math.max(0, y - 2) * w;
    const y2 = Math.max(0, y - 1) * w;
    const y3 = y * w;
    const y4 = Math.min(h - 1, y + 1) * w;
    const y5 = Math.min(h - 1, y + 2) * w;
    const y6 = Math.min(h - 1, y + 3) * w;
    for (let x = 0; x < w; x += 1) {
      studioClarityBlurBuf[y3 + x] = (
        studioClarityTempBuf[y0 + x] + 2 * studioClarityTempBuf[y1 + x] + 3 * studioClarityTempBuf[y2 + x] +
        4 * studioClarityTempBuf[y3 + x] +
        3 * studioClarityTempBuf[y4 + x] + 2 * studioClarityTempBuf[y5 + x] + studioClarityTempBuf[y6 + x]
      ) * 0.0625;
    }
  }
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      const p = y * w + x;
      const yC = studioLumaBuf[p];
      if (yC <= 12) continue;
      const minNear = Math.min(
        studioLumaBuf[p - 1], studioLumaBuf[p + 1], studioLumaBuf[p - w], studioLumaBuf[p + w],
        studioLumaBuf[p - 2], studioLumaBuf[p + 2], studioLumaBuf[p - 2 * w], studioLumaBuf[p + 2 * w]
      );
      if (minNear < 7) continue;
      const edgeFade = Math.min(1.0, (minNear - 7) / 18);
      const hiFade = yC > 220 ? Math.max(0, (252 - yC) / 32) : 1.0;
      const diff = yC - studioClarityBlurBuf[p];
      const softDiff = diff / (1 + Math.abs(diff) / 36);
      const asym = softDiff > 0 ? 0.96 : 1.06;
      const nextY = Math.max(0, Math.min(255, yC + softDiff * clarity * asym * edgeFade * hiFade));
      const sc = nextY / yC;
      const i = p * 4;
      const outR = Math.round(Math.min(255, Math.max(0, data[i] * sc)));
      const outG = Math.round(Math.min(255, Math.max(0, data[i + 1] * sc)));
      const outB = Math.round(Math.min(255, Math.max(0, data[i + 2] * sc)));
      if (Math.max(outR, outG, outB) <= blackFloorZero) {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
      } else {
        data[i] = outR;
        data[i + 1] = outG;
        data[i + 2] = outB;
      }
    }
  }
}

function makeStudioToneLut({
  toeEnd = 0, toePower = 1.35, sStrength = 0, pivot = 0.5,
  hiKnee = 0.72, hiPull = 0.18, hiCap = 1.0,
  midGamma = 1.0, shadowLift = 0
}) {
  const lut = new Float32Array(256);
  lut[0] = 0;
  let prev = 0;
  for (let i = 1; i < 256; i += 1) {
    let x = i / 255;
    if (toeEnd > 0 && x < toeEnd) {
      x = toeEnd * Math.pow(x / toeEnd, toePower);
    } else if (midGamma !== 1.0) {
      x = Math.pow(x, midGamma);
    }
    if (shadowLift > 0) {
      const t = Math.min(1, Math.max(0, (x - toeEnd * 0.5) / 0.05));
      const smooth = t * t * (3 - 2 * t);
      x += shadowLift * Math.exp(-Math.pow((x - 0.11) / 0.09, 2)) * smooth;
    }
    if (sStrength > 0) {
      const k = (midGamma !== 1.0 || shadowLift > 0) ? 4.3 : 4.2;
      const s0 = 1 / (1 + Math.exp(k * pivot));
      const s1 = 1 / (1 + Math.exp(-k * (1 - pivot)));
      const s = 1 / (1 + Math.exp(-k * (x - pivot)));
      const sNorm = (s - s0) / (s1 - s0);
      x = x * (1 - sStrength) + sNorm * sStrength;
    }
    if (x > hiKnee) {
      const span = Math.max(0.01, 1.0 - hiKnee);
      const u = Math.min(1.0, (x - hiKnee) / span);
      if (hiCap < 1.0) {
        const targetSpan = Math.max(0.01, hiCap - hiKnee);
        const roll = u - hiPull * 0.30 * u * (1 - u);
        x = hiKnee + targetSpan * Math.max(0, Math.min(1.05, roll));
      } else if (hiPull > 0 && x < 1.0) {
        x = Math.max(hiKnee, x - hiPull * span * 4 * u * (1 - u));
      }
    }
    const out = (midGamma !== 1.0 || shadowLift > 0)
      ? Math.max(prev, Math.min(255, x * 255))
      : Math.max(0, Math.min(255, x * 255));
    lut[i] = out;
    prev = out;
  }
  return lut;
}

// ---- Shadow-detail mode ------------------------------------------------------------------
// Legacy profiles darken everything below the mid-tones (toe power > 1, midGamma 1.07-1.10,
// S-curve) and force black on every pixel whose brightest channel is <= blackFloorZero, which
// also removes dark hair/cloth detail. 'detail' mode keeps each profile above SHADOW_BLEND_HI,
// blends smoothly to the identity curve below it, and forces black only on isolated near-black
// noise (no brighter neighbour within one pixel) so gradients, strands and folds survive while
// the exact-black hologram background stays exactly black. 'classic' reproduces the old output.
const SHADOW_BLEND_LO = 8;
const SHADOW_BLEND_HI = 112;
const SHADOW_NEIGHBOUR_MARGIN = 4;
const shadowSafeLutCache = new WeakMap();

function getShadowSafeLut(lut) {
  let safe = shadowSafeLutCache.get(lut);
  if (safe) return safe;
  safe = new Float32Array(256);
  let prev = 0;
  for (let i = 1; i < 256; i += 1) {
    const t = Math.min(1, Math.max(0, (i - SHADOW_BLEND_LO) / (SHADOW_BLEND_HI - SHADOW_BLEND_LO)));
    const w = t * t * (3 - 2 * t);
    let v = i + (lut[i] - i) * w;
    const z = Math.min(1, Math.max(0, (i - 0.5) / 2.5));
    v *= z * z * (3 - 2 * z); // levels 1-2 fade to black, 3+ are untouched
    v = Math.max(prev, Math.min(255, v));
    safe[i] = v;
    prev = v;
  }
  shadowSafeLutCache.set(lut, safe);
  return safe;
}

const studioDilatedMax = new Uint8Array(EDITOR_SIZE * EDITOR_SIZE);
const studioDilatedTmp = new Uint8Array(EDITOR_SIZE * EDITOR_SIZE);

// Brightest channel of the 3x3 neighbourhood of every pixel.
function computeDilatedMax(data) {
  const w = EDITOR_SIZE;
  const h = EDITOR_SIZE;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      studioDilatedTmp[y * w + x] = r > g ? (r > b ? r : b) : (g > b ? g : b);
    }
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let m = studioDilatedTmp[row + x];
      if (x > 0 && studioDilatedTmp[row + x - 1] > m) m = studioDilatedTmp[row + x - 1];
      if (x < w - 1 && studioDilatedTmp[row + x + 1] > m) m = studioDilatedTmp[row + x + 1];
      studioDilatedMax[row + x] = m;
    }
  }
  for (let x = 0; x < w; x += 1) {
    let prev = 0;
    for (let y = 0; y < h; y += 1) {
      const idx = y * w + x;
      const cur = studioDilatedMax[idx];
      const next = y < h - 1 ? studioDilatedMax[idx + w] : 0;
      let m = cur;
      if (prev > m) m = prev;
      if (next > m) m = next;
      prev = cur;
      studioDilatedMax[idx] = m;
    }
  }
  return studioDilatedMax;
}

const STUDIO_COLOR_PROFILES = {
  natural: {
    lut: makeStudioToneLut({ toeEnd: 5 / 255, toePower: 1.25, sStrength: 0.14, pivot: 0.50, hiKnee: 0.72, hiPull: 0.18, hiCap: 246 / 255 }),
    wb: [1.00, 0.995, 0.990],
    vibrance: 0.22,
    baseSat: 0.04,
    hiChromaBoost: 0.24,
    whiteTame: 0.14,
    hiKnee255: 0.72 * 255,
    selectiveCyanBlue: 0.0,
    skinGuard: 0.42,
    microSharpnessPct: 5,
    blackFloorZero: 2
  },
  vivid: {
    lut: makeStudioToneLut({ toeEnd: 7 / 255, toePower: 1.32, sStrength: 0.22, pivot: 0.48, hiKnee: 0.68, hiPull: 0.22, hiCap: 242 / 255 }),
    wb: [1.00, 0.992, 0.980],
    vibrance: 0.36,
    baseSat: 0.09,
    hiChromaBoost: 0.36,
    whiteTame: 0.22,
    hiKnee255: 0.68 * 255,
    selectiveCyanBlue: 0.0,
    skinGuard: 0.38,
    microSharpnessPct: 6,
    blackFloorZero: 3
  },
  holo: {
    lut: makeStudioToneLut({ toeEnd: 10 / 255, toePower: 1.42, sStrength: 0.24, pivot: 0.45, hiKnee: 0.65, hiPull: 0.24, hiCap: 240 / 255 }),
    wb: [1.00, 0.990, 0.972],
    vibrance: 0.42,
    baseSat: 0.07,
    hiChromaBoost: 0.46,
    whiteTame: 0.28,
    hiKnee255: 0.65 * 255,
    selectiveCyanBlue: 0.0,
    skinGuard: 0.45,
    microSharpnessPct: 5,
    blackFloorZero: 4
  },
  holo_deep: {
    lut: makeStudioToneLut({ toeEnd: 7 / 255, toePower: 1.28, midGamma: 1.07, shadowLift: 0.017, sStrength: 0.30, pivot: 0.49, hiKnee: 0.69, hiPull: 0.22, hiCap: 248 / 255 }),
    wb: [1.00, 0.994, 0.986],
    vibrance: 0.46,
    baseSat: 0.16,
    midChromaBoost: 0.40,
    hiChromaBoost: 0.48,
    whiteTame: 0.18,
    whiteControl: 0.18,
    densityPull: 0.04,
    hiKnee255: 0.69 * 255,
    selectiveCyanBlue: 0.0,
    skinGuard: 0.45,
    clarity: 0.38,
    microSharpnessPct: 12,
    blackFloorZero: 3
  },
  holo_rich: {
    lut: makeStudioToneLut({ toeEnd: 8 / 255, toePower: 1.32, midGamma: 1.10, shadowLift: 0.019, sStrength: 0.36, pivot: 0.50, hiKnee: 0.68, hiPull: 0.24, hiCap: 246 / 255 }),
    wb: [1.00, 0.992, 0.982],
    vibrance: 0.60,
    baseSat: 0.24,
    midChromaBoost: 0.62,
    hiChromaBoost: 0.58,
    whiteTame: 0.22,
    whiteControl: 0.24,
    densityPull: 0.06,
    hiKnee255: 0.68 * 255,
    selectiveCyanBlue: 0.0,
    skinGuard: 0.40,
    clarity: 0.50,
    microSharpnessPct: 14,
    blackFloorZero: 4
  },
  lcd_calibrated: {
    lut: makeStudioToneLut({ toeEnd: 10 / 255, toePower: 1.38, sStrength: 0.22, pivot: 0.47, hiKnee: 0.64, hiPull: 0.26, hiCap: 236 / 255 }),
    wb: [1.00, 0.978, 0.938],
    vibrance: 0.34,
    baseSat: 0.06,
    hiChromaBoost: 0.46,
    whiteTame: 0.34,
    hiKnee255: 0.64 * 255,
    selectiveCyanBlue: 0.0,
    skinGuard: 0.48,
    microSharpnessPct: 5,
    blackFloorZero: 4
  }
};

function applyStudioColorProfile(data, profile, shadowMode = 'classic') {
  if (!profile) return;
  const {
    lut,
    wb = [1, 1, 1],
    vibrance = 0.25,
    baseSat = 0.05,
    midChromaBoost = 0,
    hiChromaBoost = 0.30,
    whiteTame = 0.18,
    whiteControl = 0,
    densityPull = 0,
    hiKnee255 = 175,
    selectiveCyanBlue = 0,
    skinGuard = 0.4,
    clarity = 0,
    blackFloorZero = 2
  } = profile;
  const useAdaptivePrism = midChromaBoost > 0 || whiteControl > 0 || densityPull > 0;
  const detail = shadowMode === 'detail';
  const toneLut = detail ? getShadowSafeLut(lut) : lut;
  const nearest = detail ? computeDilatedMax(data) : null;
  const noiseBlackLimit = blackFloorZero + SHADOW_NEIGHBOUR_MARGIN;

  for (let i = 0; i < data.length; i += 4) {
    const r0 = data[i];
    const g0 = data[i + 1];
    const b0 = data[i + 2];
    const maxRaw = Math.max(r0, g0, b0);
    if (detail ? (maxRaw <= blackFloorZero && nearest[i >> 2] <= noiseBlackLimit) : maxRaw <= blackFloorZero) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 255;
      continue;
    }

    const r = r0 * wb[0];
    const g = g0 * wb[1];
    const b = b0 * wb[2];

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    const y0 = 0.299 * r + 0.587 * g + 0.114 * b;
    if (y0 <= 0.5) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 255;
      continue;
    }

    const yFloor = Math.floor(Math.min(254, y0));
    const yFrac = Math.max(0, Math.min(1, y0 - yFloor));
    let yMapped = toneLut[yFloor] * (1 - yFrac) + toneLut[yFloor + 1] * yFrac;

    const sat = maxC > 0 ? chroma / maxC : 0;

    if (useAdaptivePrism) {
      // Smoothly attenuate milky mid-highlight pedestal without reversing luminance gradients near pure specular cores.
      const whiteFrac = minC / 255;
      if (sat > 0.06 && whiteFrac > 0.06) {
        const satT = Math.min(1.0, (sat - 0.06) / 0.36);
        const satGate = satT * satT * (3 - 2 * satT);
        const milkyMask = Math.min(1.0, (whiteFrac - 0.06) / 0.42);
        const topWhiteFade = y0 > 205 ? Math.max(0.20, 1.0 - ((y0 - 205) / 50) * 0.80) : 1.0;
        const midBell = Math.sin(Math.min(1.0, y0 / 245) * Math.PI);
        if (whiteControl > 0) {
          yMapped *= (1.0 - whiteControl * satGate * milkyMask * midBell * 0.48);
        }
        if (y0 > hiKnee255 && whiteTame > 0) {
          const hiU = Math.min(1.0, (y0 - hiKnee255) / Math.max(1, 255 - hiKnee255));
          yMapped *= (1.0 - whiteTame * 0.18 * hiU * satGate * milkyMask * topWhiteFade);
        }
        if (densityPull > 0 && sat > 0.20) {
          yMapped *= (1.0 - densityPull * Math.min(1.0, (sat - 0.20) / 0.55) * milkyMask * midBell);
        }
      }
      if (sat > 0.72 && yMapped < y0 * 0.94 && y0 < hiKnee255) {
        const pureBlend = Math.min(1.0, (sat - 0.72) / 0.25);
        yMapped = yMapped * (1 - pureBlend * 0.65) + y0 * 0.96 * (pureBlend * 0.65);
      }
    } else {
      // Gate achromatic white taming by chroma saturation so pure whites remain neutral white.
      if (y0 > hiKnee255 && whiteTame > 0 && sat > 0.05) {
        const hiU = Math.min(1.0, (y0 - hiKnee255) / Math.max(1, 255 - hiKnee255));
        const satGate = Math.min(1.0, (sat - 0.05) / 0.28);
        yMapped *= (1.0 - whiteTame * 0.22 * hiU * satGate);
      }
    }

    const lowSatWeight = 1 - Math.min(1, sat / 0.85);
    const isWarmSkin = r > g && g > b && (r - b) > 12 && (g - b) > 6;
    const skinDamp = isWarmSkin ? (1 - skinGuard * 0.55) : 1.0;

    let cyanBoost = 0;
    if (selectiveCyanBlue > 0 && b > r + 10 && g > r + 4) {
      cyanBoost = selectiveCyanBlue * Math.min(1, (b - r) / 90);
    }

    let chromaScale;
    if (useAdaptivePrism) {
      const neutralGuard = sat <= 0.035 ? 0 : Math.min(1.0, (sat - 0.035) / 0.10);
      const midSatBell = sat * Math.pow(Math.max(0, 1.02 - sat), 0.75) * 2.75;
      const midLumaBell = Math.sin(Math.min(1, Math.max(0, (y0 / 255 - 0.03) / 0.90)) * Math.PI);
      const midChromaBase = y0 <= hiKnee255 ? Math.max(1.0, Math.min(1.12, yMapped / y0)) : 1.0;
      let hiRestore = 0;
      if (y0 > hiKnee255 && sat > 0.06) {
        const hiU = Math.min(1.0, (y0 - hiKnee255) / Math.max(1, 255 - hiKnee255));
        hiRestore = hiChromaBoost * hiU * Math.min(1.0, (sat - 0.06) / 0.16);
      }
      const satGain = 1 + (baseSat * neutralGuard + vibrance * lowSatWeight * lowSatWeight * neutralGuard + midChromaBoost * midSatBell * midLumaBell * neutralGuard + cyanBoost) * skinDamp + hiRestore;
      chromaScale = midChromaBase * satGain;
    } else {
      // Preserve highlight opponent chroma instead of shrinking it by yMapped / y0.
      const midChromaBase = y0 <= hiKnee255 ? Math.min(1.12, yMapped / y0) : 1.0;
      let hiRestore = 0;
      if (y0 > hiKnee255 && sat > 0.035) {
        const hiU = Math.min(1.0, (y0 - hiKnee255) / Math.max(1, 255 - hiKnee255));
        const neutralGuard = Math.min(1.0, (sat - 0.035) / 0.14);
        hiRestore = hiChromaBoost * hiU * neutralGuard;
      }
      const satGain = 1 + (baseSat + vibrance * lowSatWeight * lowSatWeight + cyanBoost) * skinDamp + hiRestore;
      chromaScale = midChromaBase * satGain;
    }

    const dr = (r - y0) * chromaScale;
    const dg = (g - y0) * chromaScale;
    const db = (b - y0) * chromaScale;

    // Hue-preserving gamut compression around yMapped prevents single-channel clipping skew.
    let scaleFit = 1.0;
    if (dr > 0 && yMapped + dr > 255) scaleFit = Math.min(scaleFit, (255 - yMapped) / dr);
    else if (dr < 0 && yMapped + dr < 0) scaleFit = Math.min(scaleFit, -yMapped / dr);
    if (dg > 0 && yMapped + dg > 255) scaleFit = Math.min(scaleFit, (255 - yMapped) / dg);
    else if (dg < 0 && yMapped + dg < 0) scaleFit = Math.min(scaleFit, -yMapped / dg);
    if (db > 0 && yMapped + db > 255) scaleFit = Math.min(scaleFit, (255 - yMapped) / db);
    else if (db < 0 && yMapped + db < 0) scaleFit = Math.min(scaleFit, -yMapped / db);
    scaleFit = Math.max(0, scaleFit);

    const outR = Math.round(Math.max(0, Math.min(255, yMapped + dr * scaleFit)));
    const outG = Math.round(Math.max(0, Math.min(255, yMapped + dg * scaleFit)));
    const outB = Math.round(Math.max(0, Math.min(255, yMapped + db * scaleFit)));

    const outMax = Math.max(outR, outG, outB);
    if (detail ? (outMax <= 1 || (outMax <= blackFloorZero && nearest[i >> 2] <= noiseBlackLimit)) : outMax <= blackFloorZero) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
    } else {
      data[i] = outR;
      data[i + 1] = outG;
      data[i + 2] = outB;
    }
    data[i + 3] = 255;
  }

  if (clarity > 0) {
    applyLocalClarity(data, clarity, blackFloorZero);
  }
}

function renderSourceToContext(img, isVideo, ctx, stateOverride = null) {
  const st = stateOverride || editorState;
  const isNeutral = st.sharpness === 0 && st.brightness === 0 && st.contrast === 0 &&
    st.saturation === 100 && st.blackCrush === 0 && st.preset === 'none';
  const useGeomCache = !stateOverride && ctx === editorCtx;
  let geomKey = null;
  let imgW = isVideo ? img.videoWidth : (img.naturalWidth || img.width);
  let imgH = isVideo ? img.videoHeight : (img.naturalHeight || img.height);
  if (useGeomCache && !isNeutral) {
    const timeKey = editorState.sourceType === 'gif'
      ? (gifState.lastRenderedFrameIdx ?? Math.round(gifState.currentTimeSec * 1000))
      : (isVideo ? Number(img.currentTime || 0).toFixed(4) : 'static');
    geomKey = `${editorState.sourceType}|${editorState.fileName}|${timeKey}|${st.fit}|${st.rotation}|${st.flipX ? 1 : 0}|${st.flipY ? 1 : 0}|${st.zoom}|${st.panX}|${st.panY}`;
  }

  let frame;
  if (useGeomCache && geomKey && studioGeomCache.key === geomKey) {
    imgW = studioGeomCache.imgW;
    imgH = studioGeomCache.imgH;
    studioWorkImageData.data.set(studioBasePixels);
    frame = studioWorkImageData;
  } else {
    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, EDITOR_SIZE, EDITOR_SIZE);

    if (!imgW || !imgH) {
      ctx.restore();
      return { imgW: 0, imgH: 0 };
    }

    const quarterTurns = ((st.rotation % 360) + 360) % 360;
    const swapped = quarterTurns === 90 || quarterTurns === 270;
    const effW = swapped ? imgH : imgW;
    const effH = swapped ? imgW : imgH;

    const baseScale = st.fit === 'cover'
      ? Math.max(EDITOR_SIZE / effW, EDITOR_SIZE / effH)
      : Math.min(EDITOR_SIZE / effW, EDITOR_SIZE / effH);
    const scale = baseScale * (st.zoom / 100);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(EDITOR_SIZE / 2 + st.panX, EDITOR_SIZE / 2 + st.panY);
    ctx.rotate((quarterTurns * Math.PI) / 180);
    ctx.scale(st.flipX ? -scale : scale, st.flipY ? -scale : scale);
    ctx.drawImage(img, -imgW / 2, -imgH / 2, imgW, imgH);
    ctx.restore();

    if (isNeutral) {
      if (useGeomCache) studioGeomCache.key = null;
      return { imgW, imgH };
    }

    if (useGeomCache) {
      const captured = ctx.getImageData(0, 0, EDITOR_SIZE, EDITOR_SIZE);
      studioBasePixels.set(captured.data);
      studioGeomCache.key = geomKey;
      studioGeomCache.imgW = imgW;
      studioGeomCache.imgH = imgH;
      studioWorkImageData.data.set(studioBasePixels);
      frame = studioWorkImageData;
    } else {
      frame = ctx.getImageData(0, 0, EDITOR_SIZE, EDITOR_SIZE);
    }
  }

  const data = frame.data;
  const preset = st.preset;
  const colorProf = STUDIO_COLOR_PROFILES[preset] || null;
  if (colorProf) {
    applyStudioColorProfile(data, colorProf, st.shadowMode);
  }
  const effectiveSharpness = st.sharpness + (colorProf ? colorProf.microSharpnessPct : 0);
  applyPostResizeSharpness(data, effectiveSharpness);

  const brightOffset = (st.brightness / 100) * 255;
  const contrastFactor = (259 * (st.contrast + 255)) / (255 * (259 - st.contrast));
  const sat = st.saturation / 100;
  const crush = st.blackCrush;
  const hasManualTuning = brightOffset !== 0 || st.contrast !== 0 || sat !== 1 || crush > 0 || preset === 'violet' || preset === 'cyan';

  if (hasManualTuning) {
    for (let i = 0; i < data.length; i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];
      const isExactBlack = r === 0 && g === 0 && b === 0;

      if (!isExactBlack) {
        if (brightOffset !== 0) {
          r += brightOffset;
          g += brightOffset;
          b += brightOffset;
        }
        if (st.contrast !== 0) {
          r = contrastFactor * (r - 128) + 128;
          g = contrastFactor * (g - 128) + 128;
          b = contrastFactor * (b - 128) + 128;
        }
        if (sat !== 1) {
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = luma + (r - luma) * sat;
          g = luma + (g - luma) * sat;
          b = luma + (b - luma) * sat;
        }
        if (preset === 'violet') {
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = luma * 0.85 + 24 * (luma / 255);
          g = luma * 0.58;
          b = luma * 1.18 + 30 * (luma / 255);
        } else if (preset === 'cyan') {
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = luma * 0.42;
          g = luma * 1.05 + 14 * (luma / 255);
          b = luma * 1.15 + 22 * (luma / 255);
        }

        r = Math.max(0, Math.min(255, r));
        g = Math.max(0, Math.min(255, g));
        b = Math.max(0, Math.min(255, b));

        if (crush > 0 && Math.max(r, g, b) <= crush) {
          r = 0;
          g = 0;
          b = 0;
        }
      }

      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(frame, 0, 0);
  return { imgW, imgH };
}

function renderEditorCanvas() {
  cancelScheduledEditorRender();
  if (!editorState.sourceImage) {
    editorCtx.save();
    editorCtx.fillStyle = '#000000';
    editorCtx.fillRect(0, 0, EDITOR_SIZE, EDITOR_SIZE);
    editorCtx.restore();
    studioEmptyHint.hidden = false;
    if (studioImageCompareBar) studioImageCompareBar.hidden = true;
    studioMeta.textContent = '240 × 240 px · Chưa có nội dung';
    return;
  }

  studioEmptyHint.hidden = true;
  const isVideo = editorState.sourceType === 'video';
  const isGif = editorState.sourceType === 'gif';
  if (studioImageCompareBar) {
    studioImageCompareBar.hidden = isVideo || isGif;
  }
  const { imgW, imgH } = renderSourceToContext(editorState.sourceImage, isVideo, editorCtx);
  if (!imgW || !imgH) return;
  if (editorState.rgb565Preview) {
    applyRgb565Simulation(editorCtx);
  }

  const rgbNote = editorState.rgb565Preview ? ' · Mô phỏng RGB565' : '';
  if (isVideo) {
    studioMeta.textContent = `240 × 240 px · ${imgW}×${imgH} · ${videoState.duration.toFixed(2)}s · ${formatBytes(videoState.fileSize)}${rgbNote}`;
  } else if (isGif && gifState.gif) {
    studioMeta.textContent = `240 × 240 px · GIF ${imgW}×${imgH} · ${gifState.gif.frameCount} frame · ${videoState.duration.toFixed(2)}s · ${formatBytes(videoState.fileSize)}${rgbNote}`;
  } else {
    studioMeta.textContent = `240 × 240 px · Gốc ${imgW}×${imgH} · RGB565 (115 KB raw)${rgbNote}`;
  }
}

function stopVideoLoop() {
  if (videoState.rafId) {
    cancelAnimationFrame(videoState.rafId);
    videoState.rafId = 0;
  }
  gifState.playing = false;
}

function cleanupEditorVideo() {
  videoState.cancelImport?.();
  videoState.cancelImport = null;
  cancelScheduledEditorRender();
  invalidateStudioGeomCache();
  if (typeof cleanupEncodedResult === 'function') cleanupEncodedResult();
  videoState.thumbJobId += 1;
  stopVideoLoop();
  if (videoState.el) {
    videoState.el.pause();
    videoState.el.removeAttribute('src');
    videoState.el.load();
    videoState.el = null;
  }
  if (videoState.objectUrl) {
    URL.revokeObjectURL(videoState.objectUrl);
    videoState.objectUrl = null;
  }
  if (gifState.compositor) {
    gifState.compositor.dispose();
    gifState.compositor = null;
  }
  gifState.gif = null;
  gifState.currentTimeSec = 0;
  gifState.playing = false;
  videoState.duration = 0;
  videoState.fileSize = 0;
  videoState.trimStart = 0;
  videoState.trimEnd = 0;
  timelineThumbs.innerHTML = '';
  videoTimelinePanel.hidden = true;
}

function isAnimatedEditorActive() {
  return (editorState.sourceType === 'video' && Boolean(videoState.el)) ||
    (editorState.sourceType === 'gif' && Boolean(gifState.gif && gifState.compositor));
}

function currentAnimatedTime() {
  if (editorState.sourceType === 'video' && videoState.el) return videoState.el.currentTime;
  if (editorState.sourceType === 'gif') return gifState.currentTimeSec;
  return 0;
}

function isAnimatedPlaying() {
  if (editorState.sourceType === 'video' && videoState.el) {
    return !videoState.el.paused && !videoState.el.ended;
  }
  if (editorState.sourceType === 'gif') return gifState.playing;
  return false;
}

function loadImageIntoEditor(img, fileName, sourceMediaId = null) {
  cleanupEditorVideo();
  editorState.sourceImage = img;
  editorState.sourceType = 'image';
  editorState.sourceMediaId = sourceMediaId;
  editorState.fileName = fileName;
  Object.assign(editorState, defaultEditorAdjustments());
  studioFileName.textContent = fileName;
  syncEditorControls();
  renderEditorCanvas();
}

let lastTimelineMetricsAt = 0;
function updateTimelineUI({ skipMetrics = false } = {}) {
  const dur = videoState.duration || 1;
  const leftPct = (videoState.trimStart / dur) * 100;
  const rightPct = (videoState.trimEnd / dur) * 100;
  const curTime = currentAnimatedTime();
  const curPct = Math.max(0, Math.min(100, (curTime / dur) * 100));

  timelineMaskLeft.style.width = `${leftPct}%`;
  timelineMaskRight.style.width = `${100 - rightPct}%`;
  timelineSelection.style.left = `${leftPct}%`;
  timelineSelection.style.width = `${Math.max(0.5, rightPct - leftPct)}%`;
  timelinePlayhead.style.left = `${curPct}%`;

  const startStr = `${videoState.trimStart.toFixed(2)}s`;
  const endStr = `${videoState.trimEnd.toFixed(2)}s`;
  const spanStr = `${(videoState.trimEnd - videoState.trimStart).toFixed(2)}s / ${MAX_TRIM_SECONDS.toFixed(1)}s`;
  const curStr = `${curTime.toFixed(2)}s`;
  if (videoStartLabel.textContent !== startStr) videoStartLabel.textContent = startStr;
  if (videoEndLabel.textContent !== endStr) videoEndLabel.textContent = endStr;
  if (videoSpanLabel.textContent !== spanStr) videoSpanLabel.textContent = spanStr;
  if (videoCurrentLabel.textContent !== curStr) videoCurrentLabel.textContent = curStr;

  const isPlaying = isAnimatedPlaying();
  const playTxt = isPlaying ? '❚❚ Tạm dừng' : '▶ Phát';
  if (videoPlayBtn.textContent !== playTxt) videoPlayBtn.textContent = playTxt;
  videoPlayBtn.classList.toggle('is-selected', isPlaying);
  videoTrimPreviewBtn.classList.toggle('is-selected', videoState.trimPreview);
  videoTrimPreviewBtn.setAttribute('aria-pressed', String(videoState.trimPreview));
  videoLoopBtn.classList.toggle('is-selected', videoState.loop);
  videoLoopBtn.setAttribute('aria-pressed', String(videoState.loop));
  if (!skipMetrics && typeof updateEncodeMetrics === 'function') {
    lastTimelineMetricsAt = performance.now();
    updateEncodeMetrics();
  }
}

function tickVideoPlayback(now) {
  if (editorState.sourceType === 'gif' && gifState.gif && gifState.compositor) {
    if (!gifState.playing) {
      videoState.rafId = 0;
      updateTimelineUI();
      return;
    }
    const dt = gifState.lastTickAt ? Math.min(0.1, Math.max(0, (now - gifState.lastTickAt) / 1000)) : 0;
    gifState.lastTickAt = now;
    gifState.currentTimeSec += dt;

    if (videoState.trimPreview) {
      if (gifState.currentTimeSec < videoState.trimStart) {
        gifState.currentTimeSec = videoState.trimStart;
      } else if (gifState.currentTimeSec >= videoState.trimEnd) {
        if (videoState.loop) {
          gifState.currentTimeSec = videoState.trimStart;
        } else {
          gifState.currentTimeSec = videoState.trimEnd;
          gifState.playing = false;
          gifState.compositor.seekToMs(gifState.currentTimeSec * 1000);
          gifState.lastRenderedFrameIdx = gifState.compositor.frameIndexAtMs(gifState.currentTimeSec * 1000);
          renderEditorCanvas();
          updateTimelineUI();
          videoState.rafId = 0;
          return;
        }
      }
    } else if (gifState.currentTimeSec >= videoState.duration) {
      if (videoState.loop) {
        gifState.currentTimeSec = 0;
      } else {
        gifState.currentTimeSec = videoState.duration;
        gifState.playing = false;
        gifState.compositor.seekToMs(gifState.currentTimeSec * 1000);
        gifState.lastRenderedFrameIdx = gifState.compositor.frameIndexAtMs(gifState.currentTimeSec * 1000);
        renderEditorCanvas();
        updateTimelineUI();
        videoState.rafId = 0;
        return;
      }
    }

    const nextIdx = gifState.compositor.frameIndexAtMs(gifState.currentTimeSec * 1000);
    if (nextIdx !== gifState.lastRenderedFrameIdx) {
      gifState.lastRenderedFrameIdx = nextIdx;
      gifState.compositor.seekToFrame(nextIdx);
      renderEditorCanvas();
    }
    updateTimelineUI({ skipMetrics: (now - lastTimelineMetricsAt) < 250 });
    videoState.rafId = requestAnimationFrame(tickVideoPlayback);
    return;
  }

  const vid = videoState.el;
  if (!vid || vid.paused || vid.ended) {
    videoState.rafId = 0;
    updateTimelineUI();
    return;
  }
  if (videoState.trimPreview) {
    if (vid.currentTime < videoState.trimStart - 0.04) {
      vid.currentTime = videoState.trimStart;
    } else if (vid.currentTime >= videoState.trimEnd) {
      if (videoState.loop) {
        vid.currentTime = videoState.trimStart;
      } else {
        vid.pause();
        vid.currentTime = videoState.trimEnd;
        videoState.lastRenderedTime = vid.currentTime;
        renderEditorCanvas();
        updateTimelineUI();
        videoState.rafId = 0;
        return;
      }
    }
  }
  if (vid.currentTime !== videoState.lastRenderedTime) {
    videoState.lastRenderedTime = vid.currentTime;
    renderEditorCanvas();
  }
  updateTimelineUI({ skipMetrics: (now - lastTimelineMetricsAt) < 250 });
  videoState.rafId = requestAnimationFrame(tickVideoPlayback);
}

function startVideoLoop() {
  if (!videoState.rafId) {
    gifState.lastTickAt = performance.now();
    gifState.lastRenderedFrameIdx = -1;
    videoState.lastRenderedTime = -1;
    videoState.rafId = requestAnimationFrame(tickVideoPlayback);
  }
}

function seekVideoTo(seconds) {
  const target = Math.max(0, Math.min(videoState.duration || 0, seconds));
  if (editorState.sourceType === 'gif' && gifState.compositor) {
    gifState.currentTimeSec = target;
    const nextIdx = gifState.compositor.frameIndexAtMs(target * 1000);
    gifState.lastRenderedFrameIdx = nextIdx;
    gifState.compositor.seekToFrame(nextIdx);
    renderEditorCanvas();
    updateTimelineUI();
    return;
  }
  const vid = videoState.el;
  if (!vid) return;
  vid.currentTime = target;
  updateTimelineUI();
}

async function generateTimelineThumbnails(objectUrl, duration, jobId) {
  timelineThumbs.innerHTML = '';
  const helper = document.createElement('video');
  helper.muted = true;
  helper.playsInline = true;
  helper.preload = 'auto';
  helper.src = objectUrl;

  const waitEvent = (target, name) => new Promise((resolve, reject) => {
    const onOk = () => { cleanup(); resolve(); };
    const onErr = () => { cleanup(); reject(new Error('thumb error')); };
    const cleanup = () => {
      target.removeEventListener(name, onOk);
      target.removeEventListener('error', onErr);
    };
    target.addEventListener(name, onOk, { once: true });
    target.addEventListener('error', onErr, { once: true });
  });

  try {
    if (helper.readyState < 1) await waitEvent(helper, 'loadedmetadata');
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 80;
    thumbCanvas.height = 48;
    const tctx = thumbCanvas.getContext('2d');

    for (let i = 0; i < TIMELINE_THUMB_COUNT; i++) {
      if (videoState.thumbJobId !== jobId) return;
      const sampleTime = duration <= 0.05 ? 0 : (duration * (i + 0.5)) / TIMELINE_THUMB_COUNT;
      helper.currentTime = Math.min(duration, Math.max(0, sampleTime));
      await waitEvent(helper, 'seeked');
      if (videoState.thumbJobId !== jobId) return;
      tctx.fillStyle = '#000';
      tctx.fillRect(0, 0, 80, 48);
      tctx.drawImage(helper, 0, 0, 80, 48);
      const img = document.createElement('img');
      img.src = thumbCanvas.toDataURL('image/jpeg', 0.65);
      img.alt = '';
      timelineThumbs.appendChild(img);
    }
  } catch (_) {
    // Timeline remains functional even if a codec refuses background thumbnail seeking.
  } finally {
    helper.pause();
    helper.removeAttribute('src');
    helper.load();
  }
}

function handleSelectedVideo(file) {
  if (!file) return;
  if (!file.size) {
    showToast('Tệp video rỗng (0 B).');
    return;
  }
  const extOk = /\.(mp4|webm|mov|m4v)$/i.test(file.name || '');
  if (!file.type.startsWith('video/') && !extOk) {
    showToast('Vui lòng chọn tệp video hợp lệ (MP4, WebM, MOV).');
    return;
  }

  cleanupEditorVideo();
  const objectUrl = URL.createObjectURL(file);
  const vid = document.createElement('video');
  vid.muted = true;
  vid.playsInline = true;
  vid.preload = 'auto';
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const cancel = () => {
    clearTimeout(timer);
    listeners.abort();
    vid.removeAttribute('src');
    vid.load();
    URL.revokeObjectURL(objectUrl);
  };
  const fail = (message) => {
    if (videoState.cancelImport !== cancel) return;
    videoState.cancelImport = null;
    cancel();
    showToast(message);
  };
  const timer = setTimeout(() => fail('Hết thời gian đọc khung hình đầu tiên của video.'), 12000);
  videoState.cancelImport = cancel;
  vid.addEventListener('error', () => fail('Định dạng video không được trình duyệt hỗ trợ hoặc tệp bị lỗi.'), options);

  const finalizeVideoLoad = () => {
    if (videoState.cancelImport !== cancel || vid.readyState < 2 || vid.seeking || !Number.isFinite(vid.duration)) return;
    if (vid.duration <= 0 || !vid.videoWidth) {
      fail('Không thể đọc thời lượng hoặc khung hình video.');
      return;
    }
    videoState.cancelImport = null;
    clearTimeout(timer);
    listeners.abort();
    videoState.el = vid;
    videoState.objectUrl = objectUrl;
    videoState.fileSize = file.size || 0;
    videoState.duration = vid.duration;
    videoState.trimStart = 0;
    videoState.trimEnd = Math.min(MAX_TRIM_SECONDS, vid.duration);
    videoState.trimPreview = true;
    videoState.loop = true;

    editorState.sourceImage = vid;
    editorState.sourceType = 'video';
    editorState.sourceMediaId = null;
    if (typeof encodeState !== 'undefined') encodeState.savedMediaId = null;
    editorState.fileName = file.name;
    Object.assign(editorState, defaultEditorAdjustments());
    studioFileName.textContent = file.name;
    videoTimelinePanel.hidden = false;
    syncEditorControls();
    updateTimelineUI();

    vid.addEventListener('seeked', () => {
      if (editorState.sourceImage === vid) {
        renderEditorCanvas();
        updateTimelineUI();
      }
    });
    vid.addEventListener('play', () => {
      updateTimelineUI();
      startVideoLoop();
    });
    vid.addEventListener('pause', () => {
      stopVideoLoop();
      updateTimelineUI();
    });

    renderEditorCanvas();
    const jobId = ++videoState.thumbJobId;
    generateTimelineThumbnails(objectUrl, vid.duration, jobId);
    if (typeof refreshEncodeStorageLimit === 'function') refreshEncodeStorageLimit();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged({ immediate: true });
    showToast(`Đã nạp video ${file.name} (${vid.duration.toFixed(2)}s).`);
  };

  vid.addEventListener('loadeddata', finalizeVideoLoad, options);
  vid.addEventListener('canplay', finalizeVideoLoad, options);
  vid.addEventListener('seeked', finalizeVideoLoad, options);
  vid.addEventListener('loadedmetadata', () => {
    if (vid.duration === Infinity && vid.videoWidth > 0) {
      vid.currentTime = 1e10;
      vid.addEventListener('timeupdate', () => {
        vid.currentTime = 0;
        finalizeVideoLoad();
      }, { ...options, once: true });
      return;
    }
    finalizeVideoLoad();
  }, { ...options, once: true });
  vid.src = objectUrl;
}

function generateGifTimelineThumbnails(gif, jobId) {
  timelineThumbs.innerHTML = '';
  if (!window.HoloCubeGif || !gif) return;
  const helper = window.HoloCubeGif.createGifCompositor(gif);
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 80;
  thumbCanvas.height = 48;
  const tctx = thumbCanvas.getContext('2d');
  try {
    for (let i = 0; i < TIMELINE_THUMB_COUNT; i++) {
      if (videoState.thumbJobId !== jobId) return;
      const sampleMs = gif.durationMs <= 10 ? 0 : (gif.durationMs * (i + 0.5)) / TIMELINE_THUMB_COUNT;
      const frameCanvas = helper.seekToMs(sampleMs);
      tctx.fillStyle = '#000';
      tctx.fillRect(0, 0, 80, 48);
      tctx.drawImage(frameCanvas, 0, 0, 80, 48);
      const img = document.createElement('img');
      img.src = thumbCanvas.toDataURL('image/jpeg', 0.65);
      img.alt = '';
      timelineThumbs.appendChild(img);
    }
  } finally {
    helper.dispose();
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
  }
}

function loadAnimatedGifIntoEditor(gif, file) {
  cleanupEditorVideo();
  const compositor = window.HoloCubeGif.createGifCompositor(gif);
  compositor.seekToFrame(0);

  gifState.gif = gif;
  gifState.compositor = compositor;
  gifState.currentTimeSec = 0;
  gifState.playing = true;
  gifState.lastTickAt = performance.now();

  videoState.fileSize = file.size || 0;
  videoState.duration = Math.max(0.05, gif.durationSec);
  videoState.trimStart = 0;
  videoState.trimEnd = Math.min(MAX_TRIM_SECONDS, videoState.duration);
  videoState.trimPreview = true;
  videoState.loop = true;

  editorState.sourceImage = compositor.canvas;
  editorState.sourceType = 'gif';
  editorState.sourceMediaId = null;
  if (typeof encodeState !== 'undefined') encodeState.savedMediaId = null;
  editorState.fileName = file.name;
  Object.assign(editorState, defaultEditorAdjustments());
  studioFileName.textContent = file.name;
  videoTimelinePanel.hidden = false;
  syncEditorControls();
  renderEditorCanvas();
  updateTimelineUI();

  const jobId = ++videoState.thumbJobId;
  generateGifTimelineThumbnails(gif, jobId);
  startVideoLoop();
  if (typeof refreshEncodeStorageLimit === 'function') refreshEncodeStorageLimit();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged({ immediate: true });
  showToast(`Đã nạp GIF động ${file.name} (${gif.frameCount} frame, ${gif.durationSec.toFixed(2)}s).`);
}

async function handleSelectedFile(file) {
  if (!file) return;
  if (!file.size) {
    showToast('Tệp hình ảnh/GIF rỗng (0 B).');
    return;
  }
  if (!file.type.startsWith('image/') && !/\.gif$/i.test(file.name || '')) {
    showToast('Vui lòng chọn tệp hình ảnh hoặc GIF hợp lệ.');
    return;
  }
  const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name || '');
  if (isGif && window.HoloCubeGif) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const gif = window.HoloCubeGif.parseGif(bytes);
      if (gif.frameCount >= 2) {
        loadAnimatedGifIntoEditor(gif, file);
        return;
      }
    } catch (err) {
      showToast(err?.message || 'Tệp GIF không hợp lệ hoặc bị hỏng.');
      return;
    }
  }
  const objUrl = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(objUrl);
    loadImageIntoEditor(img, file.name);
  };
  img.onerror = () => {
    URL.revokeObjectURL(objUrl);
    showToast('Không thể đọc ảnh đã chọn.');
  };
  img.src = objUrl;
}

// Studio sample artwork.
function drawOrbitalBloom(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.lineWidth = 2;
  for (const [color, radius, offset] of [['#629bff', 188, 74], ['#71ebdc', 130, 44]]) {
    ctx.strokeStyle = color;
    for (let i = 0; i < 36; i++) {
      ctx.rotate(Math.PI / 18);
      ctx.beginPath();
      ctx.ellipse(offset, 0, radius - offset, radius * 0.32, 0.62, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function createSampleHologramImage() {
  const sample = document.createElement('canvas');
  sample.width = 480;
  sample.height = 480;
  drawOrbitalBloom(sample);

  const img = new Image();
  img.onload = () => loadImageIntoEditor(img, 'holo-sample.png');
  img.src = sample.toDataURL('image/png');
}

function handleStudioMediaFile(file) {
  if (!file) return;
  if (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name || '')) {
    handleSelectedVideo(file);
  } else {
    handleSelectedFile(file);
  }
}

studioFileInput.addEventListener('change', (event) => {
  handleStudioMediaFile(event.target.files[0]);
  event.target.value = '';
});
document.querySelector('#studioSampleBtn').addEventListener('click', createSampleHologramImage);
studioGridToggle.addEventListener('change', () => studioGridOverlay.classList.toggle('is-hidden', !studioGridToggle.checked));
if (studioSafeZoneToggle && studioSafeZoneOverlay) {
  studioSafeZoneToggle.addEventListener('change', () => studioSafeZoneOverlay.classList.toggle('is-hidden', !studioSafeZoneToggle.checked));
}
if (studioRgb565Toggle) {
  studioRgb565Toggle.addEventListener('change', () => {
    editorState.rgb565Preview = studioRgb565Toggle.checked;
    renderEditorCanvas();
  });
}

videoPlayBtn.addEventListener('click', async () => {
  if (editorState.sourceType === 'gif' && gifState.compositor) {
    if (gifState.playing) {
      stopVideoLoop();
      updateTimelineUI();
    } else {
      if (videoState.trimPreview && (gifState.currentTimeSec < videoState.trimStart || gifState.currentTimeSec >= videoState.trimEnd)) {
        gifState.currentTimeSec = videoState.trimStart;
      }
      gifState.playing = true;
      startVideoLoop();
      updateTimelineUI();
    }
    return;
  }
  const vid = videoState.el;
  if (!vid) return;
  if (vid.paused || vid.ended) {
    if (videoState.trimPreview && (vid.currentTime < videoState.trimStart || vid.currentTime >= videoState.trimEnd)) {
      vid.currentTime = videoState.trimStart;
    }
    try { await vid.play(); } catch (_) { showToast('Trình duyệt chặn tự phát; hãy bấm lại Phát.'); }
  } else {
    vid.pause();
  }
});

videoTrimPreviewBtn.addEventListener('click', () => {
  videoState.trimPreview = !videoState.trimPreview;
  const cur = currentAnimatedTime();
  if (videoState.trimPreview && isAnimatedEditorActive() && (cur < videoState.trimStart || cur > videoState.trimEnd)) {
    seekVideoTo(videoState.trimStart);
  }
  updateTimelineUI();
});

videoLoopBtn.addEventListener('click', () => {
  videoState.loop = !videoState.loop;
  updateTimelineUI();
});

videoResetTrimBtn.addEventListener('click', () => {
  if (!isAnimatedEditorActive()) return;
  videoState.trimStart = 0;
  videoState.trimEnd = Math.min(MAX_TRIM_SECONDS, videoState.duration);
  seekVideoTo(0);
  updateTimelineUI();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
  showToast('Đã đặt lại vùng cắt.');
});

let timelineDragMode = null;
let timelineDragStartX = 0;
let timelineOrigStart = 0;
let timelineOrigEnd = 0;

function pointerTimeOnTrack(clientX) {
  const rect = timelineTrack.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  return ratio * (videoState.duration || 0);
}

timelineTrack.addEventListener('pointerdown', (event) => {
  if (!isAnimatedEditorActive() || !videoState.duration) return;
  if (event.target.closest('#timelineHandleLeft')) timelineDragMode = 'left';
  else if (event.target.closest('#timelineHandleRight')) timelineDragMode = 'right';
  else if (event.target.closest('#timelineSelection')) timelineDragMode = 'move';
  else timelineDragMode = 'scrub';

  timelineDragStartX = event.clientX;
  timelineOrigStart = videoState.trimStart;
  timelineOrigEnd = videoState.trimEnd;
  timelineTrack.setPointerCapture && (() => { try { timelineTrack.setPointerCapture(event.pointerId); } catch (_) {} })();

  if (timelineDragMode === 'scrub') {
    seekVideoTo(pointerTimeOnTrack(event.clientX));
  }
});

[
  [timelineHandleLeft, 'left'],
  [timelineHandleRight, 'right']
].forEach(([handleEl, side]) => {
  if (!handleEl) return;
  handleEl.addEventListener('keydown', (event) => {
    if (!isAnimatedEditorActive() || !videoState.duration) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = (event.shiftKey ? 0.5 : 0.1) * (event.key === 'ArrowRight' ? 1 : -1);
    const dur = videoState.duration;
    const minSpan = Math.min(MIN_TRIM_SECONDS, dur);
    if (side === 'left') {
      let nextStart = Math.max(0, Math.min(videoState.trimEnd - minSpan, videoState.trimStart + step));
      if (videoState.trimEnd - nextStart > MAX_TRIM_SECONDS) nextStart = videoState.trimEnd - MAX_TRIM_SECONDS;
      videoState.trimStart = nextStart;
      seekVideoTo(nextStart);
    } else {
      let nextEnd = Math.min(dur, Math.max(videoState.trimStart + minSpan, videoState.trimEnd + step));
      if (nextEnd - videoState.trimStart > MAX_TRIM_SECONDS) nextEnd = videoState.trimStart + MAX_TRIM_SECONDS;
      videoState.trimEnd = nextEnd;
      seekVideoTo(nextEnd);
    }
    updateTimelineUI();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
  });
});

timelineTrack.addEventListener('pointermove', (event) => {
  if (!timelineDragMode || !isAnimatedEditorActive() || !videoState.duration) return;
  const dur = videoState.duration;
  const minSpan = Math.min(MIN_TRIM_SECONDS, dur);

  if (timelineDragMode === 'scrub') {
    seekVideoTo(pointerTimeOnTrack(event.clientX));
    return;
  }

  if (timelineDragMode === 'left') {
    let nextStart = pointerTimeOnTrack(event.clientX);
    nextStart = Math.max(0, Math.min(videoState.trimEnd - minSpan, nextStart));
    if (videoState.trimEnd - nextStart > MAX_TRIM_SECONDS) {
      nextStart = videoState.trimEnd - MAX_TRIM_SECONDS;
    }
    videoState.trimStart = nextStart;
    seekVideoTo(nextStart);
    updateTimelineUI();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
    return;
  }

  if (timelineDragMode === 'right') {
    let nextEnd = pointerTimeOnTrack(event.clientX);
    nextEnd = Math.min(dur, Math.max(videoState.trimStart + minSpan, nextEnd));
    if (nextEnd - videoState.trimStart > MAX_TRIM_SECONDS) {
      nextEnd = videoState.trimStart + MAX_TRIM_SECONDS;
    }
    videoState.trimEnd = nextEnd;
    seekVideoTo(nextEnd);
    updateTimelineUI();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
    return;
  }

  if (timelineDragMode === 'move') {
    const rect = timelineTrack.getBoundingClientRect();
    const deltaSec = ((event.clientX - timelineDragStartX) / Math.max(1, rect.width)) * dur;
    const span = timelineOrigEnd - timelineOrigStart;
    let nextStart = Math.max(0, Math.min(dur - span, timelineOrigStart + deltaSec));
    videoState.trimStart = nextStart;
    videoState.trimEnd = nextStart + span;
    seekVideoTo(nextStart);
    updateTimelineUI();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
  }
});

['pointerup', 'pointercancel'].forEach((type) => {
  timelineTrack.addEventListener(type, () => { timelineDragMode = null; });
});

['dragenter', 'dragover'].forEach((type) => {
  studioDropzone.addEventListener(type, (event) => {
    event.preventDefault();
    studioDropzone.classList.add('is-dragover');
  });
});
['dragleave', 'drop'].forEach((type) => {
  studioDropzone.addEventListener(type, (event) => {
    event.preventDefault();
    studioDropzone.classList.remove('is-dragover');
  });
});
studioDropzone.addEventListener('drop', (event) => {
  handleStudioMediaFile(event.dataTransfer?.files?.[0]);
});

const STUDIO_ZOOM_MIN = 50;
const STUDIO_ZOOM_MAX = 300;
const activeCanvasPointers = new Map();
const canvasGesture = {
  mode: 'none',
  startX: 0,
  startY: 0,
  startMidX: 0,
  startMidY: 0,
  startDist: 0,
  startZoom: 100,
  startPanX: 0,
  startPanY: 0
};

function clientToCanvasPoint(clientX, clientY, rect) {
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  return {
    x: ((clientX - rect.left) / width) * EDITOR_SIZE,
    y: ((clientY - rect.top) / height) * EDITOR_SIZE
  };
}

function resetCanvasGestureBaseline() {
  if (activeCanvasPointers.size === 0) {
    canvasGesture.mode = 'none';
    return;
  }
  const pts = Array.from(activeCanvasPointers.values());
  if (pts.length === 1) {
    canvasGesture.mode = 'pan';
    canvasGesture.startX = pts[0].x;
    canvasGesture.startY = pts[0].y;
    canvasGesture.startPanX = editorState.panX;
    canvasGesture.startPanY = editorState.panY;
    return;
  }
  const rect = editorCanvas.getBoundingClientRect();
  const [p1, p2] = pts;
  const midClientX = (p1.x + p2.x) / 2;
  const midClientY = (p1.y + p2.y) / 2;
  const mid = clientToCanvasPoint(midClientX, midClientY, rect);
  canvasGesture.mode = 'pinch';
  canvasGesture.startMidX = mid.x;
  canvasGesture.startMidY = mid.y;
  canvasGesture.startDist = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
  canvasGesture.startZoom = editorState.zoom;
  canvasGesture.startPanX = editorState.panX;
  canvasGesture.startPanY = editorState.panY;
}

editorCanvas.addEventListener('pointerdown', (event) => {
  if (!editorState.sourceImage) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  activeCanvasPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  try { editorCanvas.setPointerCapture(event.pointerId); } catch (_) {}
  resetCanvasGestureBaseline();
});

const studioZoomInputEl = document.querySelector('#studioZoom');
const studioZoomValEl = document.querySelector('#studioZoomVal');
const STUDIO_SLIDER_LABELS = {
  zoom: [studioZoomValEl, (v) => `${v}%`],
  sharpness: [document.querySelector('#studioSharpVal'), (v) => `${v}%`],
  brightness: [document.querySelector('#studioBrightVal'), (v) => String(v)],
  contrast: [document.querySelector('#studioContrastVal'), (v) => String(v)],
  saturation: [document.querySelector('#studioSatVal'), (v) => `${v}%`],
  blackCrush: [document.querySelector('#studioBlackVal'), (v) => String(v)]
};

editorCanvas.addEventListener('pointermove', (event) => {
  if (!activeCanvasPointers.has(event.pointerId) || !editorState.sourceImage) return;
  activeCanvasPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const rect = editorCanvas.getBoundingClientRect();
  const ratio = EDITOR_SIZE / Math.max(1, rect.width);

  if (canvasGesture.mode === 'pan' && activeCanvasPointers.size === 1) {
    const pt = activeCanvasPointers.get(event.pointerId);
    editorState.panX = Math.round(canvasGesture.startPanX + (pt.x - canvasGesture.startX) * ratio);
    editorState.panY = Math.round(canvasGesture.startPanY + (pt.y - canvasGesture.startY) * ratio);
    scheduleEditorRender();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
    return;
  }

  if (canvasGesture.mode === 'pinch' && activeCanvasPointers.size >= 2) {
    const [p1, p2] = Array.from(activeCanvasPointers.values());
    const curDist = Math.max(4, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    const rawZoom = canvasGesture.startZoom * (curDist / Math.max(8, canvasGesture.startDist));
    const nextZoom = Math.max(STUDIO_ZOOM_MIN, Math.min(STUDIO_ZOOM_MAX, Math.round(rawZoom)));
    const scaleFactor = nextZoom / Math.max(1, canvasGesture.startZoom);

    const mid = clientToCanvasPoint((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, rect);
    const center = EDITOR_SIZE / 2;
    const nextPanX = (mid.x - center) - scaleFactor * (canvasGesture.startMidX - center - canvasGesture.startPanX);
    const nextPanY = (mid.y - center) - scaleFactor * (canvasGesture.startMidY - center - canvasGesture.startPanY);

    editorState.zoom = nextZoom;
    editorState.panX = Math.round(nextPanX);
    editorState.panY = Math.round(nextPanY);
    if (studioZoomInputEl) studioZoomInputEl.value = nextZoom;
    if (studioZoomValEl) studioZoomValEl.textContent = `${nextZoom}%`;
    scheduleEditorRender();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
  }
});

['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => {
  editorCanvas.addEventListener(type, (event) => {
    if (!activeCanvasPointers.has(event.pointerId)) return;
    activeCanvasPointers.delete(event.pointerId);
    resetCanvasGestureBaseline();
    if (activeCanvasPointers.size === 0) flushEditorRender();
  });
});

['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => {
  editorCanvas.addEventListener(type, (event) => {
    event.preventDefault();
  }, { passive: false });
});

document.querySelector('#studioFitGroup').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-fit]');
  if (!btn) return;
  editorState.fit = btn.dataset.fit;
  editorState.panX = 0;
  editorState.panY = 0;
  syncEditorControls();
  scheduleEditorRender();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
});
document.querySelector('#studioRotateLeft').addEventListener('click', () => {
  editorState.rotation -= 90;
  scheduleEditorRender();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
});
document.querySelector('#studioRotateRight').addEventListener('click', () => {
  editorState.rotation += 90;
  scheduleEditorRender();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
});
document.querySelector('#studioFlipX').addEventListener('click', () => {
  editorState.flipX = !editorState.flipX;
  syncEditorControls();
  scheduleEditorRender();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
});
document.querySelector('#studioFlipY').addEventListener('click', () => {
  editorState.flipY = !editorState.flipY;
  syncEditorControls();
  scheduleEditorRender();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
});
const studioShadowGroup = document.querySelector('#studioShadowGroup');
if (studioShadowGroup) studioShadowGroup.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-shadow]');
  if (!btn) return;
  editorState.shadowMode = btn.dataset.shadow === 'classic' ? 'classic' : 'detail';
  syncEditorControls();
  scheduleEditorRender();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
});
document.querySelector('#studioPresetGroup').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-preset]');
  if (!btn) return;
  editorState.preset = btn.dataset.preset;
  editorState.brightness = 0;
  editorState.contrast = 0;
  editorState.saturation = 100;
  editorState.blackCrush = 0;
  syncEditorControls();
  scheduleEditorRender();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
});

[
  ['#studioZoom', 'zoom'],
  ['#studioSharpness', 'sharpness'],
  ['#studioBrightness', 'brightness'],
  ['#studioContrast', 'contrast'],
  ['#studioSaturation', 'saturation'],
  ['#studioBlackCrush', 'blackCrush']
].forEach(([selector, key]) => {
  const el = document.querySelector(selector);
  if (!el) return;
  el.addEventListener('input', (event) => {
    const val = Number(event.target.value);
    editorState[key] = val;
    const lblSpec = STUDIO_SLIDER_LABELS[key];
    if (lblSpec && lblSpec[0]) lblSpec[0].textContent = lblSpec[1](val);
    scheduleEditorRender();
    if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
  });
  el.addEventListener('change', () => flushEditorRender());
});

document.querySelector('#studioResetBtn').addEventListener('click', () => {
  Object.assign(editorState, defaultEditorAdjustments());
  syncEditorControls();
  renderEditorCanvas();
  if (typeof notifyEncodeParamsChanged === 'function') notifyEncodeParamsChanged();
  showToast('Đã đặt lại thông số chỉnh sửa.');
});

document.querySelector('#studioExportBtn').addEventListener('click', async () => {
  if (!editorState.sourceImage) {
    showToast('Hãy chọn hoặc tạo ảnh mẫu trước khi tải PNG.');
    return;
  }
  try {
    const blob = await exportCanvasBlob({ deviceFlipY: true });
    if (!blob) throw new Error('Không thể tạo file PNG.');
    const baseName = editorState.fileName.replace(/\.[^.]+$/, '') || 'holocube';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = `${baseName}-240x240.png`;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Đã xuất PNG 240×240 (tự động lật dọc cho Pepper’s Ghost).');
  } catch (err) {
    showToast(err?.message || 'Lỗi khi xuất ảnh PNG.');
  }
});

async function exportCanvasBlob({ deviceFlipY = true } = {}) {
  const rawBlob = await new Promise((resolve) => {
    getCleanExportCanvas({ deviceFlipY }).toBlob((blob) => resolve(blob), 'image/png');
  });
  if (!rawBlob || !deviceFlipY) return rawBlob;
  if (window.HoloCubeSmartExport?.tagPngBlobDeviceFlipY) {
    return window.HoloCubeSmartExport.tagPngBlobDeviceFlipY(rawBlob, true);
  }
  return rawBlob;
}

async function saveStudioImageToMedia() {
  const blob = await exportCanvasBlob({ deviceFlipY: true });
  if (!blob) throw new Error('Không thể xuất ảnh từ mục Tạo hologram.');
  const baseName = editorState.fileName.replace(/\.[^.]+$/, '') || 'holocube';
  const targetName = editorState.sourceMediaId
    ? editorState.fileName
    : `${baseName}-240x240.png`;

  if (editorState.sourceMediaId) {
    try {
      const updated = await HoloCubeAdapter.updateMedia(editorState.sourceMediaId, {
        name: targetName,
        mimeType: 'image/png',
        width: EDITOR_SIZE,
        height: EDITOR_SIZE,
        blob
      });
      if (typeof seedMediaOrientationCache === 'function') seedMediaOrientationCache(updated, true, blob);
      return { record: updated, updatedExisting: true };
    } catch (err) {
      if (err?.status !== 404 && err?.code !== 'NOT_FOUND') throw err;
      editorState.sourceMediaId = null;
    }
  }
  const created = await HoloCubeAdapter.importMedia({
    name: targetName,
    mimeType: 'image/png',
    width: EDITOR_SIZE,
    height: EDITOR_SIZE,
    blob
  });
  if (typeof seedMediaOrientationCache === 'function') seedMediaOrientationCache(created, true, blob);
  editorState.sourceMediaId = created.id;
  editorState.fileName = created.name;
  studioFileName.textContent = created.name;
  return { record: created, updatedExisting: false };
}

document.querySelector('#studioApplyBtn').addEventListener('click', async () => {
  if (!editorState.sourceImage) {
    showToast('Hãy chọn ảnh, GIF hoặc video trước khi áp dụng.');
    return;
  }
  if (editorState.sourceType === 'video' || editorState.sourceType === 'gif') {
    showToast('Hãy bấm "Mã hóa MJPEG" rồi "Lưu vào Media" để phát nội dung động lên Dashboard.');
    return;
  }
  try {
    const { record } = await saveStudioImageToMedia();
    mediaState.selectedId = record.id;
    await HoloCubeAdapter.selectMedia(record.id);
    await refreshMediaLibrary();
    await refreshStatus();
    switchView('overview');
    showToast(`Đã lưu "${record.name}" và phát lên Dashboard.`);
  } catch (err) {
    showToast(err.message || 'Lỗi khi áp dụng ảnh.');
  }
});

document.querySelector('#studioSaveMediaBtn').addEventListener('click', async () => {
  if (!editorState.sourceImage) {
    showToast('Hãy chọn ảnh trước khi lưu vào Media.');
    return;
  }
  if (editorState.sourceType === 'video' || editorState.sourceType === 'gif') {
    showToast('Hãy bấm "Mã hóa MJPEG" rồi dùng nút "Lưu vào Media" bên dưới.');
    return;
  }
  try {
    const { record, updatedExisting } = await saveStudioImageToMedia();
    mediaState.selectedId = record.id;
    await refreshMediaLibrary();
    await refreshStatus();
    showToast(updatedExisting
      ? `Đã cập nhật thành phẩm "${record.name}" trong thư viện.`
      : `Đã lưu thành phẩm "${record.name}" vào thư viện.`);
  } catch (err) {
    showToast(err.message || 'Lỗi khi lưu ảnh vào Media.');
  }
});

// --- Media Library (IndexedDB via HoloCubeAdapter) ---
const mediaGrid = document.querySelector('#mediaGrid');
const mediaEmptyState = document.querySelector('#mediaEmptyState');
const mediaSearchInput = document.querySelector('#mediaSearchInput');
const mediaLibrarySummary = document.querySelector('#mediaLibrarySummary');
const mediaNowPlaying = document.querySelector('#mediaNowPlaying');
const mediaPreviewName = document.querySelector('#mediaPreviewName');
const mediaPreviewImg = document.querySelector('#mediaPreviewImg');
const mediaPreviewPlaceholder = document.querySelector('#mediaPreviewPlaceholder');
const mediaPreviewDetails = document.querySelector('#mediaPreviewDetails');
const mediaPreviewPlayBtn = document.querySelector('#mediaPreviewPlayBtn');
const mediaPlaySelectedBtn = document.querySelector('#mediaPlaySelectedBtn');
const mediaEditSelectedBtn = document.querySelector('#mediaEditSelectedBtn');

const mediaState = {
  items: [],
  activeMediaId: null,
  selectedId: null,
  renamingId: null,
  confirmDeleteId: null,
  query: '',
  objectUrls: new Map(),
  previewObjectUrl: null,
  previewFrameUrls: [],
  previewFrameIdx: 0,
  previewPlaying: false,
  previewTimerId: 0,
  previewKey: null,
  previewController: null
};

function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortType(mimeType, name) {
  if (mimeType && mimeType.includes('/')) {
    return mimeType.split('/')[1].toUpperCase().replace('JPEG', 'JPG');
  }
  const ext = String(name || '').split('.').pop();
  return ext ? ext.toUpperCase() : 'IMG';
}

function revokeMediaObjectUrls() {
  mediaState.objectUrls.forEach((url) => URL.revokeObjectURL(url));
  mediaState.objectUrls.clear();
}

function getItemCacheKey(item) {
  return `${item.id}:${item.sizeBytes || 0}:${item.updatedAt || ''}`;
}

const mediaOrientationCache = new Map();

function seedMediaOrientationCache(item, flippedY, blob = null) {
  if (!item || !item.id) return;
  const key = getItemCacheKey(item);
  const existing = mediaOrientationCache.get(key);
  if (existing?.objectUrl) URL.revokeObjectURL(existing.objectUrl);
  const objectUrl = blob ? URL.createObjectURL(blob) : (mediaState.objectUrls.get(key) || null);
  mediaOrientationCache.set(key, { flippedY: Boolean(flippedY), objectUrl });
  if (objectUrl) mediaState.objectUrls.set(key, objectUrl);
}

async function detectBlobDeviceFlipY(blob) {
  if (!blob || !window.HoloCubeSmartExport?.detectMediaDeviceFlipY) return false;
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return Boolean(window.HoloCubeSmartExport.detectMediaDeviceFlipY(bytes));
  } catch (_) {
    return false;
  }
}

async function resolveMediaOrientationEntry(item, { fetchIfMissing = true } = {}) {
  if (!item) return { flippedY: false, objectUrl: null };
  const key = getItemCacheKey(item);
  const cached = mediaOrientationCache.get(key);
  if (cached && cached.flippedY !== undefined && !cached.promise) return cached;
  if (cached?.promise) return cached.promise;

  if (item.blob instanceof Blob) {
    const p = (async () => {
      const flippedY = await detectBlobDeviceFlipY(item.blob);
      const url = mediaState.objectUrls.get(key) || URL.createObjectURL(item.blob);
      mediaState.objectUrls.set(key, url);
      const entry = { flippedY, objectUrl: url };
      mediaOrientationCache.set(key, entry);
      return entry;
    })();
    mediaOrientationCache.set(key, { flippedY: false, promise: p });
    return p;
  }

  if (!fetchIfMissing) return { flippedY: false, objectUrl: null };

  const p = (async () => {
    try {
      const blob = await HoloCubeAdapter.fetchMediaBlob(item);
      if (!blob) {
        const entry = { flippedY: false, objectUrl: item.fileUrl || null };
        mediaOrientationCache.set(key, entry);
        return entry;
      }
      const flippedY = await detectBlobDeviceFlipY(blob);
      const url = URL.createObjectURL(blob);
      mediaState.objectUrls.set(key, url);
      const entry = { flippedY, objectUrl: url };
      mediaOrientationCache.set(key, entry);
      return entry;
    } catch (_) {
      mediaOrientationCache.delete(key);
      return { flippedY: false, objectUrl: item.fileUrl || null };
    }
  })();
  mediaOrientationCache.set(key, { flippedY: false, promise: p });
  return p;
}

function applyImageElementOrientation(item, imgEl, { setSrc = false } = {}) {
  if (!imgEl || !item) return;
  if (item.kind === 'video') {
    imgEl.classList?.remove('is-device-flipped');
    return;
  }
  const key = getItemCacheKey(item);
  imgEl.dataset.orientKey = key;
  const cached = mediaOrientationCache.get(key);
  if (cached && !cached.promise) {
    imgEl.classList?.toggle('is-device-flipped', Boolean(cached.flippedY));
    if (setSrc && cached.objectUrl && imgEl.getAttribute('src') !== cached.objectUrl) {
      imgEl.src = cached.objectUrl;
    }
    return;
  }
  resolveMediaOrientationEntry(item).then((entry) => {
    if (imgEl.dataset.orientKey !== key) return;
    imgEl.classList?.toggle('is-device-flipped', Boolean(entry.flippedY));
    if (setSrc && entry.objectUrl && imgEl.getAttribute('src') !== entry.objectUrl) {
      imgEl.src = entry.objectUrl;
    }
  });
}

function syncDashboardStaticImageOrientation(status, imgSrc) {
  if (!previewCustomImage) return;
  const key = status.activeMediaId
    ? `dash:${status.activeMediaId}:${status.activeMediaUpdatedAt || 0}`
    : `dash:${imgSrc}`;
  const existingItem = status.activeMediaId
    ? mediaState.items.find((x) => x.id === status.activeMediaId)
    : null;
  if (existingItem) {
    applyImageElementOrientation(existingItem, previewCustomImage, { setSrc: true });
    return;
  }
  // If static image item metadata is not yet in mediaState, detect from activeMediaId via fileUrl/cache.
  if (status.activeMediaId) {
    const stub = {
      id: status.activeMediaId,
      kind: 'image',
      fileUrl: imgSrc,
      sizeBytes: 0,
      updatedAt: status.activeMediaUpdatedAt || 0
    };
    const cKey = getItemCacheKey(stub);
    const cached = mediaOrientationCache.get(cKey);
    if (cached && !cached.promise) {
      previewCustomImage.classList?.toggle('is-device-flipped', Boolean(cached.flippedY));
      const targetSrc = cached.objectUrl || imgSrc;
      if (previewCustomImage.getAttribute('src') !== targetSrc) previewCustomImage.src = targetSrc;
      return;
    }
    if (previewCustomImage.getAttribute('src') !== imgSrc) previewCustomImage.src = imgSrc;
    previewCustomImage.dataset.orientKey = cKey;
    resolveMediaOrientationEntry(stub).then((entry) => {
      if (previewCustomImage.dataset.orientKey !== cKey) return;
      previewCustomImage.classList?.toggle('is-device-flipped', Boolean(entry.flippedY));
    });
    return;
  }
  if (previewCustomImage.getAttribute('src') !== imgSrc) previewCustomImage.src = imgSrc;
  previewCustomImage.classList?.remove('is-device-flipped');
}

function getItemObjectUrl(item) {
  if (!item) return '';
  if (item.thumbnailUrl) return item.thumbnailUrl;
  const thumbOrBlob = item.kind === 'video' ? (item.thumbnailBlob || null) : item.blob;
  if (!thumbOrBlob) return item.fileUrl || '';
  const key = getItemCacheKey(item);
  if (!mediaState.objectUrls.has(key)) {
    mediaState.objectUrls.set(key, URL.createObjectURL(thumbOrBlob));
  }
  return mediaState.objectUrls.get(key);
}

function pruneMediaObjectUrls(items) {
  const validKeys = new Set((items || []).map(getItemCacheKey));
  mediaState.objectUrls.forEach((url, key) => {
    if (!validKeys.has(key)) {
      URL.revokeObjectURL(url);
      mediaState.objectUrls.delete(key);
      mediaOrientationCache.delete(key);
    }
  });
}

function updateMediaSelectionInPlace(nextId) {
  mediaState.selectedId = nextId;
  mediaGrid.querySelectorAll('.media-card').forEach((card) => {
    card.classList.toggle('is-selected', card.dataset.mediaId === nextId);
  });
  updateMediaPreviewPanel();
}

function updateMediaStatusBanner(status, storage) {
  if (!mediaLibrarySummary || !mediaNowPlaying) return;
  const count = storage?.itemCount ?? mediaState.items.length;
  const totalBytes = storage?.usedBytes ?? mediaState.items.reduce((s, x) => s + (x.sizeBytes || 0), 0);
  const vidCount = mediaState.items.filter((x) => x.kind === 'video').length;
  const imgCount = Math.max(0, count - vidCount);
  mediaLibrarySummary.textContent = vidCount > 0
    ? `${count} mục (${imgCount} ảnh, ${vidCount} video) · ${formatBytes(totalBytes)}`
    : `${count} mục · ${formatBytes(totalBytes)}`;
  if (status?.activeMediaKind === 'aquarium') {
    mediaNowPlaying.textContent = 'Đang phát: Live Aquarium';
  } else if (status?.activeMediaKind === 'video' && status?.activeMediaId) {
    mediaNowPlaying.textContent = `Đang phát: ${status.media || 'Video MJPEG'} (${status.activeMediaFps || 20} FPS)`;
  } else if (status?.customImageUrl) {
    mediaNowPlaying.textContent = `Đang phát: ${status.media || 'Ảnh tĩnh'}`;
  } else {
    mediaNowPlaying.textContent = 'Đang phát: Orbital bloom (mặc định)';
  }
}

function stopMediaPreviewVideo() {
  if (mediaState.previewTimerId) {
    clearInterval(mediaState.previewTimerId);
    mediaState.previewTimerId = 0;
  }
  mediaState.previewPlaying = false;
  if (mediaPreviewPlayBtn) {
    mediaPreviewPlayBtn.textContent = '▶ Phát thử';
    mediaPreviewPlayBtn.classList.remove('is-selected');
  }
}

function clearMediaPreviewFrames() {
  mediaState.previewController?.abort();
  mediaState.previewController = null;
  mediaState.previewKey = null;
  stopMediaPreviewVideo();
  if (mediaState.previewObjectUrl) {
    URL.revokeObjectURL(mediaState.previewObjectUrl);
    mediaState.previewObjectUrl = null;
  }
  mediaState.previewFrameUrls.forEach((u) => URL.revokeObjectURL(u));
  mediaState.previewFrameUrls = [];
  mediaState.previewFrameIdx = 0;
}

function startMediaPreviewLoop(fps) {
  stopMediaPreviewVideo();
  if (!mediaState.previewFrameUrls.length) return;
  mediaState.previewPlaying = true;
  mediaPreviewPlayBtn.textContent = '❚❚ Tạm dừng';
  mediaPreviewPlayBtn.classList.add('is-selected');
  const draw = () => {
    const idx = mediaState.previewFrameIdx % mediaState.previewFrameUrls.length;
    mediaPreviewImg.src = mediaState.previewFrameUrls[idx];
  };
  draw();
  mediaState.previewTimerId = setInterval(() => {
    mediaState.previewFrameIdx = (mediaState.previewFrameIdx + 1) % mediaState.previewFrameUrls.length;
    draw();
  }, Math.max(16, Math.round(1000 / Math.max(1, fps || 20))));
}

async function updateMediaPreviewPanel() {
  if (document.hidden || mediaView.hidden || mediaMutationActive) return;
  const item = mediaState.items.find((x) => x.id === mediaState.selectedId) || null;
  const key = item ? `${item.id}:${item.updatedAt || 0}` : null;
  if (item && key === mediaState.previewKey) return;
  clearMediaPreviewFrames();
  if (!item) {
    mediaPreviewName.textContent = 'Chưa chọn nội dung';
    mediaPreviewImg.hidden = true;
    mediaPreviewImg.removeAttribute('src');
    mediaPreviewPlaceholder.hidden = false;
    mediaPreviewDetails.textContent = 'Dung lượng và kích thước sẽ hiển thị tại đây.';
    mediaPreviewPlayBtn.hidden = true;
    mediaPlaySelectedBtn.disabled = true;
    mediaEditSelectedBtn.disabled = true;
    return;
  }

  mediaPreviewName.textContent = item.name;
  mediaPreviewPlaceholder.hidden = true;
  mediaPreviewImg.hidden = false;
  mediaPreviewImg.classList?.remove('is-device-flipped');
  mediaPlaySelectedBtn.disabled = false;
  mediaState.previewKey = key;
  const controller = new AbortController();
  mediaState.previewController = controller;

  if (item.kind === 'video') {
    const fps = item.fps || 20;
    const dur = item.durationSec ? `${Number(item.durationSec).toFixed(2)}s` : '—';
    mediaPreviewDetails.textContent = `MJPEG · ${item.width}×${item.height} px · ${fps} FPS · ${dur} · ${formatBytes(item.sizeBytes)}`;
    mediaEditSelectedBtn.disabled = true;
    mediaPreviewPlayBtn.hidden = false;
    if (item.thumbnailUrl) {
      mediaPreviewImg.src = item.thumbnailUrl;
    } else if (item.thumbnailBlob) {
      const url = URL.createObjectURL(item.thumbnailBlob);
      mediaState.previewObjectUrl = url;
      mediaPreviewImg.src = url;
    }
  } else {
    mediaPreviewPlayBtn.hidden = true;
    mediaEditSelectedBtn.disabled = false;
    mediaPreviewDetails.textContent = `${formatShortType(item.mimeType, item.name)} · ${item.width}×${item.height} px · ${formatBytes(item.sizeBytes)}`;
  }

  try {
    // A large video keeps its thumbnail; "Phát thử" downloads it (see canAutoLoadMotion).
    if (item.kind === 'video' && !(await canAutoLoadMotion(item))) return;
    if (controller.signal.aborted) return;
    const blob = await HoloCubeAdapter.fetchMediaBlob(item, controller.signal);
    if (controller.signal.aborted) return;
    if (item.kind === 'video') {
      await showMediaPreviewMotion(item, blob, controller.signal);
    } else if (blob) {
      const flippedY = await detectBlobDeviceFlipY(blob);
      if (controller.signal.aborted) return;
      seedMediaOrientationCache(item, flippedY, blob);
      mediaPreviewImg.classList?.toggle('is-device-flipped', flippedY);
      const cachedUrl = mediaOrientationCache.get(getItemCacheKey(item))?.objectUrl;
      if (!cachedUrl) mediaState.previewObjectUrl = URL.createObjectURL(blob);
      mediaPreviewImg.src = cachedUrl || mediaState.previewObjectUrl;
    } else if (item.fileUrl) {
      mediaPreviewImg.classList?.remove('is-device-flipped');
      mediaPreviewImg.src = item.fileUrl;
    }
  } catch (_) {
    if (!controller.signal.aborted && item.kind !== 'video' && item.fileUrl) mediaPreviewImg.src = item.fileUrl;
  } finally {
    if (mediaState.previewController === controller) mediaState.previewController = null;
  }
}

async function showMediaPreviewMotion(item, blob, signal) {
  if (!window.HoloCubeEncoder || !blob) return;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (signal.aborted) return;
  const flippedY = Boolean(window.HoloCubeSmartExport?.detectMediaDeviceFlipY?.(bytes));
  const frames = window.HoloCubeEncoder.parseMjpegFrames(bytes);
  if (!frames.length) return;
  mediaPreviewImg.classList?.toggle('is-device-flipped', flippedY);
  mediaState.previewFrameUrls = frames.map((b) => URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })));
  startMediaPreviewLoop(item.fps || 20);
}

// Downloads a video whose automatic preview was skipped because of its size.
async function loadMediaPreviewMotion(item) {
  if (mediaState.previewController || mediaState.previewKey !== `${item.id}:${item.updatedAt || 0}`) return;
  const controller = new AbortController();
  mediaState.previewController = controller;
  mediaPreviewPlayBtn.disabled = true;
  mediaPreviewPlayBtn.textContent = 'Đang tải…';
  try {
    const blob = await HoloCubeAdapter.fetchMediaBlob(item, controller.signal);
    if (!controller.signal.aborted) await showMediaPreviewMotion(item, blob, controller.signal);
  } catch (err) {
    if (!controller.signal.aborted) showToast(err?.message || 'Không tải được video để xem thử.');
  } finally {
    if (mediaState.previewController === controller) mediaState.previewController = null;
    mediaPreviewPlayBtn.disabled = false;
    if (!mediaState.previewPlaying) mediaPreviewPlayBtn.textContent = '▶ Phát thử';
  }
}

function renderMediaLibrary() {
  pruneMediaObjectUrls(mediaState.items);
  const query = mediaState.query.trim().toLowerCase();
  const filtered = query
    ? mediaState.items.filter((item) => {
      const fmt = formatShortType(item.mimeType, item.name).toLowerCase();
      return item.name.toLowerCase().includes(query) || fmt.includes(query);
    })
    : mediaState.items;

  mediaEmptyState.hidden = mediaState.items.length > 0;
  mediaGrid.innerHTML = '';

  if (mediaState.items.length > 0 && filtered.length === 0) {
    const emptyFilter = document.createElement('div');
    emptyFilter.className = 'card media-empty-state';
    emptyFilter.innerHTML = '<strong>Không tìm thấy nội dung phù hợp</strong><p>Thử từ khóa khác hoặc xóa bộ lọc tìm kiếm.</p>';
    mediaGrid.appendChild(emptyFilter);
    updateMediaPreviewPanel();
    return;
  }

  filtered.forEach((item) => {
    const card = document.createElement('article');
    card.className = 'card media-card';
    card.dataset.mediaId = item.id;
    if (item.id === mediaState.selectedId) card.classList.add('is-selected');
    if (item.id === mediaState.activeMediaId) card.classList.add('is-playing');

    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'media-thumb-btn';
    thumbBtn.setAttribute('aria-label', `Xem trước ${item.name}`);
    const img = document.createElement('img');
    img.src = getItemObjectUrl(item);
    img.alt = item.name;
    applyImageElementOrientation(item, img, { setSrc: item.kind !== 'video' });
    thumbBtn.appendChild(img);
    if (item.id === mediaState.activeMediaId) {
      const tag = document.createElement('span');
      tag.className = 'media-playing-tag';
      tag.textContent = 'Đang phát';
      thumbBtn.appendChild(tag);
    }
    const typeTag = document.createElement('span');
    typeTag.className = `media-type-tag${item.kind === 'video' ? ' is-video' : ''}`;
    typeTag.textContent = item.kind === 'video' ? 'VIDEO' : 'ẢNH';
    thumbBtn.appendChild(typeTag);
    thumbBtn.addEventListener('click', () => {
      updateMediaSelectionInPlace(item.id);
    });

    const body = document.createElement('div');
    body.className = 'media-card-body';

    const title = document.createElement('h3');
    title.className = 'media-card-title';
    title.title = item.name;
    title.textContent = item.name;

    const meta = document.createElement('p');
    meta.className = 'media-card-meta';
    if (item.kind === 'video') {
      const dur = item.durationSec ? `${Number(item.durationSec).toFixed(1)}s` : '—';
      meta.textContent = `MJPEG · ${item.width}×${item.height} · ${item.fps || 20} FPS · ${dur} · ${formatBytes(item.sizeBytes)}`;
    } else {
      meta.textContent = `${formatShortType(item.mimeType, item.name)} · ${item.width}×${item.height} · ${formatBytes(item.sizeBytes)}`;
    }

    const actions = document.createElement('div');
    actions.className = 'media-card-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'media-mini-btn is-primary';
    playBtn.textContent = item.id === mediaState.activeMediaId ? 'Đang phát' : 'Phát';
    playBtn.addEventListener('click', () => playMediaOnDashboard(item.id));

    actions.appendChild(playBtn);
    if (item.kind !== 'video') {
      const studioBtn = document.createElement('button');
      studioBtn.type = 'button';
      studioBtn.className = 'media-mini-btn';
      studioBtn.textContent = 'Sửa';
      studioBtn.addEventListener('click', () => openMediaInStudio(item.id));
      actions.appendChild(studioBtn);
    }

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'media-mini-btn';
    renameBtn.textContent = 'Đổi tên';
    renameBtn.addEventListener('click', () => {
      mediaState.renamingId = mediaState.renamingId === item.id ? null : item.id;
      mediaState.confirmDeleteId = null;
      renderMediaLibrary();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'media-mini-btn is-danger';
    delBtn.textContent = 'Xóa';
    delBtn.addEventListener('click', () => {
      mediaState.confirmDeleteId = mediaState.confirmDeleteId === item.id ? null : item.id;
      mediaState.renamingId = null;
      renderMediaLibrary();
    });

    actions.append(renameBtn, delBtn);
    body.append(title, meta, actions);

    if (mediaState.renamingId === item.id) {
      const box = document.createElement('div');
      box.className = 'media-inline-box';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'media-inline-input';
      input.value = item.name;
      input.setAttribute('aria-label', 'Tên ảnh mới');
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'media-mini-btn is-primary';
      saveBtn.textContent = 'Lưu tên';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'media-mini-btn';
      cancelBtn.textContent = 'Hủy';
      const commitRename = async () => {
        const nextName = input.value.trim();
        if (!nextName) {
          showToast('Tên nội dung không được để trống.');
          return;
        }
        try {
          await HoloCubeAdapter.renameMedia(item.id, nextName);
          mediaState.renamingId = null;
          await refreshMediaLibrary();
          await refreshStatus();
          showToast('Đã đổi tên nội dung.');
        } catch (err) {
          showToast(err?.message || 'Lỗi khi đổi tên nội dung.');
        }
      };
      saveBtn.addEventListener('click', commitRename);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commitRename();
        if (e.key === 'Escape') { mediaState.renamingId = null; renderMediaLibrary(); }
      });
      cancelBtn.addEventListener('click', () => { mediaState.renamingId = null; renderMediaLibrary(); });
      box.append(input, saveBtn, cancelBtn);
      body.appendChild(box);
    }

    if (mediaState.confirmDeleteId === item.id) {
      const box = document.createElement('div');
      box.className = 'media-inline-box';
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'media-mini-btn is-danger';
      confirmBtn.textContent = 'Xác nhận xóa';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'media-mini-btn';
      cancelBtn.textContent = 'Hủy';
      confirmBtn.addEventListener('click', async () => {
        if (!beginMediaMutation()) return;
        confirmBtn.disabled = cancelBtn.disabled = true;
        try {
          await deleteMediaFromLibrary(item.id);
        } finally {
          confirmBtn.disabled = cancelBtn.disabled = false;
          finishMediaMutation();
          void updateMediaPreviewPanel();
        }
      });
      cancelBtn.addEventListener('click', () => { mediaState.confirmDeleteId = null; renderMediaLibrary(); });
      box.append(confirmBtn, cancelBtn);
      body.appendChild(box);
    }

    card.append(thumbBtn, body);
    mediaGrid.appendChild(card);
  });

  updateMediaPreviewPanel();
}

async function deleteMediaFromLibrary(id) {
  let status;
  try {
    status = await HoloCubeAdapter.deleteMedia(id);
  } catch (err) {
    showToast(err?.message || 'Lỗi khi xóa nội dung.');
    return;
  }
  mediaState.confirmDeleteId = null;
  mediaState.activeMediaId = status.activeMediaId || null;
  mediaState.items = mediaState.items.filter((item) => item.id !== id);
  if (mediaState.selectedId === id) {
    mediaState.selectedId = mediaState.activeMediaId || mediaState.items[0]?.id || null;
  }
  latestStorageCache = null;
  latestStorageFetchedAt = 0;
  applyTelemetryStatus(status);
  renderMediaLibrary();
  showToast('Đã xóa nội dung khỏi thư viện.');
}

async function refreshMediaLibrary() {
  if (mediaMutationActive) return;
  const revision = mediaLibraryRevision;
  try {
    const freshStatus = latestStatusCache && (Date.now() - latestStatusFetchedAt) < 2500 ? latestStatusCache : null;
    const [items, status] = await Promise.all([
      HoloCubeAdapter.listMedia(),
      freshStatus || refreshStatus()
    ]);
    if (revision !== mediaLibraryRevision) return;
    const storage = storageFromStatus(status) || latestStorageCache;
    mediaState.items = items || [];
    mediaState.activeMediaId = status?.activeMediaId || null;
    if (!mediaState.selectedId && mediaState.items.length > 0) {
      mediaState.selectedId = mediaState.activeMediaId || mediaState.items[0].id;
    } else if (mediaState.selectedId && !mediaState.items.some((x) => x.id === mediaState.selectedId)) {
      mediaState.selectedId = mediaState.items[0]?.id || null;
    }
    if (status) updateMediaStatusBanner(status, storage);
    renderMediaLibrary();
  } catch (err) {
    showToast(err?.message || 'Không thể tải thư viện ảnh/video.');
  }
}

async function playMediaOnDashboard(id) {
  try {
    await HoloCubeAdapter.selectMedia(id);
    await refreshMediaLibrary();
    await refreshStatus();
    switchView('overview');
    showToast('Đã phát nội dung trên Hologram Preview.');
  } catch (err) {
    showToast(err?.message || 'Không thể chọn phát nội dung này.');
  }
}

async function openMediaInStudio(id) {
  try {
    const item = await HoloCubeAdapter.getMediaItem(id);
    const blob = await HoloCubeAdapter.fetchMediaBlob(item || { id });
    if (!item || !blob) {
      showToast('Không tìm thấy dữ liệu ảnh.');
      return;
    }
    const alreadyFlippedY = await detectBlobDeviceFlipY(blob);
    seedMediaOrientationCache(item, alreadyFlippedY, blob);
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let sourceForEditor = img;
      if (alreadyFlippedY) {
        const w = img.naturalWidth || img.width || EDITOR_SIZE;
        const h = img.naturalHeight || img.height || EDITOR_SIZE;
        const uprightCanvas = document.createElement('canvas');
        uprightCanvas.width = w;
        uprightCanvas.height = h;
        const uctx = uprightCanvas.getContext('2d');
        uctx.setTransform(1, 0, 0, -1, 0, h);
        uctx.drawImage(img, 0, 0, w, h);
        sourceForEditor = uprightCanvas;
      }
      loadImageIntoEditor(sourceForEditor, item.name, item.id);
      switchView('studio');
      showToast(`Đang chỉnh sửa "${item.name}" trong mục Tạo hologram.`);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('Không thể mở ảnh trong mục Tạo hologram.');
    };
    img.src = url;
  } catch (err) {
    showToast(err?.message || 'Không thể tải ảnh để chỉnh sửa.');
  }
}

mediaSearchInput.addEventListener('input', (event) => {
  mediaState.query = event.target.value || '';
  renderMediaLibrary();
});
mediaPlaySelectedBtn.addEventListener('click', () => {
  if (mediaState.selectedId) playMediaOnDashboard(mediaState.selectedId);
});
mediaEditSelectedBtn.addEventListener('click', () => {
  if (mediaState.selectedId) openMediaInStudio(mediaState.selectedId);
});

syncEditorControls();
renderEditorCanvas();

mediaPreviewPlayBtn.addEventListener('click', () => {
  if (mediaState.previewPlaying) {
    stopMediaPreviewVideo();
    return;
  }
  const item = mediaState.items.find((x) => x.id === mediaState.selectedId);
  if (item?.kind === 'video' && !mediaState.previewFrameUrls.length) {
    void loadMediaPreviewMotion(item);
    return;
  }
  startMediaPreviewLoop(item?.fps || 20);
});

// --- Dashboard MJPEG Playback (Phase 6A) ---
const dashboardMjpeg = {
  activeKey: null,
  loadingKey: null,
  controller: null,
  frameUrls: [],
  frameIndex: 0,
  sourceFps: 20,
  targetFps: 20,
  deviceFlippedY: false,
  startedAt: 0,
  timerId: 0,
  onScreen: true,
  posterKey: null,
  requestedKey: null
};
const previewMotionBtn = document.querySelector?.('#previewMotionBtn') || null;

// The ESP32 HTTP server answers one request at a time, so downloading a multi-megabyte video would hold up
// every tap, upload and status poll meanwhile. Small or already browser-cached videos animate right away;
// larger ones show their thumbnail until the user asks for motion.
const MOTION_AUTOLOAD_BYTES = 256 * 1024;
async function canAutoLoadMotion(item) {
  if (!item) return false;
  if (item.blob instanceof Blob || HoloCubeAdapter.getTransportMode?.() === 'simulation') return true;
  const size = Number(item.sizeBytes);
  if (!(size > MOTION_AUTOLOAD_BYTES)) return true;
  if (!item.fileUrl || typeof fetch !== 'function') return false;
  try {
    // Answered from the HTTP cache only; never reaches the device.
    const res = await fetch(item.fileUrl, { cache: 'only-if-cached', mode: 'same-origin' });
    res.body?.cancel?.();
    return res.ok;
  } catch (_) {
    return false;
  }
}

function setDashboardMotionButton(text, disabled = false) {
  if (!previewMotionBtn) return;
  previewMotionBtn.hidden = !text;
  previewMotionBtn.disabled = disabled;
  if (text) previewMotionBtn.textContent = text;
}

function showDashboardMotionPoster(item, key, text) {
  dashboardMjpeg.posterKey = key;
  previewCustomImage.classList?.remove('is-device-flipped');
  if (item?.thumbnailUrl) {
    if (previewCustomImage.getAttribute?.('src') !== item.thumbnailUrl) previewCustomImage.src = item.thumbnailUrl;
  } else {
    previewCustomImage.removeAttribute?.('src');
  }
  const size = Number(item?.sizeBytes) > 0 && typeof formatBytes === 'function' ? ` · ${formatBytes(item.sizeBytes)}` : '';
  setDashboardMotionButton(text || `▶ Xem chuyển động${size}`);
}

previewMotionBtn?.addEventListener('click', () => {
  const key = dashboardMjpeg.posterKey;
  if (!key || !latestStatusCache) return;
  dashboardMjpeg.requestedKey = key;
  void syncDashboardMjpeg(latestStatusCache);
});

if (typeof IntersectionObserver === 'function' && typeof previewStage !== 'undefined') {
  new IntersectionObserver((entries) => {
    dashboardMjpeg.onScreen = entries[entries.length - 1].isIntersecting;
  }).observe(previewStage);
}

function stopDashboardMjpegTimer() {
  if (dashboardMjpeg.timerId) {
    cancelAnimationFrame(dashboardMjpeg.timerId);
    dashboardMjpeg.timerId = 0;
  }
}

function cancelDashboardMjpegLoad() {
  dashboardMjpeg.controller?.abort();
  dashboardMjpeg.controller = null;
  dashboardMjpeg.loadingKey = null;
}

function stopDashboardMjpeg() {
  stopDashboardMjpegTimer();
  cancelDashboardMjpegLoad();
  dashboardMjpeg.activeKey = null;
  dashboardMjpeg.posterKey = null;
  setDashboardMotionButton(null);
  dashboardMjpeg.frameUrls.forEach((u) => URL.revokeObjectURL(u));
  dashboardMjpeg.frameUrls = [];
  dashboardMjpeg.frameIndex = 0;
  dashboardMjpeg.deviceFlippedY = false;
  previewCustomImage.classList?.remove('is-device-flipped');
}

function startDashboardMjpegTimer() {
  stopDashboardMjpegTimer();
  if (!dashboardMjpeg.frameUrls.length) return;
  previewCustomImage.classList?.toggle('is-device-flipped', Boolean(dashboardMjpeg.deviceFlippedY));
  const total = dashboardMjpeg.frameUrls.length;
  const srcFps = Math.max(1, dashboardMjpeg.sourceFps || 20);
  const renderFps = Math.max(1, Math.min(srcFps, dashboardMjpeg.targetFps || srcFps, PREVIEW_MAX_FPS));
  const frameMs = 1000 / renderFps;
  dashboardMjpeg.startedAt = performance.now() - (dashboardMjpeg.frameIndex / srcFps) * 1000;

  let lastDraw = -Infinity;
  let shownIdx = -1;
  const draw = (now) => {
    if (now - lastDraw < frameMs - 1) return;
    lastDraw = now;
    const elapsedSec = (now - dashboardMjpeg.startedAt) / 1000;
    // Wall-clock frame mapping preserves video speed even when Target FPS is lowered (Eco mode).
    const idx = Math.floor(elapsedSec * srcFps) % total;
    dashboardMjpeg.frameIndex = idx;
    if (idx === shownIdx) return;
    shownIdx = idx;
    previewCustomImage.src = dashboardMjpeg.frameUrls[idx];
  };
  const loop = (now) => {
    dashboardMjpeg.timerId = requestAnimationFrame(loop);
    // Skip image swaps while the preview is scrolled out of view.
    if (dashboardMjpeg.onScreen) draw(now);
  };
  draw(performance.now());
  dashboardMjpeg.timerId = requestAnimationFrame(loop);
}

async function syncDashboardMjpeg(status) {
  const key = `${status.activeMediaId}:${status.activeMediaUpdatedAt || 0}:${status.activeMediaFps || 20}`;
  const nextTargetFps = Number(status.targetFps) || 20;
  const overviewActive = !overviewView.hidden && !document.hidden;
  if (!overviewActive) {
    stopDashboardMjpegTimer();
    cancelDashboardMjpegLoad();
    return;
  }
  if (dashboardMjpeg.activeKey === key) {
    const fpsChanged = dashboardMjpeg.targetFps !== nextTargetFps;
    dashboardMjpeg.targetFps = nextTargetFps;
    if (overviewActive && status.displayOn && status.playing) {
      if (!dashboardMjpeg.timerId || fpsChanged) startDashboardMjpegTimer();
    } else {
      stopDashboardMjpegTimer();
      if (status.displayOn && dashboardMjpeg.frameUrls.length) {
        previewCustomImage.src = dashboardMjpeg.frameUrls[dashboardMjpeg.frameIndex % dashboardMjpeg.frameUrls.length];
      }
    }
    return;
  }

  if (dashboardMjpeg.loadingKey === key) return;
  // Waiting for the user to ask for motion: keep the thumbnail, send nothing to the device.
  if (dashboardMjpeg.posterKey === key && dashboardMjpeg.requestedKey !== key) return;
  stopDashboardMjpeg();
  const controller = new AbortController();
  dashboardMjpeg.controller = controller;
  dashboardMjpeg.loadingKey = key;
  const requested = dashboardMjpeg.requestedKey === key;
  let item = null;
  try {
    item = await HoloCubeAdapter.getMediaItem(status.activeMediaId, controller.signal);
    if (!item || controller.signal.aborted) return;
    if (!requested && !(await canAutoLoadMotion(item))) {
      if (!controller.signal.aborted) showDashboardMotionPoster(item, key);
      return;
    }
    if (controller.signal.aborted) return;
    if (requested) {
      showDashboardMotionPoster(item, key);
      setDashboardMotionButton('Đang tải chuyển động…', true);
    }
    const blob = await HoloCubeAdapter.fetchMediaBlob(item, controller.signal);
    if (!blob || !window.HoloCubeEncoder || controller.signal.aborted) return;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (controller.signal.aborted) return;
    const frames = window.HoloCubeEncoder.parseMjpegFrames(bytes);
    if (!frames.length) return;
    dashboardMjpeg.deviceFlippedY = Boolean(window.HoloCubeSmartExport?.detectMediaDeviceFlipY?.(bytes));
    dashboardMjpeg.frameUrls = frames.map((b) => URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })));
    dashboardMjpeg.sourceFps = item.fps || status.activeMediaFps || 20;
    dashboardMjpeg.targetFps = nextTargetFps;
    dashboardMjpeg.frameIndex = 0;
    dashboardMjpeg.activeKey = key;
    dashboardMjpeg.posterKey = null;
    setDashboardMotionButton(null);

    const latest = latestStatusCache || status;
    if (latest.activeMediaId !== status.activeMediaId) {
      stopDashboardMjpeg();
      return;
    }
    dashboardMjpeg.targetFps = Number(latest.targetFps) || nextTargetFps;
    previewCustomImage.classList?.toggle('is-device-flipped', Boolean(dashboardMjpeg.deviceFlippedY));
    if (!overviewView.hidden && !document.hidden && latest.displayOn && latest.playing) {
      startDashboardMjpegTimer();
    } else if (latest.displayOn && dashboardMjpeg.frameUrls.length) {
      previewCustomImage.src = dashboardMjpeg.frameUrls[0];
    }
  } catch (_) {
    // A later status poll may retry the current preview.
  } finally {
    if (dashboardMjpeg.controller === controller) {
      dashboardMjpeg.controller = null;
      dashboardMjpeg.loadingKey = null;
      // A requested download that failed returns to the thumbnail so the user can try again.
      if (requested && dashboardMjpeg.activeKey !== key) {
        dashboardMjpeg.requestedKey = null;
        if (item) showDashboardMotionPoster(item, key, '▶ Tải lại chuyển động');
      }
    }
  }
}

// --- Phase 5: Smart Export, MJPEG Encoding, Storage Safety & Encoded Frame Preview ---
const encodeUploadLimit = document.querySelector('#encodeUploadLimit');
const smartModeDesc = document.querySelector('#smartModeDesc');
const smartCustomDrawer = document.querySelector('#smartCustomDrawer');
const smartCustomSummaryVal = document.querySelector('#smartCustomSummaryVal');
const smartSizeKindBadge = document.querySelector('#smartSizeKindBadge');
const encodeFpsGroup = document.querySelector('#encodeFpsGroup');
const encodeQualityInput = document.querySelector('#encodeQualityInput');
const encodeQualityVal = document.querySelector('#encodeQualityVal');
const encodeChroma444Input = document.querySelector('#encodeChroma444Input');
const encodeRgb565CompInput = document.querySelector('#encodeRgb565CompInput');
const encodeProfileSelect = document.querySelector('#encodeProfileSelect');
const metricTargetFps = document.querySelector('#metricTargetFps');
const metricQuality = document.querySelector('#metricQuality');
const metricResolution = document.querySelector('#metricResolution');
const metricOrigSize = document.querySelector('#metricOrigSize');
const metricClipSpan = document.querySelector('#metricClipSpan');
const metricFrameCount = document.querySelector('#metricFrameCount');
const metricEstimatedSize = document.querySelector('#metricEstimatedSize');
const metricEstimateRange = document.querySelector('#metricEstimateRange');
const metricMediaFree = document.querySelector('#metricMediaFree');
const metricAllowedUpload = document.querySelector('#metricAllowedUpload');
const metricRemainingAfter = document.querySelector('#metricRemainingAfter');
const metricEncodedSize = document.querySelector('#metricEncodedSize');
const metricRatio = document.querySelector('#metricRatio');
const smartSafetySummaryText = document.querySelector('#smartSafetySummaryText');
const segUsedBar = document.querySelector('#segUsedBar');
const segExportBar = document.querySelector('#segExportBar');
const segAvailBar = document.querySelector('#segAvailBar');
const segReserveBar = document.querySelector('#segReserveBar');
const segUsedVal = document.querySelector('#segUsedVal');
const segExportVal = document.querySelector('#segExportVal');
const segAvailVal = document.querySelector('#segAvailVal');
const segReserveVal = document.querySelector('#segReserveVal');
const smartSafetyPolicyNote = document.querySelector('#smartSafetyPolicyNote');
const encodeMemoryStatus = document.querySelector('#encodeMemoryStatus');
const encodeMemoryTitle = document.querySelector('#encodeMemoryTitle');
const encodeMemoryDetail = document.querySelector('#encodeMemoryDetail');
const smartSafetySuggestions = document.querySelector('#smartSafetySuggestions');
const smartSuggestionsList = document.querySelector('#smartSuggestionsList');
const encodeStaleNotice = document.querySelector('#encodeStaleNotice');
const encodeTipsCard = document.querySelector('#encodeTipsCard');
const encodeTipsBadge = document.querySelector('#encodeTipsBadge');
const encodeTipsToggle = encodeTipsCard?.querySelector('.encode-tips-toggle');
const encodePresetGroup = document.querySelector('#encodePresetGroup');
const encodeTipsContext = document.querySelector('#encodeTipsContext');
const encodeTipsList = document.querySelector('#encodeTipsList');
const smartPipelineSteps = document.querySelector('#smartPipelineSteps');
const encodeProgressWrap = document.querySelector('#encodeProgressWrap');
const encodeProgressFill = document.querySelector('#encodeProgressFill');
const encodeProgressText = document.querySelector('#encodeProgressText');
const encodeStartBtn = document.querySelector('#encodeStartBtn');
const encodeCancelBtn = document.querySelector('#encodeCancelBtn');
const encodeSaveMediaBtn = document.querySelector('#encodeSaveMediaBtn');
const encodeDownloadBtn = document.querySelector('#encodeDownloadBtn');
const encodedPreviewCard = document.querySelector('#encodedPreviewCard');
const encodedFrameLabel = document.querySelector('#encodedFrameLabel');
const encodedMetaSummary = document.querySelector('#encodedMetaSummary');
const compareStaleBadge = document.querySelector('#compareStaleBadge');
const compareModeGroup = document.querySelector('#compareModeGroup');
const compareZoomGroup = document.querySelector('#compareZoomGroup');
const compareViewport = document.querySelector('#compareViewport');
const compareStage = document.querySelector('#compareStage');
const encodedBeforeCanvas = document.querySelector('#encodedBeforeCanvas');
const encodedBeforeCtx = encodedBeforeCanvas ? encodedBeforeCanvas.getContext('2d', { willReadFrequently: true }) : null;
const encodedPreviewImg = document.querySelector('#encodedPreviewImg');
const compareBadgeBefore = document.querySelector('#compareBadgeBefore');
const compareBadgeAfter = document.querySelector('#compareBadgeAfter');
const compareDivider = document.querySelector('#compareDivider');
const compareTransportBar = document.querySelector('#compareTransportBar');
const encodedPlayBtn = document.querySelector('#encodedPlayBtn');
const encodedPrevFrameBtn = document.querySelector('#encodedPrevFrameBtn');
const encodedNextFrameBtn = document.querySelector('#encodedNextFrameBtn');
const encodedScrubInput = document.querySelector('#encodedScrubInput');

const ESTIMATE_DEBOUNCE_MS = 260;
const ENCODE_FPS_OPTIONS = [10, 15, 20, 25, 30, 35, 40];
const SmartExport = window.HoloCubeSmartExport || null;
const DEFAULT_SMART_MODE = SmartExport?.DEFAULT_MODE || 'balanced';
const DEFAULT_MODE_SPEC = SmartExport?.getModeSpec(DEFAULT_SMART_MODE) || {
  id: 'balanced', label: 'Balanced', fps: 20, quality: 75, chroma444: true,
  description: 'Cân bằng hài hòa giữa độ nét, độ mượt và dung lượng lưu trữ.'
};

const encodeState = {
  fps: DEFAULT_MODE_SPEC.fps,
  quality: DEFAULT_MODE_SPEC.quality,
  chroma444: DEFAULT_MODE_SPEC.chroma444,
  encoderProfile: 'classic',
  rgb565Comp: true,
  imageCompareQuality: 88,
  preset: DEFAULT_SMART_MODE,
  encoding: false,
  saving: false,
  abortController: null,
  estimating: false,
  estimateAbortController: null,
  estimateDebounceTimer: 0,
  estimateResult: null,
  estimateRange: null,
  estimateError: null,
  encodedSignature: null,
  resultStale: false,
  maxUploadBytes: null,
  latestStorage: null,
  storageBudget: null,
  safetyEval: null,
  pipelineStage: 'idle',
  deviceCaps: {
    simulation: true,
    connected: false,
    supportedMinFps: null,
    supportedMaxFps: null,
    targetFps: null,
    reliableMeasuredFps: null,
    spiClockHz: null,
    spiMaxFps: null
  },
  result: null,
  encodedSnapshot: null,
  savedMediaId: null,
  frameUrls: [],
  frameIndex: 0,
  playing: false,
  timerId: 0,
  compareMode: 'split',
  compareSplitPct: 50,
  compareZoom: 1,
  compareRenderToken: 0,
  compareVideoEl: null,
  compareVideoReady: false,
  compareVideoMaxSeek: null,
  compareGifCompositor: null
};

function getSmartModeLabel(modeId) {
  return SmartExport?.getModeSpec(modeId)?.label || modeId || 'Balanced';
}

function getSmartModeDescription(modeId) {
  return SmartExport?.getModeSpec(modeId)?.description || '';
}

function computeNormalizedStorageBudget(storage) {
  if (SmartExport) return SmartExport.computeStorageBudget(storage);
  const readLimit = value => value != null && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
    ? Math.floor(Number(value)) : null;
  const max = readLimit(storage?.maxUploadBytes);
  const safe = readLimit(storage?.safeUploadBudgetBytes);
  const allowed = safe != null && max != null ? Math.min(safe, max) : safe ?? max;
  return {
    known: allowed != null,
    capacityBytes: null,
    usedBytes: storage?.usedBytes ?? null,
    freeBytes: null,
    firmwareMaxUploadBytes: max,
    firmwareSafeBudgetBytes: safe,
    webSafe85Bytes: null,
    allowedUploadBytes: allowed,
    reserveBytes: null,
    policySource: safe != null ? 'firmware_safe_budget' : max != null ? 'firmware_upload_limit_only' : 'unknown',
    firmwareProtected: safe != null
  };
}

function formatBytesExact(bytes) {
  const num = Math.max(0, Math.round(Number(bytes) || 0));
  if (num < 1024) return `${num} B`;
  return `${formatBytes(num)} (${num.toLocaleString('en-US')} B)`;
}

function getActiveExportBytes() {
  const freshResult = encodeState.result && !encodeState.resultStale ? encodeState.result : null;
  if (freshResult) return { bytes: freshResult.sizeBytes, isExact: true };
  if (encodeState.estimateResult && Number.isFinite(Number(encodeState.estimateResult.estimatedBytes))) {
    return { bytes: Math.round(Number(encodeState.estimateResult.estimatedBytes)), isExact: false };
  }
  return { bytes: null, isExact: false };
}

function getEncodeSignature() {
  return [
    editorState.sourceType || '',
    editorState.fileName || '',
    Number(videoState.trimStart || 0).toFixed(3),
    Number(videoState.trimEnd || 0).toFixed(3),
    encodeState.fps,
    encodeState.quality,
    encodeState.chroma444 ? 1 : 0,
    encodeState.encoderProfile,
    editorState.fit,
    editorState.rotation,
    editorState.flipX ? 1 : 0,
    editorState.flipY ? 1 : 0,
    editorState.zoom,
    editorState.panX,
    editorState.panY,
    editorState.sharpness,
    editorState.brightness,
    editorState.contrast,
    editorState.saturation,
    editorState.blackCrush,
    editorState.preset,
    editorState.shadowMode,
    encodeState.rgb565Comp ? 1 : 0
  ].join('|');
}

function cancelSizeEstimation() {
  if (encodeState.estimateDebounceTimer) {
    clearTimeout(encodeState.estimateDebounceTimer);
    encodeState.estimateDebounceTimer = 0;
  }
  if (encodeState.estimateAbortController) {
    encodeState.estimateAbortController.abort();
    encodeState.estimateAbortController = null;
  }
  encodeState.estimating = false;
}

function setPipelineState(activeStage, statusText = null, pct = null) {
  encodeState.pipelineStage = activeStage;
  if (smartPipelineSteps) {
    smartPipelineSteps.hidden = activeStage === 'idle';
    const order = ['encode', 'upload', 'validate', 'save'];
    const isErr = activeStage.startsWith('error:');
    const errKey = isErr ? activeStage.slice(6) : null;
    const doneAll = activeStage === 'done';
    const activeIdx = doneAll ? order.length : order.indexOf(isErr ? errKey : activeStage);
    smartPipelineSteps.querySelectorAll('[data-pstep]').forEach((el) => {
      const idx = order.indexOf(el.dataset.pstep);
      el.classList.remove('is-active', 'is-done', 'is-error');
      if (doneAll || (activeIdx > idx && idx >= 0)) {
        el.classList.add('is-done');
      } else if (isErr && el.dataset.pstep === errKey) {
        el.classList.add('is-error');
      } else if (el.dataset.pstep === activeStage) {
        el.classList.add('is-active');
      }
    });
  }
  if (encodeProgressWrap && statusText != null) {
    encodeProgressWrap.hidden = false;
    if (encodeProgressFill && pct != null) {
      encodeProgressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    }
    if (encodeProgressText) {
      encodeProgressText.textContent = statusText;
    }
  } else if (encodeProgressWrap && activeStage === 'idle' && !encodeState.encoding && !encodeState.saving) {
    encodeProgressWrap.hidden = true;
  }
}

function renderEncodeUploadLimit() {
  if (!encodeUploadLimit) return;
  const budget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
  if (budget.allowedUploadBytes != null) {
    const labelPrefix = budget.firmwareProtected ? 'Ngân sách an toàn firmware' : 'Ngân sách an toàn Web (85%)';
    encodeUploadLimit.textContent = `${labelPrefix}: ${formatBytesExact(budget.allowedUploadBytes)}`;
  } else {
    encodeUploadLimit.textContent = 'Giới hạn upload: Chưa xác định (giả lập / chờ firmware)';
  }
}

function updateEncodeSaveButtonState() {
  const hasFreshResult = Boolean(encodeState.result && encodeState.result.blob) && !encodeState.resultStale;
  const budget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
  const exactSize = encodeState.result?.sizeBytes;
  const withinBudget = budget.allowedUploadBytes == null ||
    (exactSize != null && exactSize <= budget.allowedUploadBytes && (budget.freeBytes == null || budget.freeBytes > 0));
  if (encodeSaveMediaBtn) {
    encodeSaveMediaBtn.disabled = mediaMutationActive || encodeState.encoding || encodeState.saving || !hasFreshResult || !withinBudget;
    encodeSaveMediaBtn.textContent = encodeState.saving ? 'Đang lưu...' : 'Lưu vào Media';
  }
  if (encodeStartBtn) {
    encodeStartBtn.disabled = encodeState.encoding || encodeState.saving;
  }
  if (encodePresetGroup) {
    encodePresetGroup.querySelectorAll('[data-epreset]').forEach((btn) => {
      btn.disabled = encodeState.encoding || encodeState.saving;
    });
  }
}

function setEncodeMemoryBanner(tone, title, detail) {
  if (!encodeMemoryStatus) return;
  encodeMemoryStatus.classList.remove('is-ok', 'is-warn', 'is-error', 'is-unknown');
  encodeMemoryStatus.classList.add(tone);
  if (encodeMemoryTitle) encodeMemoryTitle.textContent = title;
  if (encodeMemoryDetail) encodeMemoryDetail.textContent = detail;
}

function applySmartSuggestionPatch(patch) {
  if (!patch || encodeState.encoding || encodeState.saving) return;
  if (patch.durationSec != null && (editorState.sourceType === 'video' || editorState.sourceType === 'gif')) {
    const minSpan = 0.2;
    const maxEnd = Math.min(videoState.duration || MAX_TRIM_SECONDS, videoState.trimStart + MAX_TRIM_SECONDS);
    const nextEnd = Math.max(videoState.trimStart + minSpan, Math.min(maxEnd, videoState.trimStart + Number(patch.durationSec)));
    videoState.trimEnd = Number(nextEnd.toFixed(2));
    encodeState.savedMediaId = null;
    updateTimelineUI();
  }
  let paramsChanged = false;
  if (patch.preset && SmartExport?.MODES?.[patch.preset]) {
    const modeSpec = SmartExport.getModeSpec(patch.preset);
    encodeState.preset = modeSpec.id;
    if (modeSpec.fps != null) {
      if (modeSpec.fps !== encodeState.fps || modeSpec.quality !== encodeState.quality || modeSpec.chroma444 !== encodeState.chroma444) {
        paramsChanged = true;
      }
      encodeState.fps = modeSpec.fps;
      encodeState.quality = modeSpec.quality;
      encodeState.chroma444 = modeSpec.chroma444;
    }
  } else {
    if (patch.fps != null && Number(patch.fps) !== encodeState.fps) {
      encodeState.fps = Number(patch.fps);
      paramsChanged = true;
    }
    if (patch.quality != null && Number(patch.quality) !== encodeState.quality) {
      encodeState.quality = Number(patch.quality);
      paramsChanged = true;
    }
    if (patch.chroma444 != null && Boolean(patch.chroma444) !== encodeState.chroma444) {
      encodeState.chroma444 = Boolean(patch.chroma444);
      paramsChanged = true;
    }
    encodeState.preset = SmartExport
      ? SmartExport.detectMatchingMode({ fps: encodeState.fps, quality: encodeState.quality, chroma444: encodeState.chroma444 })
      : detectMatchingEncodePreset();
  }
  applyEncodeFpsAndQualityUI();
  notifyEncodeParamsChanged({ immediate: paramsChanged || patch.durationSec != null });
  showToast('Đã áp dụng phương án tối ưu bộ nhớ theo lựa chọn của bạn.');
}

function renderStorageSafetyCard(safety, budget) {
  const { bytes: exportBytes } = getActiveExportBytes();
  const segments = safety?.segments || { usedPct: 0, exportPct: 0, availablePct: 0, reservePct: 0 };
  const isOver = Boolean(safety && safety.known && !safety.allowed);

  if (segUsedBar) segUsedBar.style.width = `${segments.usedPct.toFixed(2)}%`;
  if (segExportBar) {
    segExportBar.style.width = `${segments.exportPct.toFixed(2)}%`;
    segExportBar.classList.toggle('is-over', isOver);
  }
  if (segAvailBar) segAvailBar.style.width = `${segments.availablePct.toFixed(2)}%`;
  if (segReserveBar) segReserveBar.style.width = `${segments.reservePct.toFixed(2)}%`;

  const dotExport = document.querySelector('.dot-export');
  if (dotExport) dotExport.classList.toggle('is-over', isOver);

  if (segUsedVal) segUsedVal.textContent = budget.usedBytes != null ? formatBytes(budget.usedBytes) : '—';
  if (segExportVal) segExportVal.textContent = exportBytes != null ? formatBytes(exportBytes) : '—';
  if (segReserveVal) segReserveVal.textContent = budget.reserveBytes != null ? formatBytes(budget.reserveBytes) : '—';
  if (segAvailVal) {
    const availSafe = safety?.remainingBudgetBytes != null
      ? Math.max(0, safety.remainingBudgetBytes)
      : budget.allowedUploadBytes;
    segAvailVal.textContent = availSafe != null ? formatBytes(availSafe) : '—';
  }

  if (smartSafetySummaryText) {
    if (budget.freeBytes != null && budget.allowedUploadBytes != null) {
      smartSafetySummaryText.textContent = `Trống ${formatBytes(budget.freeBytes)} · Cho phép ≤ ${formatBytes(budget.allowedUploadBytes)}`;
    } else if (budget.allowedUploadBytes != null) {
      smartSafetySummaryText.textContent = `Cho phép ≤ ${formatBytes(budget.allowedUploadBytes)}`;
    } else {
      smartSafetySummaryText.textContent = 'Chờ thông số bộ nhớ ESP32';
    }
  }

  if (smartSafetyPolicyNote) {
    if (budget.firmwareProtected) {
      smartSafetyPolicyNote.textContent = `Đang áp dụng giới hạn an toàn safeUploadBudgetBytes từ REST API firmware (${formatBytesExact(budget.allowedUploadBytes)}).`;
    } else {
      smartSafetyPolicyNote.textContent = 'Web áp dụng giới hạn lưu an toàn khi nhận được thông tin dung lượng.';
    }
  }
}

function renderSafetySuggestions(budget) {
  if (!smartSafetySuggestions || !smartSuggestionsList) return;
  const { bytes: activeBytes } = getActiveExportBytes();
  const isAnimated = editorState.sourceType === 'video' || editorState.sourceType === 'gif';
  if (!isAnimated || !SmartExport || budget?.allowedUploadBytes == null || activeBytes == null || activeBytes <= budget.allowedUploadBytes) {
    smartSafetySuggestions.hidden = true;
    smartSuggestionsList.innerHTML = '';
    return;
  }

  const freshResult = encodeState.result && !encodeState.resultStale ? encodeState.result : null;
  const estObj = encodeState.estimateResult;
  const overheadBytes = estObj?.overheadBytes || 56;
  const avgFrameBytes = freshResult
    ? Math.max(1, Math.round((freshResult.sizeBytes - overheadBytes) / Math.max(1, freshResult.frameCount)))
    : (estObj?.avgFrameBytes ?? null);
  const spanSec = Math.max(0.1, videoState.trimEnd - videoState.trimStart);

  const recs = SmartExport.buildRecommendations({
    activeBytes,
    budget,
    spanSec,
    fps: encodeState.fps,
    quality: encodeState.quality,
    preset: encodeState.preset,
    avgFrameBytes,
    overheadBytes,
    fpsOptions: ENCODE_FPS_OPTIONS
  });

  smartSuggestionsList.innerHTML = '';
  if (!recs.length) {
    smartSafetySuggestions.hidden = true;
    return;
  }
  recs.forEach((rec) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'smart-suggest-btn';
    btn.dataset.suggestId = rec.id;
    btn._patch = rec.patch;
    const title = document.createElement('strong');
    title.textContent = rec.label;
    const sub = document.createElement('small');
    sub.textContent = rec.projectedBytes != null
      ? `${rec.detail} · ~${formatBytes(rec.projectedBytes)}`
      : rec.detail;
    btn.append(title, sub);
    smartSuggestionsList.appendChild(btn);
  });
  smartSafetySuggestions.hidden = false;
}

function renderEncodeMemoryStatus() {
  if (encodeStaleNotice) {
    encodeStaleNotice.hidden = !(encodeState.result && encodeState.resultStale);
  }
  const budget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
  encodeState.storageBudget = budget;
  const { bytes: activeBytes, isExact } = getActiveExportBytes();
  const safety = SmartExport
    ? SmartExport.evaluateStorageSafety({
      exportBytes: activeBytes,
      highBytes: !isExact ? encodeState.estimateRange?.highBytes : null,
      isExact,
      budget
    })
    : { known: budget.allowedUploadBytes != null, allowed: true, status: 'unknown', segments: { usedPct: 0, exportPct: 0, availablePct: 0, reservePct: 0 } };
  encodeState.safetyEval = safety;

  renderEncodeUploadLimit();
  renderStorageSafetyCard(safety, budget);
  updateEncodeSaveButtonState();

  if (editorState.sourceType !== 'video' && editorState.sourceType !== 'gif') {
    if (smartSafetySuggestions) smartSafetySuggestions.hidden = true;
    setEncodeMemoryBanner('is-unknown', 'Bộ nhớ ESP32: Chưa xác định', 'Chọn video hoặc GIF động để ước tính dung lượng MJPEG.');
    return;
  }

  const limit = budget.allowedUploadBytes;

  if (encodeState.result && !encodeState.resultStale) {
    const actual = encodeState.result.sizeBytes;
    const summary = `${encodeState.result.frameCount} frame · ${encodeState.result.fps} FPS · ${encodeState.result.durationSec.toFixed(2)}s`;
    if (limit == null) {
      renderSafetySuggestions(budget);
      setEncodeMemoryBanner(
        'is-unknown',
        'Đã mã hóa · Chưa xác định giới hạn ESP32',
        `Thực tế ${formatBytesExact(actual)} (${summary}). Chế độ giả lập hoặc chờ thông số từ firmware.`
      );
      return;
    }
    if (!safety.allowed) {
      renderSafetySuggestions(budget);
      const shortfall = formatBytesExact(safety.overBudgetBytes || Math.max(0, actual - limit));
      const reserveNote = budget.reserveBytes != null ? ` (giữ dự phòng ${formatBytes(budget.reserveBytes)})` : '';
      setEncodeMemoryBanner(
        'is-error',
        'Vượt ngân sách lưu trữ an toàn — đã khóa Lưu vào Media',
        `Thực tế ${formatBytesExact(actual)} vượt ngân sách cho phép ${formatBytesExact(limit)}${reserveNote}, dư ${shortfall}. Hãy chọn một phương án đề xuất bên dưới rồi mã hóa lại.`
      );
      return;
    }
    if (smartSafetySuggestions) smartSafetySuggestions.hidden = true;
    const pct = limit > 0 ? Math.min(100, (actual / limit) * 100).toFixed(1) : '100.0';
    setEncodeMemoryBanner(
      'is-ok',
      'Đủ bộ nhớ an toàn — sẵn sàng Lưu vào Media',
      `Thực tế ${formatBytesExact(actual)} / ${formatBytesExact(limit)} (${pct}%) · ${summary}.`
    );
    return;
  }

  if (encodeState.estimating) {
    renderSafetySuggestions(budget);
    setEncodeMemoryBanner(
      'is-unknown',
      'Đang ước tính dung lượng MJPEG...',
      `Đang lấy mẫu 3–5 frame ở 240×240 (${encodeState.fps} FPS · Q${encodeState.quality}%).`
    );
    return;
  }

  if (encodeState.estimateError) {
    renderSafetySuggestions(budget);
    setEncodeMemoryBanner(
      'is-warn',
      'Chưa ước tính được dung lượng tự động',
      `${encodeState.estimateError} Vẫn có thể bấm "Mã hóa MJPEG" để đo dung lượng chính xác.`
    );
    return;
  }

  const estObj = encodeState.estimateResult;
  if (!estObj) {
    if (smartSafetySuggestions) smartSafetySuggestions.hidden = true;
    setEncodeMemoryBanner(
      'is-unknown',
      limit == null ? 'Bộ nhớ ESP32: Chưa xác định' : `Ngân sách an toàn: ${formatBytes(limit)}`,
      'Đang chờ kết quả lấy mẫu ước tính dung lượng MJPEG.'
    );
    return;
  }

  const est = estObj.estimatedBytes;
  const rangeObj = encodeState.estimateRange;
  const rangeText = rangeObj ? ` (khoảng ${formatBytes(rangeObj.lowBytes)} – ${formatBytes(rangeObj.highBytes)})` : '';

  if (limit == null) {
    if (smartSafetySuggestions) smartSafetySuggestions.hidden = true;
    setEncodeMemoryBanner(
      'is-unknown',
      'Chưa kết nối thông số Media ESP32',
      `Ước tính ~${formatBytes(est)}${rangeText}. Kết nối ESP32 để kiểm tra ngân sách lưu trữ an toàn.`
    );
    return;
  }

  renderSafetySuggestions(budget);
  if (!safety.allowed) {
    setEncodeMemoryBanner(
      'is-error',
      'Ước tính vượt ngân sách lưu trữ an toàn',
      `Ước tính ~${formatBytes(est)}${rangeText} vượt ngân sách cho phép ${formatBytes(limit)}. Bạn nên chọn phương án đề xuất bên dưới; nếu vẫn mã hóa, nút Lưu vào Media sẽ bị khóa khi file thực tế vượt giới hạn.`
    );
    return;
  }

  if (safety.status === 'warn') {
    setEncodeMemoryBanner(
      'is-warn',
      'Ước tính sát ngưỡng an toàn 85%',
      `Ước tính ~${formatBytes(est)}${rangeText} / cho phép ${formatBytes(limit)}. Dung lượng chính xác sau khi mã hóa sẽ quyết định quyền lưu.`
    );
    return;
  }

  const pctLabel = limit > 0 ? `${Math.round((est / limit) * 100)}%` : '0%';
  setEncodeMemoryBanner(
    'is-ok',
    'Ước tính nằm trong ngân sách an toàn',
    `Ước tính ~${formatBytes(est)}${rangeText} / cho phép ${formatBytes(limit)} (${pctLabel}).`
  );
}

function syncEncodeStorageLimit(storage) {
  encodeState.latestStorage = storage;
  encodeState.storageBudget = computeNormalizedStorageBudget(storage);
  encodeState.maxUploadBytes = encodeState.storageBudget.allowedUploadBytes;
  if (typeof updateEncodeMetrics === 'function') {
    updateEncodeMetrics();
  } else {
    renderEncodeMemoryStatus();
    renderSmartEncodingTips();
  }
}

function syncEncodeDeviceCapabilities(status) {
  if (!status) return;
  const isSim = Boolean(status.simulation) || HoloCubeAdapter.getTransportMode() === 'simulation';
  const connected = !isSim && status.hardwareConnected !== false && status.online !== false;
  const minRaw = status.supportedFpsRange?.min;
  const maxRaw = status.supportedFpsRange?.max;
  const targetRaw = status.targetFps;
  const actualRaw = status.actualFps;
  const spiRaw = status.spiClockActualHz ?? status.spiClockConfiguredHz ?? status.spiClockHz ?? status.spiConfiguredHz;

  const supportedMinFps = minRaw != null && Number.isFinite(Number(minRaw)) && Number(minRaw) > 0 ? Number(minRaw) : null;
  const supportedMaxFps = maxRaw != null && Number.isFinite(Number(maxRaw)) && Number(maxRaw) > 0 ? Number(maxRaw) : null;
  const targetFps = targetRaw != null && Number.isFinite(Number(targetRaw)) && Number(targetRaw) > 0 ? Number(targetRaw) : null;
  const spiClockHz = connected && spiRaw != null && Number.isFinite(Number(spiRaw)) && Number(spiRaw) > 0 ? Number(spiRaw) : null;
  const spiMaxFps = spiClockHz != null ? Number((spiClockHz / (EDITOR_SIZE * EDITOR_SIZE * 16)).toFixed(1)) : null;

  const reliableMeasuredFps = (
    connected &&
    status.displayOn !== false &&
    Boolean(status.playing) &&
    status.activeMediaKind === 'video' &&
    actualRaw != null &&
    Number.isFinite(Number(actualRaw)) &&
    Number(actualRaw) >= 1
  ) ? Number(actualRaw) : null;

  encodeState.deviceCaps = {
    simulation: isSim,
    connected,
    supportedMinFps,
    supportedMaxFps,
    targetFps,
    reliableMeasuredFps,
    spiClockHz,
    spiMaxFps
  };
  if (editorState.sourceType === 'video' || editorState.sourceType === 'gif') {
    renderSmartEncodingTips();
  }
}

function getDeviceFpsCeiling() {
  const caps = encodeState.deviceCaps;
  let maxCap = null;
  if (caps.supportedMaxFps != null) maxCap = caps.supportedMaxFps;
  if (caps.reliableMeasuredFps != null) {
    const measuredCap = Math.max(10, Math.floor(caps.reliableMeasuredFps));
    maxCap = maxCap == null ? measuredCap : Math.min(maxCap, measuredCap);
  }
  return maxCap;
}

function clampFpsToDiscrete(desiredFps, maxCap = null) {
  const minCap = encodeState.deviceCaps.supportedMinFps ?? ENCODE_FPS_OPTIONS[0];
  const upperCap = maxCap != null ? maxCap : ENCODE_FPS_OPTIONS[ENCODE_FPS_OPTIONS.length - 1];
  const allowed = ENCODE_FPS_OPTIONS.filter((f) => f >= minCap && f <= upperCap);
  if (!allowed.length) {
    return ENCODE_FPS_OPTIONS.reduce((best, f) => (Math.abs(f - upperCap) < Math.abs(best - upperCap) ? f : best), ENCODE_FPS_OPTIONS[0]);
  }
  const atOrBelow = allowed.filter((f) => f <= desiredFps);
  return atOrBelow.length ? atOrBelow[atOrBelow.length - 1] : allowed[0];
}

function resolveQuickPresetParams(presetKey) {
  if (SmartExport) {
    const resolved = SmartExport.resolveModeParameters({
      modeId: presetKey,
      sourceInfo: {
        sourceType: editorState.sourceType,
        durationSec: Math.max(0.1, (videoState.trimEnd || 0) - (videoState.trimStart || 0)),
        fileSizeBytes: videoState.fileSize || 0
      },
      storageBudget: encodeState.storageBudget,
      deviceCaps: encodeState.deviceCaps,
      currentManual: {
        fps: encodeState.fps,
        quality: encodeState.quality,
        chroma444: encodeState.chroma444,
        encoderProfile: encodeState.encoderProfile
      }
    });
    if (resolved.modeId === 'custom') return null;
    return resolved;
  }
  return null;
}

function syncEncodePresetButtons() {
  if (encodePresetGroup) {
    encodePresetGroup.querySelectorAll('[data-epreset]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.epreset === encodeState.preset);
    });
  }
  if (smartModeDesc) {
    smartModeDesc.textContent = getSmartModeDescription(encodeState.preset);
  }
  if (smartCustomSummaryVal) {
    const chromaLabel = encodeState.chroma444 ? '4:4:4' : '4:2:0';
    smartCustomSummaryVal.textContent = `${encodeState.fps} FPS · Q${encodeState.quality}% · ${chromaLabel}`;
  }
}

function detectMatchingEncodePreset() {
  if (SmartExport) {
    return SmartExport.detectMatchingMode({
      fps: encodeState.fps,
      quality: encodeState.quality,
      chroma444: encodeState.chroma444
    });
  }
  return 'custom';
}

function applyEncodeFpsAndQualityUI() {
  if (encodeFpsGroup) {
    encodeFpsGroup.querySelectorAll('button[data-efps]').forEach((b) => {
      b.classList.toggle('is-selected', Number(b.dataset.efps) === encodeState.fps);
    });
  }
  if (encodeQualityInput) encodeQualityInput.value = String(encodeState.quality);
  if (encodeQualityVal) encodeQualityVal.textContent = `${encodeState.quality}%`;
  if (encodeChroma444Input) {
    encodeChroma444Input.checked = Boolean(encodeState.chroma444);
    encodeChroma444Input.disabled = encodeState.encoderProfile !== 'classic';
  }
  if (encodeProfileSelect) encodeProfileSelect.value = encodeState.encoderProfile;
  syncEncodePresetButtons();
}

function appendSmartTipItem(listEl, tone, tag, segments) {
  const li = document.createElement('li');
  if (tone) li.className = tone;
  const tagSpan = document.createElement('span');
  tagSpan.className = 'tip-tag';
  tagSpan.textContent = tag;
  const bodySpan = document.createElement('span');
  segments.forEach((seg) => {
    if (typeof seg === 'string') {
      bodySpan.append(seg);
    } else if (seg && seg.bold) {
      const strong = document.createElement('strong');
      strong.textContent = seg.bold;
      bodySpan.append(strong);
    }
  });
  li.append(tagSpan, bodySpan);
  listEl.appendChild(li);
}

function renderSmartEncodingTips() {
  if (!encodeTipsList || !encodeTipsContext) return;
  if (encodeTipsToggle && encodeTipsCard) {
    encodeTipsToggle.textContent = encodeTipsCard.open ? 'Thu gọn ⌄' : 'Mở rộng ▸';
  }
  syncEncodePresetButtons();

  const isAnimated = editorState.sourceType === 'video' || editorState.sourceType === 'gif';
  encodeTipsList.innerHTML = '';

  if (!isAnimated) {
    if (encodeTipsBadge) {
      encodeTipsBadge.className = 'encode-tips-badge';
      encodeTipsBadge.textContent = getSmartModeLabel(encodeState.preset);
    }
    encodeTipsContext.textContent = 'Chọn video hoặc GIF động để nhận gợi ý theo mẫu khung hình thực tế.';
    return;
  }

  const span = Math.max(0.1, videoState.trimEnd - videoState.trimStart);
  const fps = encodeState.fps;
  const quality = encodeState.quality;
  const freshResult = encodeState.result && !encodeState.resultStale ? encodeState.result : null;
  const usingExact = Boolean(freshResult);
  const frameCount = usingExact ? freshResult.frameCount : Math.max(1, Math.round(span * fps));
  const estObj = encodeState.estimateResult;
  const overheadBytes = estObj?.overheadBytes || 56;
  const activeBytes = usingExact ? freshResult.sizeBytes : (estObj?.estimatedBytes ?? null);
  const avgFrameBytes = usingExact
    ? Math.max(1, Math.round((freshResult.sizeBytes - overheadBytes) / Math.max(1, freshResult.frameCount)))
    : (estObj?.avgFrameBytes ?? null);
  const limit = encodeState.maxUploadBytes;
  const caps = encodeState.deviceCaps;

  // Context highlight line distinguishing Estimated vs Exact output.
  encodeTipsContext.innerHTML = '';
  const presetLabel = getSmartModeLabel(encodeState.preset);
  const sizeNode = document.createElement('strong');
  if (usingExact) {
    sizeNode.textContent = `Chính xác ${formatBytesExact(freshResult.sizeBytes)}`;
  } else if (encodeState.estimating) {
    sizeNode.textContent = 'Đang lấy mẫu ước tính...';
  } else if (activeBytes != null) {
    sizeNode.textContent = `Ước tính ~${formatBytes(activeBytes)}`;
  } else {
    sizeNode.textContent = 'Chưa có ước tính';
  }
  encodeTipsContext.append(
    `${span.toFixed(2)}s · ${fps} FPS · Q${quality}% · ${usingExact ? '' : '~'}${frameCount} frame · `,
    sizeNode
  );
  if (limit != null) {
    encodeTipsContext.append(` / ngân sách an toàn ${formatBytes(limit)}`);
  }

  const budget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
  const safetyEval = encodeState.safetyEval;
  const overLimit = Boolean(safetyEval?.known && !safetyEval.allowed);
  const nearLimit = Boolean(safetyEval?.known && safetyEval.allowed && safetyEval.status === 'warn');

  // Determine device FPS mismatch (only from trustworthy firmware data).
  let fpsWarn = null;
  if (caps.reliableMeasuredFps != null && fps > caps.reliableMeasuredFps + 1.5) {
    const recFps = clampFpsToDiscrete(Math.floor(caps.reliableMeasuredFps));
    fpsWarn = {
      kind: 'measured',
      capLabel: `~${caps.reliableMeasuredFps.toFixed(1)} FPS thực tế trên ESP32`,
      recFps
    };
  } else if (caps.supportedMaxFps != null && fps > caps.supportedMaxFps) {
    const recFps = clampFpsToDiscrete(caps.supportedMaxFps);
    fpsWarn = {
      kind: 'range',
      capLabel: `giới hạn firmware ${caps.supportedMaxFps} FPS`,
      recFps
    };
  } else if (!caps.simulation && caps.targetFps != null && fps > caps.targetFps) {
    const recFps = clampFpsToDiscrete(caps.targetFps, caps.targetFps);
    fpsWarn = {
      kind: 'target',
      capLabel: `Target FPS hiện tại của ESP32 (${caps.targetFps} FPS)`,
      recFps
    };
  }

  // Header badge distinguishes Smart Export state accurately.
  if (encodeTipsBadge) {
    encodeTipsBadge.className = 'encode-tips-badge';
    if (overLimit) {
      encodeTipsBadge.classList.add(usingExact ? 'is-error' : 'is-warn');
      encodeTipsBadge.textContent = usingExact ? 'Vượt giới hạn' : 'Ước tính vượt';
    } else if (nearLimit) {
      encodeTipsBadge.classList.add('is-warn');
      encodeTipsBadge.textContent = `${presetLabel} · Sát ngưỡng`;
    } else if (usingExact) {
      encodeTipsBadge.classList.add('is-ok');
      encodeTipsBadge.textContent = `${presetLabel} · Đã mã hóa`;
    } else {
      encodeTipsBadge.textContent = presetLabel;
    }
  }

  // Helper: estimate projected bytes for alternative duration or FPS using real sampled avgFrameBytes.
  const projectWith = (altSpan, altFps) => {
    if (avgFrameBytes == null || activeBytes == null || activeBytes <= 0) return null;
    const altFrames = Math.max(1, Math.round(altSpan * altFps));
    const projBytes = Math.round(avgFrameBytes * altFrames + overheadBytes);
    const pct = Math.max(0, Math.round(((activeBytes - projBytes) / activeBytes) * 100));
    return { altFrames, projBytes, pct };
  };

  // 1) Upload limit exceeded — tailored reduction options using real sampled avgFrameBytes.
  if (overLimit) {
    const basis = usingExact ? 'Dung lượng thành phẩm chính xác' : 'Dung lượng ước tính';
    const segs = [
      `${basis} (`,
      { bold: formatBytes(activeBytes) },
      `) vượt giới hạn upload ESP32 (`,
      { bold: formatBytes(limit) },
      `). `
    ];
    if (avgFrameBytes != null && avgFrameBytes > 0) {
      const safeBudget = Math.max(0, limit - overheadBytes);
      const fitSpanRaw = safeBudget / Math.max(1, avgFrameBytes * fps);
      const fitSpan = Math.floor(fitSpanRaw * 10) / 10;
      const lowerFpsList = ENCODE_FPS_OPTIONS.filter((f) => f < fps);
      const fitFps = lowerFpsList.reverse().find((f) => Math.round(avgFrameBytes * Math.max(1, Math.round(span * f)) + overheadBytes) <= limit);

      if (fitSpan >= 0.5 && fitSpan < span - 0.15) {
        const proj = projectWith(fitSpan, fps);
        segs.push('Đề xuất rút đoạn cắt xuống khoảng ', { bold: `${fitSpan.toFixed(1)}s` });
        if (proj && proj.pct > 0) segs.push(` (giảm ~${proj.pct}%, còn ~${formatBytes(proj.projBytes)})`);
        if (fitFps) {
          const projF = projectWith(span, fitFps);
          segs.push(', hoặc hạ xuống ', { bold: `${fitFps} FPS` }, projF ? ` (còn ~${formatBytes(projF.projBytes)})` : '');
        }
        segs.push(', hoặc giảm Chất lượng JPEG (mức giảm thực tế phụ thuộc nội dung).');
      } else {
        segs.push('Nên chọn preset ', { bold: 'Storage Saver' }, ', rút ngắn đoạn cắt và giảm Chất lượng JPEG (mức giảm phụ thuộc độ chi tiết ảnh).');
      }
    } else {
      segs.push('Hãy giảm thời lượng, hạ FPS hoặc giảm Chất lượng JPEG.');
    }
    appendSmartTipItem(encodeTipsList, usingExact ? 'is-error' : 'is-warn', 'Vượt giới hạn', segs);
  }

  // 2) Device FPS capability mismatch warning.
  if (fpsWarn) {
    const proj = fpsWarn.recFps < fps ? projectWith(span, fpsWarn.recFps) : null;
    const segs = [
      'Mã hóa ', { bold: `${fps} FPS` }, ` cao hơn ${fpsWarn.capLabel} nên dễ lãng phí bộ nhớ. `
    ];
    if (proj && proj.pct > 0) {
      segs.push(
        'Hạ xuống ', { bold: `${fpsWarn.recFps} FPS` },
        ' có thể giảm khoảng ', { bold: `${proj.pct}%` },
        ` dung lượng (còn ~${formatBytes(proj.projBytes)} ước tính).`
      );
    } else {
      segs.push('Nên giữ FPS trong mức thiết bị phát ổn định.');
    }
    appendSmartTipItem(encodeTipsList, 'is-warn', 'Dư FPS', segs);
  }

  // 3) Quantified size impact tip calculated from current sampled avgFrameBytes (never hardcode JPEG %).
  if (avgFrameBytes != null && activeBytes != null) {
    const segs = [];
    const lowerFps = ENCODE_FPS_OPTIONS.filter((f) => f < fps).pop() || null;
    const targetShortSpan = span >= 2.0
      ? Math.max(0.5, Math.round(span * 0.6 * 10) / 10)
      : (span >= 1.0 ? Math.max(0.5, Math.round((span - 0.4) * 10) / 10) : null);

    if (targetShortSpan != null && targetShortSpan < span - 0.15) {
      const pSpan = projectWith(targetShortSpan, fps);
      if (pSpan && pSpan.pct > 0) {
        segs.push(
          'Giảm đoạn cắt từ ', { bold: `${span.toFixed(1)}s` }, ' xuống ', { bold: `${targetShortSpan.toFixed(1)}s` },
          ' giảm khoảng ', { bold: `${pSpan.pct}%` },
          ` (còn ~${formatBytes(pSpan.projBytes)} ước tính, giả định kích thước frame TB tương đương ~${formatBytes(avgFrameBytes)}/frame). `
        );
      }
    }
    if (lowerFps != null) {
      const pFps = projectWith(span, lowerFps);
      if (pFps && pFps.pct > 0) {
        segs.push(
          'Hạ từ ', { bold: `${fps}` }, ' xuống ', { bold: `${lowerFps} FPS` },
          ' giảm khoảng ', { bold: `${pFps.pct}%` }, ` (còn ~${formatBytes(pFps.projBytes)}). `
        );
      }
    }
    segs.push('Giảm Chất lượng JPEG sẽ giảm thêm dung lượng nhưng mức giảm thực tế phụ thuộc nội dung khung hình.');
    appendSmartTipItem(encodeTipsList, '', 'Giảm dung lượng', segs);
  } else {
    appendSmartTipItem(encodeTipsList, '', 'Giảm dung lượng', [
      'Giảm thời lượng đoạn cắt hoặc hạ FPS sẽ giảm tuyến tính theo số frame; giảm Chất lượng JPEG cũng giảm dung lượng nhưng mức giảm thực tế phụ thuộc nội dung.'
    ]);
  }

  // 4) Goal-oriented guidance (Sharpness / Smoothness / Keep Duration) tailored to current parameters.
  const maxDeviceFps = getDeviceFpsCeiling();
  const deviceFpsHint = maxDeviceFps != null ? `≤ ${maxDeviceFps} FPS` : 'trong giới hạn ESP32';
  if (quality < 70) {
    appendSmartTipItem(encodeTipsList, '', 'Tăng độ nét', [
      'Đang ở ', { bold: `Q${quality}%` },
      ': tăng Chất lượng JPEG (hoặc chọn ', { bold: 'High Quality' }, ') để giảm nhiễu khối, và rút ngắn đoạn cắt nếu cần giữ gọn dung lượng.'
    ]);
  } else if (fps <= 15) {
    appendSmartTipItem(encodeTipsList, '', 'Tăng độ mượt', [
      'Đang ở ', { bold: `${fps} FPS` },
      `: tăng FPS (${deviceFpsHint}) và giảm nhẹ Chất lượng JPEG nếu cần để chuyển động mượt hơn.`
    ]);
  } else {
    appendSmartTipItem(encodeTipsList, usingExact && !overLimit ? 'is-ok' : '', 'Cân bằng mục tiêu', [
      { bold: 'Tăng độ nét' }, ': tăng JPEG Quality và rút đoạn cắt nếu cần · ',
      { bold: 'Tăng độ mượt' }, `: tăng FPS (${deviceFpsHint}) và giảm nhẹ JPEG Quality · `,
      { bold: 'Giữ thời lượng' }, ': cân bằng FPS và JPEG Quality.'
    ]);
  }

  // 5) Sharpness vs JPEG tradeoff + distinguish file encode FPS vs real ESP32 LCD speed.
  if (editorState.sharpness >= 50) {
    appendSmartTipItem(encodeTipsList, quality < 75 ? 'is-warn' : '', 'Sharpness', [
      'Đang bật Sharpness ', { bold: `${editorState.sharpness}%` },
      quality < 75
        ? `: kết hợp JPEG Q${quality}% có thể làm lộ viền khối quanh chi tiết mảnh; có thể tăng JPEG Quality hoặc giảm nhẹ Sharpness.`
        : ': giúp nổi chi tiết nhỏ 240×240 nhưng có thể tăng nhẹ dung lượng MJPEG so với 0%.'
    ]);
  }

  const isSimMode = HoloCubeAdapter.getTransportMode() === 'simulation';
  if (!isSimMode && !caps.connected) {
    appendSmartTipItem(encodeTipsList, 'is-warn', 'ESP32', [
      'Chưa kết nối ESP32 — chưa biết ', { bold: 'Flash trống' }, ' và ', { bold: 'FPS hiển thị LCD thực tế' },
      ' (không tự suy đoán giới hạn phần cứng). FPS hiện chọn chỉ là tốc độ mã hóa file MJPEG.'
    ]);
  } else if (caps.spiMaxFps != null || caps.reliableMeasuredFps != null) {
    const hwLabel = caps.spiMaxFps != null
      ? `SPI ${(caps.spiClockHz / 1e6).toFixed(1)} MHz (~${caps.spiMaxFps} FPS lý thuyết 240×240 RGB565)`
      : `~${caps.reliableMeasuredFps.toFixed(1)} FPS đo thực tế`;
    appendSmartTipItem(encodeTipsList, '', 'LCD vs File', [
      'File mã hóa ở ', { bold: `${fps} FPS` }, `; tốc độ hiển thị LCD thực tế trên ESP32 phụ thuộc ${hwLabel} và tốc độ giải mã JPEG.`
    ]);
  }
}

async function refreshEncodeStorageLimit() {
  try {
    const storage = await HoloCubeAdapter.getStorage();
    syncEncodeStorageLimit(storage);
    return storage;
  } catch (_) {
    return null;
  }
}

function cleanupCompareSources() {
  encodeState.compareRenderToken += 1;
  if (encodeState.compareGifCompositor) {
    encodeState.compareGifCompositor.dispose();
    encodeState.compareGifCompositor = null;
  }
  if (encodeState.compareVideoEl) {
    encodeState.compareVideoEl.pause();
    encodeState.compareVideoEl.removeAttribute('src');
    encodeState.compareVideoEl.load();
    encodeState.compareVideoEl = null;
  }
  encodeState.compareVideoReady = false;
  encodeState.compareVideoMaxSeek = null;
  if (encodedBeforeCtx) {
    encodedBeforeCtx.fillStyle = '#000000';
    encodedBeforeCtx.fillRect(0, 0, EDITOR_SIZE, EDITOR_SIZE);
  }
}

function seekCompareVideo(video, targetTime, token) {
  return new Promise((resolve) => {
    if (!video || token !== encodeState.compareRenderToken) {
      resolve(false);
      return;
    }
    if (Math.abs(video.currentTime - targetTime) < 0.0005 && video.readyState >= 2 && !video.seeking) {
      resolve(true);
      return;
    }
    let settled = false;
    const timer = setTimeout(() => { cleanup(); resolve(false); }, 4000);
    const onSeeked = () => { cleanup(); resolve(token === encodeState.compareRenderToken); };
    const onErr = () => { cleanup(); resolve(false); };
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onErr, { once: true });
    try {
      video.currentTime = targetTime;
    } catch (_) {
      cleanup();
      resolve(false);
    }
  });
}

async function initCompareSource(snapshot) {
  cleanupCompareSources();
  if (!snapshot) return;
  if (snapshot.sourceType === 'gif' && gifState.gif && window.HoloCubeGif) {
    encodeState.compareGifCompositor = window.HoloCubeGif.createGifCompositor(gifState.gif);
    return;
  }
  if (snapshot.sourceType === 'video' && videoState.objectUrl) {
    const vid = document.createElement('video');
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = 'auto';
    vid.src = videoState.objectUrl;
    encodeState.compareVideoEl = vid;
    const token = encodeState.compareRenderToken;

    await new Promise((resolve) => {
      if (vid.readyState >= 2) { resolve(); return; }
      let settled = false;
      const timer = setTimeout(() => { cleanup(); resolve(); }, 8000);
      const onOk = () => { cleanup(); resolve(); };
      const cleanup = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        vid.removeEventListener('loadeddata', onOk);
        vid.removeEventListener('error', onOk);
      };
      vid.addEventListener('loadeddata', onOk, { once: true });
      vid.addEventListener('error', onOk, { once: true });
    });

    if (encodeState.compareVideoEl !== vid || token !== encodeState.compareRenderToken) return;
    if (vid.duration === Infinity) {
      await seekCompareVideo(vid, 1e10, token);
    }
    if (encodeState.compareVideoEl !== vid || token !== encodeState.compareRenderToken) return;
    encodeState.compareVideoMaxSeek = Number.isFinite(vid.duration) && vid.duration > 0.02
      ? vid.duration - 0.005
      : snapshot.trimEnd;
    encodeState.compareVideoReady = vid.readyState >= 2;
  }
}

function applyCompareViewUI() {
  const mode = encodeState.compareMode;
  const zoom = encodeState.compareZoom || 1;
  const pct = Math.max(0, Math.min(100, encodeState.compareSplitPct));
  const isImageSnap = encodeState.encodedSnapshot?.sourceType === 'image';

  if (compareModeGroup) {
    compareModeGroup.querySelectorAll('[data-cmode]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.cmode === mode);
    });
  }
  if (compareZoomGroup) {
    compareZoomGroup.querySelectorAll('[data-czoom]').forEach((btn) => {
      btn.classList.toggle('is-selected', Number(btn.dataset.czoom) === zoom);
    });
  }
  if (compareViewport) {
    compareViewport.classList.toggle('is-zoomed', zoom > 1);
  }
  if (compareStage) {
    compareStage.classList.toggle('is-solo', mode !== 'split');
    compareStage.classList.toggle('is-zoom-2x', zoom === 2);
    compareStage.classList.toggle('is-zoom-4x', zoom === 4);
  }
  if (encodedBeforeCanvas) {
    encodedBeforeCanvas.hidden = mode === 'after';
  }
  if (encodedPreviewImg) {
    encodedPreviewImg.hidden = mode === 'before';
    encodedPreviewImg.classList.toggle('is-device-flipped', Boolean(encodeState.encodedSnapshot?.deviceOutputFlipY));
    encodedPreviewImg.style.clipPath = mode === 'split' ? `inset(0 0 0 ${pct}%)` : 'none';
  }
  if (compareBadgeBefore) {
    compareBadgeBefore.hidden = mode === 'after';
  }
  if (compareBadgeAfter) {
    compareBadgeAfter.hidden = mode === 'before';
    compareBadgeAfter.textContent = isImageSnap ? 'After · JPEG' : 'After · MJPEG';
  }
  if (compareDivider) {
    compareDivider.hidden = mode !== 'split';
    compareDivider.style.left = `${pct}%`;
    compareDivider.setAttribute('aria-valuenow', String(Math.round(pct)));
  }
  if (compareTransportBar) {
    compareTransportBar.hidden = encodeState.frameUrls.length <= 1;
  }
  if (compareStaleBadge) {
    compareStaleBadge.hidden = !((encodeState.result || isImageSnap) && encodeState.resultStale);
  }
  if (encodedMetaSummary && encodeState.encodedSnapshot) {
    const snap = encodeState.encodedSnapshot;
    encodedMetaSummary.textContent = snap.sourceType === 'image'
      ? `Ảnh JPEG Q${snap.quality}% · ${formatBytesExact(snap.sizeBytes)} (RGB565 gốc 115,200 B)`
      : `Chất lượng JPEG ${snap.quality}% · ${snap.fps} FPS · ${formatBytesExact(snap.sizeBytes)}`;
  }
}

function stopEncodedPreview() {
  if (encodeState.timerId) {
    clearTimeout(encodeState.timerId);
    encodeState.timerId = 0;
  }
  encodeState.playing = false;
  if (encodedPlayBtn) {
    encodedPlayBtn.textContent = '▶ Phát lại';
    encodedPlayBtn.classList.remove('is-selected');
  }
}

function cleanupEncodedResult({ keepEstimate = false } = {}) {
  if (encodeState.abortController) {
    encodeState.abortController.abort();
    encodeState.abortController = null;
  }
  cancelSizeEstimation();
  encodeState.encoding = false;
  encodeState.saving = false;
  stopEncodedPreview();
  cleanupCompareSources();
  encodeState.frameUrls.forEach((url) => URL.revokeObjectURL(url));
  encodeState.frameUrls = [];
  encodeState.frameIndex = 0;
  encodeState.result = null;
  encodeState.encodedSnapshot = null;
  encodeState.encodedSignature = null;
  encodeState.resultStale = false;
  if (!keepEstimate) {
    encodeState.estimateResult = null;
    encodeState.estimateRange = null;
    encodeState.estimateError = null;
    if (metricEstimatedSize) metricEstimatedSize.textContent = '—';
    if (metricEstimateRange) metricEstimateRange.textContent = '—';
  }
  if (encodedPreviewImg) encodedPreviewImg.removeAttribute('src');
  if (encodedPreviewCard) encodedPreviewCard.hidden = true;
  if (encodedScrubInput) {
    encodedScrubInput.max = '0';
    encodedScrubInput.value = '0';
  }
  if (encodeSaveMediaBtn) encodeSaveMediaBtn.disabled = true;
  if (encodeDownloadBtn) encodeDownloadBtn.disabled = true;
  if (encodeStartBtn) encodeStartBtn.disabled = false;
  if (encodeCancelBtn) encodeCancelBtn.hidden = true;
  if (encodeProgressWrap) encodeProgressWrap.hidden = true;
  setPipelineState('idle');
  if (metricEncodedSize) metricEncodedSize.textContent = 'Chưa mã hóa';
  if (metricRatio) metricRatio.textContent = '—';
  applyCompareViewUI();
  updateEncodeMetrics();
}

function updateEncodeMetrics() {
  const isAnimated = editorState.sourceType === 'video' || editorState.sourceType === 'gif';
  const budget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
  encodeState.storageBudget = budget;

  if (metricTargetFps) metricTargetFps.textContent = `${encodeState.fps} FPS`;
  if (metricQuality) metricQuality.textContent = `Q${encodeState.quality}%`;
  if (metricResolution) metricResolution.textContent = `${EDITOR_SIZE} × ${EDITOR_SIZE} px`;
  if (metricMediaFree) {
    metricMediaFree.textContent = budget.freeBytes != null ? formatBytesExact(budget.freeBytes) : 'Chưa xác định';
  }
  if (metricAllowedUpload) {
    metricAllowedUpload.textContent = budget.allowedUploadBytes != null
      ? formatBytesExact(budget.allowedUploadBytes)
      : 'Chưa xác định';
  }

  if (!isAnimated) {
    if (metricClipSpan) metricClipSpan.textContent = '—';
    if (metricFrameCount) metricFrameCount.textContent = '—';
    if (metricEstimatedSize) metricEstimatedSize.textContent = '—';
    if (metricEstimateRange) metricEstimateRange.textContent = '—';
    if (metricRemainingAfter) metricRemainingAfter.textContent = budget.freeBytes != null ? formatBytesExact(budget.freeBytes) : '—';
    if (metricOrigSize) metricOrigSize.textContent = '—';
    renderEncodeMemoryStatus();
    renderSmartEncodingTips();
    return;
  }

  const span = Math.max(0, videoState.trimEnd - videoState.trimStart);
  const estFrames = Math.max(1, Math.round(span * encodeState.fps));
  const freshResult = encodeState.result && !encodeState.resultStale ? encodeState.result : null;
  const { bytes: activeBytes, isExact } = getActiveExportBytes();

  if (metricClipSpan) metricClipSpan.textContent = `${span.toFixed(2)}s`;
  if (metricFrameCount) {
    metricFrameCount.textContent = freshResult
      ? `${freshResult.frameCount} frame (thực tế)`
      : `~${estFrames} frame`;
  }

  if (smartSizeKindBadge) {
    smartSizeKindBadge.className = 'smart-size-badge';
    if (freshResult) {
      smartSizeKindBadge.classList.add('is-exact');
      smartSizeKindBadge.textContent = 'Dung lượng thực tế';
    } else if (encodeState.result && encodeState.resultStale) {
      smartSizeKindBadge.classList.add('is-stale');
      smartSizeKindBadge.textContent = 'Ước tính (chưa nén lại)';
    } else {
      smartSizeKindBadge.classList.add('is-estimate');
      smartSizeKindBadge.textContent = 'Ước tính';
    }
  }

  const rangeObj = encodeState.estimateRange || (SmartExport ? SmartExport.computeEstimateRange(encodeState.estimateResult) : null);
  encodeState.estimateRange = rangeObj;

  if (metricEstimatedSize) {
    if (encodeState.estimating) {
      metricEstimatedSize.textContent = 'Đang lấy mẫu...';
    } else if (encodeState.estimateResult) {
      const est = encodeState.estimateResult;
      metricEstimatedSize.textContent = `~${formatBytes(est.estimatedBytes)} (${est.sampleCount} mẫu)`;
    } else if (encodeState.estimateError) {
      metricEstimatedSize.textContent = 'Lỗi ước tính';
    } else {
      metricEstimatedSize.textContent = '—';
    }
  }

  if (metricEstimateRange) {
    if (freshResult) {
      metricEstimateRange.textContent = 'Chính xác (0 B sai số)';
    } else if (encodeState.estimating) {
      metricEstimateRange.textContent = 'Đang tính...';
    } else if (rangeObj) {
      metricEstimateRange.textContent = `±${Math.round(rangeObj.marginPct * 100)}% (${formatBytes(rangeObj.lowBytes)} – ${formatBytes(rangeObj.highBytes)})`;
    } else {
      metricEstimateRange.textContent = '—';
    }
  }

  if (metricRemainingAfter) {
    if (budget.freeBytes != null && activeBytes != null) {
      const rem = budget.freeBytes - activeBytes;
      const prefix = isExact ? '' : '~';
      metricRemainingAfter.textContent = rem >= 0
        ? `${prefix}${formatBytesExact(rem)}`
        : `Thiếu ${formatBytesExact(Math.abs(rem))}`;
    } else {
      metricRemainingAfter.textContent = budget.freeBytes != null ? formatBytesExact(budget.freeBytes) : 'Chưa xác định';
    }
  }

  if (encodeState.result) {
    const exactLabel = formatBytesExact(encodeState.result.sizeBytes);
    if (metricEncodedSize) metricEncodedSize.textContent = encodeState.resultStale ? `${exactLabel} (cũ)` : exactLabel;
    if (videoState.fileSize > 0) {
      const diffPct = ((videoState.fileSize - encodeState.result.sizeBytes) / videoState.fileSize) * 100;
      const ratioText = diffPct >= 0 ? `Giảm ${diffPct.toFixed(1)}%` : `Tăng ${Math.abs(diffPct).toFixed(1)}%`;
      if (metricRatio) metricRatio.textContent = ratioText;
      if (metricOrigSize) metricOrigSize.textContent = `${formatBytes(videoState.fileSize)} · ${ratioText}`;
    } else {
      if (metricRatio) metricRatio.textContent = '—';
      if (metricOrigSize) metricOrigSize.textContent = formatBytes(videoState.fileSize);
    }
  } else {
    if (metricEncodedSize) metricEncodedSize.textContent = 'Chưa mã hóa';
    if (metricRatio) metricRatio.textContent = '—';
    if (metricOrigSize) metricOrigSize.textContent = formatBytes(videoState.fileSize);
  }

  applyCompareViewUI();
  renderEncodeMemoryStatus();
  renderSmartEncodingTips();
}

async function runSizeEstimation() {
  if (encodeState.encoding || encodeState.saving) return;
  const isVideo = editorState.sourceType === 'video' && Boolean(videoState.objectUrl);
  const isGif = editorState.sourceType === 'gif' && Boolean(gifState.gif);
  if ((!isVideo && !isGif) || !window.HoloCubeEncoder) return;

  cancelSizeEstimation();
  const controller = new AbortController();
  encodeState.estimateAbortController = controller;
  encodeState.estimating = true;
  encodeState.estimateError = null;
  updateEncodeMetrics();

  try {
    const estimatePromise = isGif
      ? window.HoloCubeEncoder.estimateGifSize({
        gif: gifState.gif,
        trimStart: videoState.trimStart,
        trimEnd: videoState.trimEnd,
        fps: encodeState.fps,
        quality: encodeState.quality / 100,
        chroma444: encodeState.chroma444,
        encoderProfile: encodeState.encoderProfile,
        rgb565Comp: encodeState.rgb565Comp,
        signal: controller.signal,
        renderFrame: (frameCanvas, ctx) => renderDeviceExportFrame(frameCanvas, false, ctx)
      })
      : window.HoloCubeEncoder.estimateVideoSize({
        objectUrl: videoState.objectUrl,
        trimStart: videoState.trimStart,
        trimEnd: videoState.trimEnd,
        fps: encodeState.fps,
        quality: encodeState.quality / 100,
        chroma444: encodeState.chroma444,
        encoderProfile: encodeState.encoderProfile,
        rgb565Comp: encodeState.rgb565Comp,
        signal: controller.signal,
        renderFrame: (vid, ctx) => renderDeviceExportFrame(vid, true, ctx)
      });

    const [estResult] = await Promise.all([
      estimatePromise,
      refreshEncodeStorageLimit()
    ]);

    if (encodeState.estimateAbortController !== controller || encodeState.encoding) return;
    encodeState.estimateResult = estResult;
    encodeState.estimateRange = SmartExport ? SmartExport.computeEstimateRange(estResult) : null;
    encodeState.estimateError = null;
    encodeState.estimating = false;
    encodeState.estimateAbortController = null;
    updateEncodeMetrics();
  } catch (err) {
    if (encodeState.estimateAbortController !== controller) return;
    encodeState.estimating = false;
    encodeState.estimateAbortController = null;
    if (err && err.name === 'AbortError') return;
    encodeState.estimateError = err?.message || 'Không thể lấy mẫu frame ước tính.';
    updateEncodeMetrics();
  }
}

function getImageCompareSignature() {
  return [
    editorState.fileName || '',
    encodeState.imageCompareQuality,
    encodeState.chroma444 ? 1 : 0,
    encodeState.encoderProfile,
    editorState.fit,
    editorState.rotation,
    editorState.flipX ? 1 : 0,
    editorState.flipY ? 1 : 0,
    editorState.zoom,
    editorState.panX,
    editorState.panY,
    editorState.sharpness,
    editorState.brightness,
    editorState.contrast,
    editorState.saturation,
    editorState.blackCrush,
    editorState.preset,
    editorState.shadowMode,
    encodeState.rgb565Comp ? 1 : 0
  ].join('|');
}

async function runImageCompare() {
  if (!editorState.sourceImage || editorState.sourceType !== 'image') return;
  const targetQuality = encodeState.imageCompareQuality;
  cleanupEncodedResult({ keepEstimate: true });
  encodeState.imageCompareQuality = targetQuality;
  const cleanCanvas = getCleanExportCanvas();
  const q = Math.max(0.3, Math.min(0.95, targetQuality / 100));
  const jpegBytes = await window.HoloCubeEncoder.canvasToJpegBytes(cleanCanvas, q, null, encodeState.chroma444, encodeState.encoderProfile, { compensate565: encodeState.rgb565Comp });
  const jpegBlob = jpegBytes ? new Blob([jpegBytes], { type: 'image/jpeg' }) : null;
  if (!jpegBlob || editorState.sourceType !== 'image') return;
  encodeState.encodedSnapshot = {
    sourceType: 'image',
    fps: 0,
    quality: Math.round(q * 100),
    sizeBytes: jpegBlob.size,
    adjustments: {
      fit: editorState.fit,
      rotation: editorState.rotation,
      flipX: editorState.flipX,
      flipY: editorState.flipY,
      zoom: editorState.zoom,
      panX: editorState.panX,
      panY: editorState.panY,
      sharpness: editorState.sharpness,
      brightness: editorState.brightness,
      contrast: editorState.contrast,
      saturation: editorState.saturation,
      blackCrush: editorState.blackCrush,
      preset: editorState.preset,
      shadowMode: editorState.shadowMode
    }
  };
  encodeState.encodedSignature = getImageCompareSignature();
  encodeState.resultStale = false;
  encodeState.frameUrls = [URL.createObjectURL(jpegBlob)];
  encodeState.frameIndex = 0;
  encodeState.compareMode = 'split';
  encodeState.compareSplitPct = 50;
  if (encodedPreviewCard) encodedPreviewCard.hidden = false;
  applyCompareViewUI();
  await renderEncodedFrame(0);
}

function notifyEncodeParamsChanged({ immediate = false } = {}) {
  if (editorState.sourceType === 'image') {
    if (encodeState.encodedSnapshot?.sourceType === 'image') {
      encodeState.resultStale = getImageCompareSignature() !== encodeState.encodedSignature;
      applyCompareViewUI();
    }
    return;
  }
  if (editorState.sourceType !== 'video' && editorState.sourceType !== 'gif') return;
  if (encodeState.result) {
    encodeState.resultStale = getEncodeSignature() !== encodeState.encodedSignature;
  }
  cancelSizeEstimation();
  updateEncodeMetrics();
  if (encodeState.encoding) return;
  const delay = immediate ? 40 : ESTIMATE_DEBOUNCE_MS;
  encodeState.estimateDebounceTimer = setTimeout(() => {
    encodeState.estimateDebounceTimer = 0;
    runSizeEstimation();
  }, delay);
}

async function renderEncodedFrame(targetIndex = encodeState.frameIndex) {
  const total = encodeState.frameUrls.length;
  if (!total) return;
  const idx = ((Math.round(targetIndex) % total) + total) % total;
  encodeState.frameIndex = idx;

  const token = ++encodeState.compareRenderToken;
  const snap = encodeState.encodedSnapshot;
  const fps = snap?.fps || encodeState.result?.fps || encodeState.fps;
  const trimStart = snap?.trimStart ?? videoState.trimStart ?? 0;
  const trimEnd = snap?.trimEnd ?? videoState.trimEnd ?? (trimStart + total / Math.max(1, fps));
  const rawTimestamp = Math.min(trimEnd, trimStart + idx / Math.max(1, fps));

  if (snap && encodedBeforeCtx && encodeState.compareMode !== 'after') {
    if (snap.sourceType === 'image' && editorState.sourceImage && editorState.sourceType === 'image') {
      renderSourceToContext(editorState.sourceImage, false, encodedBeforeCtx, snap.adjustments);
    } else if (snap.sourceType === 'gif' && encodeState.compareGifCompositor) {
      const frameCanvas = encodeState.compareGifCompositor.seekToMs(rawTimestamp * 1000);
      if (token !== encodeState.compareRenderToken) return;
      renderSourceToContext(frameCanvas, false, encodedBeforeCtx, snap.adjustments);
    } else if (snap.sourceType === 'video' && encodeState.compareVideoEl && encodeState.compareVideoReady) {
      const maxSeek = encodeState.compareVideoMaxSeek ?? trimEnd;
      const seekTime = Math.min(maxSeek, rawTimestamp);
      const ok = await seekCompareVideo(encodeState.compareVideoEl, seekTime, token);
      if (!ok || token !== encodeState.compareRenderToken) return;
      renderSourceToContext(encodeState.compareVideoEl, true, encodedBeforeCtx, snap.adjustments);
    }
  }

  if (token !== encodeState.compareRenderToken) return;
  encodedPreviewImg.src = encodeState.frameUrls[idx];
  const relSec = Math.max(0, rawTimestamp - trimStart);
  encodedFrameLabel.textContent = snap?.sourceType === 'image'
    ? 'Ảnh tĩnh 240 × 240 · RAW vs JPEG'
    : `Frame ${idx + 1} / ${total} · ${relSec.toFixed(2)}s`;
  if (encodedScrubInput) {
    encodedScrubInput.max = String(Math.max(0, total - 1));
    encodedScrubInput.value = String(idx);
  }
}

function startEncodedPreview() {
  stopEncodedPreview();
  if (!encodeState.frameUrls.length) return;
  const fps = encodeState.encodedSnapshot?.fps || encodeState.result?.fps || encodeState.fps;
  const periodMs = Math.max(16, Math.round(1000 / Math.max(1, fps)));
  encodeState.playing = true;
  encodedPlayBtn.textContent = '❚❚ Tạm dừng';
  encodedPlayBtn.classList.add('is-selected');

  const stepLoop = async () => {
    if (!encodeState.playing || !encodeState.frameUrls.length) return;
    const t0 = performance.now();
    await renderEncodedFrame(encodeState.frameIndex);
    if (!encodeState.playing || !encodeState.frameUrls.length) return;
    const elapsed = performance.now() - t0;
    const delay = Math.max(10, periodMs - elapsed);
    encodeState.timerId = setTimeout(() => {
      if (!encodeState.playing || !encodeState.frameUrls.length) return;
      encodeState.frameIndex = (encodeState.frameIndex + 1) % encodeState.frameUrls.length;
      stepLoop();
    }, delay);
  };
  stepLoop();
}

encodeFpsGroup.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-efps]');
  if (!btn || encodeState.encoding || encodeState.saving) return;
  encodeState.fps = Number(btn.dataset.efps);
  encodeState.preset = detectMatchingEncodePreset();
  applyEncodeFpsAndQualityUI();
  notifyEncodeParamsChanged();
});

encodeQualityInput.addEventListener('input', (event) => {
  if (encodeState.encoding || encodeState.saving) return;
  encodeState.quality = Number(event.target.value);
  encodeState.preset = detectMatchingEncodePreset();
  applyEncodeFpsAndQualityUI();
  notifyEncodeParamsChanged();
});

if (encodeChroma444Input) {
  encodeChroma444Input.checked = encodeState.chroma444;
  encodeChroma444Input.addEventListener('change', (event) => {
    if (encodeState.encoding || encodeState.saving) return;
    encodeState.chroma444 = Boolean(event.target.checked);
    encodeState.preset = detectMatchingEncodePreset();
    applyEncodeFpsAndQualityUI();
    if (editorState.sourceType === 'image' && encodeState.encodedSnapshot?.sourceType === 'image') {
      encodeState.resultStale = getImageCompareSignature() !== encodeState.encodedSignature;
      applyCompareViewUI();
    }
    notifyEncodeParamsChanged({ immediate: true });
  });
}

if (encodeRgb565CompInput) {
  encodeRgb565CompInput.checked = encodeState.rgb565Comp;
  encodeRgb565CompInput.addEventListener('change', (event) => {
    if (encodeState.encoding || encodeState.saving) {
      event.target.checked = encodeState.rgb565Comp;
      return;
    }
    encodeState.rgb565Comp = event.target.checked;
    if (editorState.sourceType === 'image' && encodeState.encodedSnapshot?.sourceType === 'image') {
      encodeState.resultStale = getImageCompareSignature() !== encodeState.encodedSignature;
      applyCompareViewUI();
    }
    notifyEncodeParamsChanged({ immediate: true });
  });
}

if (encodeProfileSelect) {
  encodeProfileSelect.value = encodeState.encoderProfile;
  encodeProfileSelect.addEventListener('change', (event) => {
    if (encodeState.encoding || encodeState.saving) return;
    encodeState.encoderProfile = event.target.value;
    // The 4:4:4 switch only applies to the classic encoder.
    if (encodeChroma444Input) encodeChroma444Input.disabled = encodeState.encoderProfile !== 'classic';
    if (editorState.sourceType === 'image' && encodeState.encodedSnapshot?.sourceType === 'image') {
      encodeState.resultStale = getImageCompareSignature() !== encodeState.encodedSignature;
      applyCompareViewUI();
    }
    notifyEncodeParamsChanged({ immediate: true });
  });
}

if (encodePresetGroup) {
  encodePresetGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-epreset]');
    if (!btn || encodeState.encoding || encodeState.saving) return;
    const key = btn.dataset.epreset;
    const modeSpec = SmartExport ? SmartExport.MODES[key] : null;
    if (!modeSpec) return;
    encodeState.preset = key;
    if (key === 'custom') {
      if (smartCustomDrawer) smartCustomDrawer.open = true;
      syncEncodePresetButtons();
      updateEncodeMetrics();
      return;
    }
    if (smartCustomDrawer) smartCustomDrawer.open = false;
    const resolved = resolveQuickPresetParams(key);
    if (!resolved) return;
    const changed = resolved.fps !== encodeState.fps ||
      resolved.quality !== encodeState.quality ||
      Boolean(resolved.chroma444) !== Boolean(encodeState.chroma444);
    encodeState.fps = resolved.fps;
    encodeState.quality = resolved.quality;
    if (resolved.chroma444 != null) encodeState.chroma444 = Boolean(resolved.chroma444);
    applyEncodeFpsAndQualityUI();
    if (changed) {
      notifyEncodeParamsChanged({ immediate: true });
    } else {
      updateEncodeMetrics();
    }
  });
}

if (smartSuggestionsList) {
  smartSuggestionsList.addEventListener('click', (event) => {
    const btn = event.target.closest('.smart-suggest-btn');
    if (!btn || !btn._patch) return;
    applySmartSuggestionPatch(btn._patch);
  });
}

if (encodeTipsCard) {
  encodeTipsCard.addEventListener('toggle', () => {
    if (encodeTipsToggle) {
      encodeTipsToggle.textContent = encodeTipsCard.open ? 'Thu gọn ⌄' : 'Mở rộng ▸';
    }
  });
}

encodeStartBtn.addEventListener('click', async () => {
  if (encodeState.encoding || encodeState.saving) return;
  const isVideo = editorState.sourceType === 'video' && Boolean(videoState.objectUrl);
  const isGif = editorState.sourceType === 'gif' && Boolean(gifState.gif);
  if (!isVideo && !isGif) {
    showToast('Hãy chọn video hoặc GIF động trước khi mã hóa MJPEG.');
    return;
  }
  if (!window.HoloCubeEncoder) {
    showToast('Bộ mã hóa MJPEG chưa sẵn sàng.');
    return;
  }

  // Checkpoint 1: Check freshest storage budget before encoding.
  await refreshEncodeStorageLimit();
  const preBudget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
  const preEstBytes = encodeState.estimateResult?.estimatedBytes ?? null;
  if (preBudget.allowedUploadBytes != null && preEstBytes != null && preEstBytes > preBudget.allowedUploadBytes) {
    updateEncodeMetrics();
    showToast(`Ước tính (~${formatBytes(preEstBytes)}) vượt ngân sách an toàn (${formatBytes(preBudget.allowedUploadBytes)}). Nút Lưu sẽ bị khóa nếu thành phẩm vượt mức này.`);
  }

  const encodeSignature = getEncodeSignature();
  flushEditorRender();
  if (encodeState.result && !encodeState.resultStale && encodeState.encodedSignature === encodeSignature) {
    encodeState.encoding = true;
    updateEncodeSaveButtonState();
    try {
      if (encodedPreviewCard) encodedPreviewCard.hidden = false;
      await refreshEncodeStorageLimit();
      updateEncodeMetrics();
      showToast('Bản MJPEG hiện tại đã khớp với thiết lập.');
    } finally {
      encodeState.encoding = false;
      updateEncodeSaveButtonState();
    }
    return;
  }

  cleanupEncodedResult({ keepEstimate: true });
  if (videoState.el && !videoState.el.paused) videoState.el.pause();
  if (isGif && gifState.playing) {
    stopVideoLoop();
    updateTimelineUI();
  }
  const encodeSnapshotDraft = {
    sourceType: isGif ? 'gif' : 'video',
    trimStart: videoState.trimStart,
    trimEnd: videoState.trimEnd,
    fps: encodeState.fps,
    quality: encodeState.quality,
    adjustments: {
      fit: editorState.fit,
      rotation: editorState.rotation,
      flipX: editorState.flipX,
      flipY: editorState.flipY,
      zoom: editorState.zoom,
      panX: editorState.panX,
      panY: editorState.panY,
      sharpness: editorState.sharpness,
      brightness: editorState.brightness,
      contrast: editorState.contrast,
      saturation: editorState.saturation,
      blackCrush: editorState.blackCrush,
      preset: editorState.preset,
      shadowMode: editorState.shadowMode
    }
  };
  const controller = new AbortController();
  encodeState.abortController = controller;
  encodeState.encoding = true;
  encodeCancelBtn.hidden = false;
  setPipelineState('encode', '1. Encode: Đang chuẩn bị khung hình...', 0);
  updateEncodeSaveButtonState();

  try {
    let uprightThumbPromise = null;
    const renderForEncode = (source, isVid, ctx) => {
      renderDeviceExportFrame(source, isVid, ctx);
      if (!uprightThumbPromise && studioUserRenderCanvas) {
        uprightThumbPromise = new Promise((resolve) => {
          studioUserRenderCanvas.toBlob((b) => resolve(b || null), 'image/jpeg', 0.86);
        });
      }
    };
    const progressHandler = ({ current, total }) => {
      const pct = Math.round((current / Math.max(1, total)) * 100);
      setPipelineState('encode', `1. Encode: ${current} / ${total} frame (${pct}%)`, pct);
    };
    const result = isGif
      ? await window.HoloCubeEncoder.encodeGifSegment({
        gif: gifState.gif,
        trimStart: videoState.trimStart,
        trimEnd: videoState.trimEnd,
        fps: encodeState.fps,
        quality: encodeState.quality / 100,
        chroma444: encodeState.chroma444,
        encoderProfile: encodeState.encoderProfile,
        rgb565Comp: encodeState.rgb565Comp,
        signal: controller.signal,
        renderFrame: (frameCanvas, ctx) => renderForEncode(frameCanvas, false, ctx),
        onProgress: progressHandler
      })
      : await window.HoloCubeEncoder.encodeVideoSegment({
        objectUrl: videoState.objectUrl,
        trimStart: videoState.trimStart,
        trimEnd: videoState.trimEnd,
        fps: encodeState.fps,
        quality: encodeState.quality / 100,
        chroma444: encodeState.chroma444,
        encoderProfile: encodeState.encoderProfile,
        rgb565Comp: encodeState.rgb565Comp,
        signal: controller.signal,
        renderFrame: (vid, ctx) => renderForEncode(vid, true, ctx),
        onProgress: progressHandler
      });

    if (encodeState.abortController !== controller) return;
    if (SmartExport?.tagJpegOrMjpegDeviceOrientation) {
      const taggedBytes = SmartExport.tagJpegOrMjpegDeviceOrientation(result.bytes, true);
      result.bytes = taggedBytes;
      result.blob = new Blob([taggedBytes], { type: 'video/x-motion-jpeg' });
      result.sizeBytes = result.blob.size;
    }
    result.deviceOutputFlipY = true;
    result.uprightThumbBlob = uprightThumbPromise ? await uprightThumbPromise : null;

    const parsedFrames = window.HoloCubeEncoder.parseMjpegFrames(result.bytes);
    if (!parsedFrames.length) {
      throw new Error('Không tìm thấy frame JPEG hợp lệ trong file đầu ra.');
    }

    const thumbnailBlob = new Blob([parsedFrames[0]], { type: 'image/jpeg' });
    encodeState.result = { ...result, thumbnailBlob: result.uprightThumbBlob || thumbnailBlob };
    encodeState.encodedSnapshot = {
      ...encodeSnapshotDraft,
      fps: result.fps,
      quality: Math.round(result.quality * 100),
      frameCount: result.frameCount,
      sizeBytes: result.sizeBytes,
      durationSec: result.durationSec,
      deviceOutputFlipY: true
    };
    encodeState.encodedSignature = encodeSignature;
    encodeState.resultStale = getEncodeSignature() !== encodeSignature;
    encodeState.frameUrls = parsedFrames.map((bytes, index) => URL.createObjectURL(
      index === 0 ? thumbnailBlob : new Blob([bytes], { type: 'image/jpeg' })
    ));
    encodeState.frameIndex = 0;
    encodeState.compareMode = 'split';
    encodeState.compareSplitPct = 50;
    encodeDownloadBtn.disabled = false;
    encodedPreviewCard.hidden = false;

    // Checkpoint 2: Re-check storage right after encode (handles storage changing during encode).
    await Promise.all([
      refreshEncodeStorageLimit(),
      initCompareSource(encodeState.encodedSnapshot)
    ]);
    encodeState.encoding = false;
    encodeState.abortController = null;
    encodeCancelBtn.hidden = true;
    const postBudget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
    if (postBudget.allowedUploadBytes != null && result.sizeBytes > postBudget.allowedUploadBytes) {
      setPipelineState('error:upload', `1. Encode xong — vượt ngân sách an toàn (${formatBytes(postBudget.allowedUploadBytes)}), đã khóa Upload.`, 100);
      showToast(`Đã mã hóa (${formatBytesExact(result.sizeBytes)}) nhưng vượt ngân sách an toàn (${formatBytesExact(postBudget.allowedUploadBytes)}) — đã khóa Lưu vào Media.`);
    } else {
      setPipelineState('upload', '1. Encode hoàn tất — sẵn sàng tải lên ESP32', 100);
      showToast(`Đã mã hóa ${result.frameCount} frame MJPEG (${formatBytesExact(result.sizeBytes)}).`);
    }
    applyCompareViewUI();
    updateEncodeMetrics();
    startEncodedPreview();
  } catch (err) {
    if (encodeState.abortController === controller) {
      setPipelineState('error:encode', err?.name === 'AbortError' ? 'Đã hủy mã hóa.' : (err?.message || 'Lỗi khi mã hóa MJPEG.'), 0);
      if (err && err.name === 'AbortError') {
        showToast('Đã hủy quá trình mã hóa MJPEG.');
      } else {
        showToast(err?.message || 'Lỗi khi mã hóa MJPEG.');
      }
    }
  } finally {
    if (encodeState.abortController === controller) {
      encodeState.encoding = false;
      encodeState.abortController = null;
      encodeCancelBtn.hidden = true;
      updateEncodeSaveButtonState();
    }
  }
});

encodeCancelBtn.addEventListener('click', () => {
  if (encodeState.abortController) {
    encodeState.abortController.abort();
  }
});

encodeSaveMediaBtn.addEventListener('click', async () => {
  if (encodeState.saving || encodeState.encoding) return;
  const result = encodeState.result;
  if (!result?.blob) {
    showToast('Hãy mã hóa video thành MJPEG trước khi lưu vào Media.');
    return;
  }
  if (encodeState.resultStale) {
    showToast('Thiết lập đã thay đổi sau khi mã hóa. Hãy bấm "Mã hóa MJPEG" lại trước khi lưu.');
    return;
  }

  if (!beginMediaMutation()) return;
  encodeState.saving = true;
  updateEncodeSaveButtonState();
  setPipelineState('upload', '2. Upload: Đang kiểm tra dung lượng trống mới nhất...', 5);
  let saved = false;

  try {
    // Checkpoint 3: Verify latest storage right before uploading.
    await refreshEncodeStorageLimit();
    const latestBudget = encodeState.storageBudget || computeNormalizedStorageBudget(encodeState.latestStorage);
    // Current firmware budgets are enforced by the shared upload path in the REST adapter.
    if (!latestBudget.firmwareProtected) {
      const exactSize = result.sizeBytes + (result.thumbnailBlob?.size || 0);
      const preUploadSafety = SmartExport
        ? SmartExport.evaluateStorageSafety({ exportBytes: exactSize, isExact: true, budget: latestBudget })
        : { known: latestBudget.allowedUploadBytes != null, allowed: latestBudget.allowedUploadBytes == null || exactSize <= latestBudget.allowedUploadBytes };

      if (preUploadSafety.known && !preUploadSafety.allowed) {
        setPipelineState('error:upload', `Bị chặn trước upload: file (${formatBytes(exactSize)}) vượt ngân sách an toàn (${formatBytes(latestBudget.allowedUploadBytes)}).`, 0);
        updateEncodeMetrics();
        showToast(`Thiếu bộ nhớ an toàn: cần ≤ ${formatBytesExact(latestBudget.allowedUploadBytes)}, file hiện tại ${formatBytesExact(exactSize)}.`);
        return;
      }
    }

    const baseName = editorState.fileName.replace(/\.[^.]+$/, '') || 'holocube-video';
    const targetName = `${baseName}-240x240-${result.fps}fps.mjpeg`;
    const payload = {
      name: targetName,
      kind: 'video',
      mimeType: 'video/x-motion-jpeg',
      width: result.width,
      height: result.height,
      fps: result.fps,
      durationSec: result.durationSec,
      frameCount: result.frameCount,
      thumbnailBlob: result.thumbnailBlob,
      blob: result.blob
    };

    const onUploadProgress = (evt) => {
      if (!evt) return;
      if (evt.stage === 'upload') {
        const pct = Number(evt.pct) || 0;
        const transferred = evt.total > 0 ? `${formatBytes(evt.loaded)} / ${formatBytes(evt.total)} (${pct}%)` : `${pct}%`;
        setPipelineState('upload', `2. Upload: Đang gửi lên ESP32 · ${transferred}`, pct);
      } else if (evt.stage === 'validate_save') {
        setPipelineState('validate', '3–4. Validate & Save: ESP32 đang kiểm tra MJPEG và ghi LittleFS...', 100);
      }
    };

    let record;
    let updatedExisting = false;
    setPipelineState('upload', '2. Upload: Đang bắt đầu tải lên ESP32...', 8);
    if (encodeState.savedMediaId) {
      try {
        record = await HoloCubeAdapter.updateMedia(encodeState.savedMediaId, payload, { onProgress: onUploadProgress });
        updatedExisting = true;
      } catch (err) {
        if (err?.status !== 404 && err?.code !== 'NOT_FOUND') throw err;
      }
    }
    if (!record) {
      record = await HoloCubeAdapter.importMedia(payload, { onProgress: onUploadProgress });
    }
    if (encodeState.result === result) encodeState.savedMediaId = record.id;
    seedMediaOrientationCache(record, Boolean(result.deviceOutputFlipY));
    mediaState.selectedId = record.id;
    latestStatusFetchedAt = latestStorageFetchedAt = 0;
    latestStorageCache = null;
    saved = true;
    setPipelineState('done', `Hoàn tất: Đã lưu "${record.name}" (${formatBytesExact(result.sizeBytes)}).`, 100);
    showToast(updatedExisting
      ? `Đã cập nhật "${record.name}" trong thư viện.`
      : `Đã lưu "${record.name}" vào thư viện.`);
  } catch (err) {
    const code = err?.code;
    if (code === 'STORAGE_FULL' || err?.status === 413 || err?.status === 507) {
      setPipelineState('error:save', 'Lỗi thiếu dung lượng trên ESP32 — file chưa được lưu.', 0);
      if (code !== 'STORAGE_FULL' || err?.isHttpError !== false) await refreshEncodeStorageLimit();
      updateEncodeMetrics();
      showToast(err?.message || 'ESP32 báo thiếu bộ nhớ khi lưu file MJPEG.');
    } else if (code === 'DISCONNECTED' || code === 'TIMEOUT') {
      setPipelineState('error:upload', 'Mất kết nối trong lúc upload — chưa xác nhận lưu trên ESP32.', 0);
      showToast(err?.message || 'Mất kết nối tới ESP32 khi đang upload.');
    } else {
      setPipelineState('error:validate', err?.message || 'Lỗi kiểm tra hoặc lưu file MJPEG.', 0);
      showToast(err?.message || 'Không thể lưu video MJPEG vào Media.');
    }
  } finally {
    encodeState.saving = false;
    finishMediaMutation();
    updateEncodeSaveButtonState();
  }
  if (saved) {
    void refreshStatus();
    if (!mediaView.hidden) void refreshMediaLibrary();
  }
});

encodeDownloadBtn.addEventListener('click', () => {
  if (!encodeState.result || !encodeState.result.blob) return;
  const baseName = editorState.fileName.replace(/\.[^.]+$/, '') || 'holocube';
  const url = URL.createObjectURL(encodeState.result.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${baseName}-240x240-${encodeState.result.fps}fps.mjpeg`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Đã tải file .mjpeg về máy.');
});

applyEncodeFpsAndQualityUI();
updateEncodeMetrics();

encodedPlayBtn.addEventListener('click', () => {
  if (encodeState.playing) stopEncodedPreview();
  else startEncodedPreview();
});

if (compareModeGroup) {
  compareModeGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-cmode]');
    if (!btn) return;
    const mode = btn.dataset.cmode;
    if (!['split', 'before', 'after'].includes(mode)) return;
    encodeState.compareMode = mode;
    applyCompareViewUI();
    if (encodeState.frameUrls.length) {
      renderEncodedFrame(encodeState.frameIndex);
    }
  });
}

if (compareZoomGroup) {
  compareZoomGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-czoom]');
    if (!btn) return;
    const zoom = Number(btn.dataset.czoom);
    if (![1, 2, 4].includes(zoom)) return;
    encodeState.compareZoom = zoom;
    applyCompareViewUI();
  });
}

if (imageCompareQualityInput) {
  imageCompareQualityInput.addEventListener('input', (event) => {
    encodeState.imageCompareQuality = Number(event.target.value);
    if (imageCompareQualityVal) imageCompareQualityVal.textContent = `${encodeState.imageCompareQuality}%`;
    if (editorState.sourceType === 'image' && encodeState.encodedSnapshot?.sourceType === 'image') {
      encodeState.resultStale = getImageCompareSignature() !== encodeState.encodedSignature;
      applyCompareViewUI();
    }
  });
}

if (imageCompareBtn) {
  imageCompareBtn.addEventListener('click', () => {
    runImageCompare();
  });
}

if (compareStage) {
  let draggingSplit = false;
  const updateSplitFromClientX = (clientX) => {
    const rect = compareStage.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    encodeState.compareSplitPct = Math.max(0, Math.min(100, pct));
    applyCompareViewUI();
  };
  compareStage.addEventListener('pointerdown', (event) => {
    if (encodeState.compareMode !== 'split' || !encodeState.frameUrls.length) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    draggingSplit = true;
    try { compareStage.setPointerCapture(event.pointerId); } catch (_) {}
    updateSplitFromClientX(event.clientX);
  });
  compareStage.addEventListener('pointermove', (event) => {
    if (!draggingSplit) return;
    updateSplitFromClientX(event.clientX);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => {
    compareStage.addEventListener(type, () => { draggingSplit = false; });
  });
}

if (compareDivider) {
  compareDivider.addEventListener('keydown', (event) => {
    if (encodeState.compareMode !== 'split') return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = (event.shiftKey ? 10 : 2) * (event.key === 'ArrowRight' ? 1 : -1);
    encodeState.compareSplitPct = Math.max(0, Math.min(100, encodeState.compareSplitPct + step));
    applyCompareViewUI();
  });
}

if (encodedScrubInput) {
  encodedScrubInput.addEventListener('input', (event) => {
    if (!encodeState.frameUrls.length) return;
    stopEncodedPreview();
    renderEncodedFrame(Number(event.target.value));
  });
}

if (encodedPrevFrameBtn) {
  encodedPrevFrameBtn.addEventListener('click', () => {
    if (!encodeState.frameUrls.length) return;
    stopEncodedPreview();
    renderEncodedFrame(encodeState.frameIndex - 1);
  });
}

if (encodedNextFrameBtn) {
  encodedNextFrameBtn.addEventListener('click', () => {
    if (!encodeState.frameUrls.length) return;
    stopEncodedPreview();
    renderEncodedFrame(encodeState.frameIndex + 1);
  });
}

// --- Phase 7: Playlist Manager & Unified Dashboard Advance ---
const playlistCreateForm = document.querySelector('#playlistCreateForm');
const playlistNewNameInput = document.querySelector('#playlistNewNameInput');
const playlistListCount = document.querySelector('#playlistListCount');
const playlistListEl = document.querySelector('#playlistList');
const playlistMediaPicker = document.querySelector('#playlistMediaPicker');
const playlistActiveTitle = document.querySelector('#playlistActiveTitle');
const playlistTotalDuration = document.querySelector('#playlistTotalDuration');
const playlistQueueBanner = document.querySelector('#playlistQueueBanner');
const playlistPrevBtn = document.querySelector('#playlistPrevBtn');
const playlistPlayBtn = document.querySelector('#playlistPlayBtn');
const playlistNextBtn = document.querySelector('#playlistNextBtn');
const playlistLoopBtn = document.querySelector('#playlistLoopBtn');
const playlistShuffleBtn = document.querySelector('#playlistShuffleBtn');
const playlistImgDurationInput = document.querySelector('#playlistImgDurationInput');
const playlistImgDurVal = document.querySelector('#playlistImgDurVal');
const playlistItemsList = document.querySelector('#playlistItemsList');

const playlistState = {
  playlists: [],
  mediaMap: new Map(),
  selectedPlaylistId: null,
  renamingId: null,
  confirmDeleteId: null,
  dragIndex: null,
  advanceTimerId: 0,
  advanceKey: null,
  thumbUrls: []
};

function clearPlaylistAdvanceTimer() {
  if (playlistState.advanceTimerId) {
    clearTimeout(playlistState.advanceTimerId);
    playlistState.advanceTimerId = 0;
  }
  playlistState.advanceKey = null;
}

function syncPlaylistAdvanceTimer(status) {
  // In REST Mode, ESP32 firmware owns playlist auto-advance; only run client timer in simulation.
  if (HoloCubeAdapter.getTransportMode() !== 'simulation') {
    clearPlaylistAdvanceTimer();
    return;
  }
  if (!status || !status.activePlaylistId || !status.playing || !status.displayOn || status.activePlaylistTotal <= 0) {
    clearPlaylistAdvanceTimer();
    return;
  }
  const key = `${status.activePlaylistId}:${status.activePlaylistIndex}:${status.activeMediaId}:${status.activePlaylistImageDurationSec}:${status.activePlaylistLoop}:${status.activePlaylistShuffle}`;
  if (playlistState.advanceKey === key && playlistState.advanceTimerId) return;

  clearPlaylistAdvanceTimer();
  playlistState.advanceKey = key;
  const durationSec = status.activeMediaKind === 'video'
    ? Math.max(0.4, Number(status.activeMediaDuration) || 5)
    : Math.max(1, Number(status.activePlaylistImageDurationSec) || 5);

  playlistState.advanceTimerId = setTimeout(async () => {
    playlistState.advanceTimerId = 0;
    playlistState.advanceKey = null;
    try {
      await HoloCubeAdapter.nextPlaylistItem();
      await refreshStatus();
      if (!playlistView.hidden) {
        await refreshPlaylistView();
      }
    } catch (_) {}
  }, Math.round(durationSec * 1000));
}

function getPlaylistEntryDuration(pl, mediaItem) {
  if (!mediaItem) return 0;
  return mediaItem.kind === 'video'
    ? (Number(mediaItem.durationSec) || 5)
    : (Number(pl.imageDurationSec) || 5);
}

function revokePlaylistThumbUrls() {
  playlistState.thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  playlistState.thumbUrls = [];
}

function makePlaylistThumbUrl(mediaItem) {
  if (mediaItem?.thumbnailUrl) return mediaItem.thumbnailUrl;
  const blob = mediaItem?.kind === 'video' ? mediaItem.thumbnailBlob : mediaItem?.blob;
  if (!blob) return mediaItem?.fileUrl || '';
  const url = URL.createObjectURL(blob);
  playlistState.thumbUrls.push(url);
  return url;
}

function setTwoLineMeta(parent, titleText, subText) {
  const strong = document.createElement('strong');
  strong.textContent = titleText;
  const span = document.createElement('span');
  span.textContent = subText;
  parent.append(strong, span);
}

function renderPlaylistView(status) {
  revokePlaylistThumbUrls();
  const playlists = playlistState.playlists;
  playlistListCount.textContent = `${playlists.length} playlist`;
  playlistListEl.innerHTML = '';

  if (!playlists.length) {
    playlistListEl.innerHTML = '<p class="media-card-meta">Chưa có playlist nào. Hãy nhập tên và bấm Tạo Playlist.</p>';
  }

  playlists.forEach((pl) => {
    const validEntries = (pl.items || []).filter((e) => playlistState.mediaMap.has(e.mediaId));
    const totalSec = validEntries.reduce((s, e) => s + getPlaylistEntryDuration(pl, playlistState.mediaMap.get(e.mediaId)), 0);
    const isSelected = pl.id === playlistState.selectedPlaylistId;
    const isPlayingPl = status?.activePlaylistId === pl.id;

    const row = document.createElement('div');
    row.className = 'playlist-row';
    if (isSelected) row.classList.add('is-selected');
    if (isPlayingPl) row.classList.add('is-playing');

    const head = document.createElement('div');
    head.className = 'playlist-row-head';
    setTwoLineMeta(head, pl.name, `${validEntries.length} mục · ${totalSec.toFixed(1)}s`);
    head.addEventListener('click', () => {
      playlistState.selectedPlaylistId = pl.id;
      renderPlaylistView(status);
    });

    const acts = document.createElement('div');
    acts.className = 'media-card-actions';
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'media-mini-btn is-primary';
    playBtn.textContent = isPlayingPl ? 'Đang phát' : 'Phát';
    playBtn.addEventListener('click', async () => {
      try {
        await HoloCubeAdapter.startPlaylist(pl.id, 0);
        playlistState.selectedPlaylistId = pl.id;
        await refreshStatus();
        await refreshPlaylistView();
        showToast(`Đang phát playlist "${pl.name}".`);
      } catch (err) {
        showToast(err?.message || 'Không thể phát playlist.');
      }
    });

    const renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'media-mini-btn';
    renBtn.textContent = 'Đổi tên';
    renBtn.addEventListener('click', () => {
      playlistState.renamingId = playlistState.renamingId === pl.id ? null : pl.id;
      playlistState.confirmDeleteId = null;
      renderPlaylistView(status);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'media-mini-btn is-danger';
    delBtn.textContent = 'Xóa';
    delBtn.addEventListener('click', () => {
      playlistState.confirmDeleteId = playlistState.confirmDeleteId === pl.id ? null : pl.id;
      playlistState.renamingId = null;
      renderPlaylistView(status);
    });

    acts.append(playBtn, renBtn, delBtn);
    row.append(head, acts);

    if (playlistState.renamingId === pl.id) {
      const box = document.createElement('div');
      box.className = 'media-inline-box';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'media-inline-input';
      inp.value = pl.name;
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'media-mini-btn is-primary';
      saveBtn.textContent = 'Lưu';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'media-mini-btn';
      cancelBtn.textContent = 'Hủy';
      saveBtn.addEventListener('click', async () => {
        const next = inp.value.trim();
        if (!next) {
          showToast('Tên playlist không được để trống.');
          return;
        }
        try {
          await HoloCubeAdapter.updatePlaylist(pl.id, { name: next });
          playlistState.renamingId = null;
          await refreshStatus();
          await refreshPlaylistView();
        } catch (err) {
          showToast(err?.message || 'Lỗi khi đổi tên playlist.');
        }
      });
      cancelBtn.addEventListener('click', () => { playlistState.renamingId = null; renderPlaylistView(status); });
      box.append(inp, saveBtn, cancelBtn);
      row.appendChild(box);
    }

    if (playlistState.confirmDeleteId === pl.id) {
      const box = document.createElement('div');
      box.className = 'media-inline-box';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'media-mini-btn is-danger';
      okBtn.textContent = 'Xác nhận xóa';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'media-mini-btn';
      cancelBtn.textContent = 'Hủy';
      okBtn.addEventListener('click', async () => {
        await HoloCubeAdapter.deletePlaylist(pl.id);
        playlistState.confirmDeleteId = null;
        if (playlistState.selectedPlaylistId === pl.id) playlistState.selectedPlaylistId = null;
        await refreshStatus();
        await refreshPlaylistView();
        showToast('Đã xóa playlist.');
      });
      cancelBtn.addEventListener('click', () => { playlistState.confirmDeleteId = null; renderPlaylistView(status); });
      box.append(okBtn, cancelBtn);
      row.appendChild(box);
    }

    playlistListEl.appendChild(row);
  });

  // Render Media Picker
  playlistMediaPicker.innerHTML = '';
  const allMedia = Array.from(playlistState.mediaMap.values());
  if (!allMedia.length) {
    playlistMediaPicker.innerHTML = '<p class="media-card-meta">Chưa có ảnh/video nào. Hãy tạo trong mục Tạo hologram.</p>';
  } else {
    allMedia.forEach((m) => {
      const itemRow = document.createElement('div');
      itemRow.className = 'playlist-picker-item';
      const thumb = document.createElement('img');
      thumb.className = 'playlist-mini-thumb';
      thumb.src = makePlaylistThumbUrl(m);
      thumb.alt = m.name;
      if (typeof applyImageElementOrientation === 'function') {
        applyImageElementOrientation(m, thumb, { setSrc: m.kind !== 'video' });
      }

      const info = document.createElement('div');
      info.className = 'playlist-item-info';
      const durText = m.kind === 'video' ? `${(Number(m.durationSec) || 5).toFixed(1)}s · ${m.fps || 20} FPS` : 'Ảnh tĩnh';
      setTwoLineMeta(info, m.name, `${m.kind === 'video' ? 'VIDEO MJPEG' : 'ẢNH'} · ${durText}`);

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'media-mini-btn is-primary';
      addBtn.textContent = '+ Thêm';
      addBtn.disabled = !playlistState.selectedPlaylistId;
      addBtn.addEventListener('click', async () => {
        const pl = playlistState.playlists.find((p) => p.id === playlistState.selectedPlaylistId);
        if (!pl) return;
        const nextItems = [...(pl.items || []), { mediaId: m.id }];
        await HoloCubeAdapter.updatePlaylist(pl.id, { items: nextItems });
        await refreshStatus();
        await refreshPlaylistView();
        showToast(`Đã thêm "${m.name}" vào "${pl.name}".`);
      });

      itemRow.append(thumb, info, addBtn);
      playlistMediaPicker.appendChild(itemRow);
    });
  }

  // Render Selected Playlist Queue & Controls
  const selectedPl = playlists.find((p) => p.id === playlistState.selectedPlaylistId) || null;
  playlistItemsList.innerHTML = '';
  if (!selectedPl) {
    playlistActiveTitle.textContent = 'Chưa chọn playlist';
    playlistTotalDuration.textContent = '0 mục · 0.0s';
    playlistQueueBanner.textContent = 'Chọn hoặc tạo một playlist để quản lý và phát.';
    [playlistPrevBtn, playlistPlayBtn, playlistNextBtn, playlistLoopBtn, playlistShuffleBtn, playlistImgDurationInput].forEach((el) => { el.disabled = true; });
    return;
  }

  const validItems = (selectedPl.items || [])
    .map((entry, rawIdx) => ({ entry, rawIdx, media: playlistState.mediaMap.get(entry.mediaId) }))
    .filter((x) => Boolean(x.media));
  const totalSec = validItems.reduce((s, x) => s + getPlaylistEntryDuration(selectedPl, x.media), 0);
  const isPlayingThis = status?.activePlaylistId === selectedPl.id;
  const isActuallyPlaying = isPlayingThis && status?.playing;

  playlistActiveTitle.textContent = selectedPl.name;
  playlistTotalDuration.textContent = `${validItems.length} mục · ${totalSec.toFixed(1)}s`;
  playlistPrevBtn.disabled = validItems.length === 0;
  playlistPlayBtn.disabled = validItems.length === 0;
  playlistNextBtn.disabled = validItems.length === 0;
  playlistLoopBtn.disabled = false;
  playlistShuffleBtn.disabled = false;
  playlistImgDurationInput.disabled = false;

  playlistPlayBtn.textContent = isActuallyPlaying ? '❚❚ Tạm dừng' : '▶ Phát';
  playlistPlayBtn.classList.toggle('is-selected', Boolean(isActuallyPlaying));
  playlistLoopBtn.classList.toggle('is-selected', selectedPl.loop !== false);
  playlistLoopBtn.setAttribute('aria-pressed', String(selectedPl.loop !== false));
  playlistShuffleBtn.classList.toggle('is-selected', Boolean(selectedPl.shuffle));
  playlistShuffleBtn.setAttribute('aria-pressed', String(Boolean(selectedPl.shuffle)));
  playlistImgDurationInput.value = selectedPl.imageDurationSec || 5;
  playlistImgDurVal.textContent = `${selectedPl.imageDurationSec || 5}s`;

  if (isPlayingThis && status) {
    playlistQueueBanner.textContent = `Đang phát: ${status.media} · Tiếp theo: ${status.nextMediaName || 'Kết thúc'}`;
  } else {
    playlistQueueBanner.textContent = validItems.length
      ? `Sẵn sàng phát ${validItems.length} mục · Bấm Phát để chạy trên Dashboard.`
      : 'Danh sách trống. Hãy bấm "+ Thêm" ở thư viện bên trái.';
  }

  const reorderQueue = async (fromIdx, toIdx) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= validItems.length || toIdx >= validItems.length) return;
    const arr = validItems.map((x) => x.entry);
    const [moved] = arr.splice(fromIdx, 1);
    arr.splice(toIdx, 0, moved);
    await HoloCubeAdapter.updatePlaylist(selectedPl.id, { items: arr });
    await refreshStatus();
    await refreshPlaylistView();
  };

  validItems.forEach((rowInfo, idx) => {
    const m = rowInfo.media;
    const qRow = document.createElement('div');
    qRow.className = 'playlist-queue-item';
    qRow.draggable = true;
    if (isPlayingThis && status.activePlaylistIndex === idx) qRow.classList.add('is-playing');

    qRow.addEventListener('dragstart', () => { playlistState.dragIndex = idx; });
    qRow.addEventListener('dragover', (e) => { e.preventDefault(); qRow.classList.add('is-dragover'); });
    qRow.addEventListener('dragleave', () => qRow.classList.remove('is-dragover'));
    qRow.addEventListener('drop', (e) => {
      e.preventDefault();
      qRow.classList.remove('is-dragover');
      if (playlistState.dragIndex !== null) {
        const from = playlistState.dragIndex;
        playlistState.dragIndex = null;
        reorderQueue(from, idx);
      }
    });

    const thumb = document.createElement('img');
    thumb.className = 'playlist-mini-thumb';
    thumb.src = makePlaylistThumbUrl(m);
    thumb.alt = m.name;
    if (typeof applyImageElementOrientation === 'function') {
      applyImageElementOrientation(m, thumb, { setSrc: m.kind !== 'video' });
    }

    const info = document.createElement('div');
    info.className = 'playlist-item-info';
    const dur = getPlaylistEntryDuration(selectedPl, m);
    setTwoLineMeta(info, `${idx + 1}. ${m.name}`, `${m.kind === 'video' ? 'VIDEO MJPEG' : 'ẢNH TĨNH'} · ${dur.toFixed(1)}s`);

    const acts = document.createElement('div');
    acts.className = 'playlist-item-actions';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'media-mini-btn';
    upBtn.textContent = '↑';
    upBtn.title = 'Di chuyển lên';
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', () => reorderQueue(idx, idx - 1));

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'media-mini-btn';
    downBtn.textContent = '↓';
    downBtn.title = 'Di chuyển xuống';
    downBtn.disabled = idx === validItems.length - 1;
    downBtn.addEventListener('click', () => reorderQueue(idx, idx + 1));

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'media-mini-btn is-danger';
    rmBtn.textContent = '✕';
    rmBtn.title = 'Xóa khỏi playlist';
    rmBtn.addEventListener('click', async () => {
      const next = validItems.filter((_, i) => i !== idx).map((x) => x.entry);
      await HoloCubeAdapter.updatePlaylist(selectedPl.id, { items: next });
      await refreshStatus();
      await refreshPlaylistView();
      showToast('Đã gỡ khỏi playlist (file gốc trong Media vẫn giữ nguyên).');
    });

    acts.append(upBtn, downBtn, rmBtn);
    qRow.append(thumb, info, acts);
    playlistItemsList.appendChild(qRow);
  });
}

async function refreshPlaylistView() {
  try {
    const [playlists, mediaList, status] = await Promise.all([
      HoloCubeAdapter.listPlaylists(),
      HoloCubeAdapter.listMedia(),
      HoloCubeAdapter.getStatus()
    ]);
    playlistState.playlists = playlists || [];
    playlistState.mediaMap = new Map((mediaList || []).map((m) => [m.id, m]));
    if (!playlistState.selectedPlaylistId && playlistState.playlists.length) {
      playlistState.selectedPlaylistId = status.activePlaylistId || playlistState.playlists[0].id;
    } else if (playlistState.selectedPlaylistId && !playlistState.playlists.some((p) => p.id === playlistState.selectedPlaylistId)) {
      playlistState.selectedPlaylistId = playlistState.playlists[0]?.id || null;
    }
    renderPlaylistView(status);
  } catch (err) {
    showToast(err?.message || 'Không thể tải danh sách Playlist.');
  }
}

playlistCreateForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = playlistNewNameInput.value.trim();
  if (!name) {
    showToast('Vui lòng nhập tên playlist.');
    return;
  }
  try {
    const created = await HoloCubeAdapter.createPlaylist({ name, imageDurationSec: 5 });
    playlistNewNameInput.value = '';
    playlistState.selectedPlaylistId = created.id;
    await refreshPlaylistView();
    showToast(`Đã tạo playlist "${created.name}".`);
  } catch (err) {
    showToast(err?.message || 'Không thể tạo playlist.');
  }
});

playlistPlayBtn.addEventListener('click', async () => {
  const selectedId = playlistState.selectedPlaylistId;
  if (!selectedId) return;
  try {
    const status = await HoloCubeAdapter.getStatus();
    if (status.activePlaylistId === selectedId) {
      await (status.playing ? HoloCubeAdapter.pause() : HoloCubeAdapter.play());
    } else {
      await HoloCubeAdapter.startPlaylist(selectedId, 0);
    }
    await refreshStatus();
    await refreshPlaylistView();
  } catch (err) {
    showToast(err?.message || 'Không thể phát playlist.');
  }
});

playlistPrevBtn.addEventListener('click', async () => {
  const selectedId = playlistState.selectedPlaylistId;
  if (!selectedId) return;
  try {
    const status = await HoloCubeAdapter.getStatus();
    if (status.activePlaylistId !== selectedId) {
      await HoloCubeAdapter.startPlaylist(selectedId, 0);
    } else {
      await HoloCubeAdapter.prevPlaylistItem();
    }
    await refreshStatus();
    await refreshPlaylistView();
  } catch (err) {
    showToast(err?.message || 'Không thể chuyển mục trước.');
  }
});

playlistNextBtn.addEventListener('click', async () => {
  const selectedId = playlistState.selectedPlaylistId;
  if (!selectedId) return;
  try {
    const status = await HoloCubeAdapter.getStatus();
    if (status.activePlaylistId !== selectedId) {
      await HoloCubeAdapter.startPlaylist(selectedId, 0);
    } else {
      await HoloCubeAdapter.nextPlaylistItem();
    }
    await refreshStatus();
    await refreshPlaylistView();
  } catch (err) {
    showToast(err?.message || 'Không thể chuyển mục tiếp theo.');
  }
});

playlistLoopBtn.addEventListener('click', async () => {
  const pl = playlistState.playlists.find((p) => p.id === playlistState.selectedPlaylistId);
  if (!pl) return;
  try {
    await HoloCubeAdapter.updatePlaylist(pl.id, { loop: !(pl.loop !== false) });
    await refreshStatus();
    await refreshPlaylistView();
  } catch (err) {
    showToast(err?.message || 'Lỗi khi cập nhật chế độ lặp.');
  }
});

playlistShuffleBtn.addEventListener('click', async () => {
  const pl = playlistState.playlists.find((p) => p.id === playlistState.selectedPlaylistId);
  if (!pl) return;
  try {
    await HoloCubeAdapter.updatePlaylist(pl.id, { shuffle: !pl.shuffle });
    await refreshStatus();
    await refreshPlaylistView();
  } catch (err) {
    showToast(err?.message || 'Lỗi khi cập nhật chế độ ngẫu nhiên.');
  }
});

playlistImgDurationInput.addEventListener('input', (event) => {
  playlistImgDurVal.textContent = `${event.target.value}s`;
});
playlistImgDurationInput.addEventListener('change', async (event) => {
  const pl = playlistState.playlists.find((p) => p.id === playlistState.selectedPlaylistId);
  if (!pl) return;
  try {
    await HoloCubeAdapter.updatePlaylist(pl.id, { imageDurationSec: Number(event.target.value) });
    await refreshStatus();
    await refreshPlaylistView();
  } catch (err) {
    showToast(err?.message || 'Lỗi khi cập nhật thời lượng ảnh tĩnh.');
  }
});

// --- Network Manager (Offline + AP) ---
const netNotice = document.querySelector('#netNotice');
const netReconnectBanner = document.querySelector('#netReconnectBanner');
const netReconnectText = document.querySelector('#netReconnectText');
const netPendingUrl = document.querySelector('#netPendingUrl');
const netCopyPendingUrlBtn = document.querySelector('#netCopyPendingUrlBtn');
const netApIp = document.querySelector('#netApIp');
const netApCopyUrlBtn = document.querySelector('#netApCopyUrlBtn');
const netApForm = document.querySelector('#netApForm');
const netApSsidInput = document.querySelector('#netApSsidInput');
const netApPassInput = document.querySelector('#netApPassInput');
const netApIpSubnet = document.querySelector('#netApIpSubnet');
const netApIpHost = document.querySelector('#netApIpHost');
const netApIpFeedback = document.querySelector('#netApIpFeedback');
const netApSaveBtn = document.querySelector('#netApSaveBtn');
const netApResetIpBtn = document.querySelector('#netApResetIpBtn');

let currentApWebUrl = '';
let pendingApWebUrl = '';
let latestNetworkState = null;
let lastApTelemetrySig = '';
let awaitingApRestartSync = false;
let networkDraftDirty = false;
let apRequestActive = false;
const AP_IP_PREFIX = '192.168.';

function parseApIpSuffix(subnet, host) {
  if (!subnet || !host) return { valid: false, reason: 'Nhập cả hai cụm số của địa chỉ IP.' };
  if (!/^\d{1,3}$/.test(subnet) || !/^\d{1,3}$/.test(host) ||
      Number(subnet) > 255 || Number(host) < 1 || Number(host) > 254) {
    return { valid: false, reason: 'Cụm thứ ba từ 0–255. Cụm cuối từ 1–254.' };
  }
  return { valid: true, ip: AP_IP_PREFIX + Number(subnet) + '.' + Number(host) };
}

function updateApIpValidationUi() {
  const check = parseApIpSuffix(netApIpSubnet.value, netApIpHost.value);
  netApIpFeedback.classList.toggle('is-error', !check.valid);
  netApIpFeedback.textContent = check.valid ? '' : check.reason;
  const busy = apRequestActive || awaitingApRestartSync;
  netApSaveBtn.disabled = busy || !check.valid || !latestNetworkState?.ap?.active;
  netApResetIpBtn.disabled = busy || !latestNetworkState?.ap?.active ||
    !latestNetworkState.ap.defaultIp || latestNetworkState.ap.configuredIp === latestNetworkState.ap.defaultIp;
  return check;
}

function setApIpInputs(ip) {
  const [subnet, host] = ip.startsWith(AP_IP_PREFIX) ? ip.slice(AP_IP_PREFIX.length).split('.') : ['', ''];
  netApIpSubnet.value = netApIpSubnet.dataset.digits = subnet;
  netApIpHost.value = netApIpHost.dataset.digits = host;
}

async function copyTextWithFeedback(text) {
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const temp = document.createElement('textarea');
      temp.value = text;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      const copied = document.execCommand('copy');
      temp.remove();
      if (!copied) throw new Error('Clipboard unavailable');
    }
    showToast('Đã sao chép địa chỉ truy cập');
  } catch (_) {
    showToast('Địa chỉ truy cập Web: ' + text);
  }
}

function buildWebOriginUrl(ip) {
  return ip ? 'http://' + ip : '';
}

function renderApAccess(ip) {
  currentApWebUrl = buildWebOriginUrl(ip);
  netApIp.textContent = ip;
  netApIp.hidden = !currentApWebUrl;
  if (currentApWebUrl) netApIp.href = currentApWebUrl;
  else netApIp.removeAttribute('href');
  netApCopyUrlBtn.hidden = !currentApWebUrl;
}

function renderNetworkView(net) {
  if (!net?.ap) return;
  latestNetworkState = net;
  const { ap } = net;
  const ip = ap.configuredIp || ap.ip || '';
  const justFinished = awaitingApRestartSync && !ap.pendingRestart;
  awaitingApRestartSync = Boolean(ap.pendingRestart);
  renderApAccess(ip);
  if (!networkDraftDirty || justFinished) {
    netApSsidInput.value = ap.ssid || '';
    setApIpInputs(ip);
    networkDraftDirty = false;
  }
  netNotice.textContent = ap.notice || '';
  netNotice.hidden = !netNotice.textContent;

  pendingApWebUrl = ap.pendingRestart ? buildWebOriginUrl(ap.pendingIp) : '';
  netReconnectBanner.hidden = !pendingApWebUrl;
  netReconnectText.textContent = pendingApWebUrl
    ? 'Sau khi thiết bị áp dụng, kết nối Wi-Fi “' + (ap.pendingSsid || ap.ssid) + '” rồi truy cập ' + pendingApWebUrl + '.' +
      (currentApWebUrl && currentApWebUrl !== pendingApWebUrl ? ' Nếu địa chỉ mới chưa hoạt động, thử lại tại ' + currentApWebUrl + '.' : '')
    : '';
  if (pendingApWebUrl) netPendingUrl.href = pendingApWebUrl;
  else netPendingUrl.removeAttribute('href');

  updateApIpValidationUi();
}

function syncNetworkUiOnBackendUpdate(status, { wasDisconnected = false, telemetrySig = '' } = {}) {
  if (!status) return;
  const sigChanged = lastApTelemetrySig && telemetrySig && telemetrySig !== lastApTelemetrySig;
  lastApTelemetrySig = telemetrySig;
  if ((wasDisconnected || sigChanged || (awaitingApRestartSync && !status.apPendingRestart)) &&
      typeof networkView !== 'undefined' && !networkView.hidden) {
    void refreshNetworkView();
  }
}

async function refreshNetworkView() {
  try {
    renderNetworkView(await HoloCubeAdapter.getNetworkState());
  } catch (err) {
    showToast(err?.message || 'Không thể tải trạng thái Wi-Fi.');
  }
}

async function submitApChange(request) {
  if (apRequestActive || awaitingApRestartSync) return;
  apRequestActive = true;
  updateApIpValidationUi();
  try {
    const nextNet = await request();
    networkDraftDirty = Boolean(nextNet?.ap?.pendingRestart);
    renderNetworkView(nextNet);
    netApPassInput.value = '';
    if (!awaitingApRestartSync) showToast('Cấu hình Wi-Fi đã cập nhật.');
  } catch (err) {
    showToast(err?.message || 'Không thể cập nhật cấu hình Wi-Fi.');
  } finally {
    apRequestActive = false;
    updateApIpValidationUi();
  }
}

netApSsidInput.addEventListener('input', () => { networkDraftDirty = true; });
for (const input of [netApIpSubnet, netApIpHost]) {
  input.addEventListener('input', () => {
    if (!/^\d{0,3}$/.test(input.value)) input.value = input.dataset.digits || '';
    input.dataset.digits = input.value;
    networkDraftDirty = true;
    updateApIpValidationUi();
  });
}
netApCopyUrlBtn.addEventListener('click', () => copyTextWithFeedback(currentApWebUrl));
netCopyPendingUrlBtn.addEventListener('click', () => copyTextWithFeedback(pendingApWebUrl));
netApForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const ip = updateApIpValidationUi();
  if (!ip.valid || netApSaveBtn.disabled) return;
  const ssid = netApSsidInput.value.trim();
  if (!ssid) {
    showToast('Nhập tên Wi-Fi.');
    return;
  }
  const password = netApPassInput.value;
  const payload = { ssid, ip: ip.ip, ...(password ? { password } : {}) };
  setApIpInputs(ip.ip);
  void submitApChange(() => HoloCubeAdapter.updateApConfig(payload));
});
netApResetIpBtn.addEventListener('click', () => {
  void submitApChange(() => HoloCubeAdapter.resetApDefaultIp());
});

// --- Consolidated Display, Performance & Advanced Settings (Overview) ---
const dispWakeBtn = document.querySelector('#dispWakeBtn');
const dispWakeBtnAdv = document.querySelector('#dispWakeBtnAdv');
const dispResetBtn = document.querySelector('#dispResetBtn');
const dispModeGroup = document.querySelector('#dispModeGroup');
const dispCustomFpsInput = document.querySelector('#dispCustomFpsInput');
const dispCustomFpsVal = document.querySelector('#dispCustomFpsVal');
const dispSourceFps = document.querySelector('#dispSourceFps');
const dispTargetFps = document.querySelector('#dispTargetFps');
const dispActualFps = document.querySelector('#dispActualFps');
const dispTestExitBtn = document.querySelector('#dispTestExitBtn');
const dispLcdTestCanvas = document.querySelector('#dispLcdTestCanvas');
const dispLcdTestHint = document.querySelector('#dispLcdTestHint');
const dispTestGroup = document.querySelector('#dispTestGroup');

function updatePerfSparkline(sampleFps, maxFps) {
  if (!perfSparkline) return;
  const spans = perfSparkline.querySelectorAll('span');
  if (!spans.length) return;
  if (sampleFps == null || !Number.isFinite(sampleFps)) {
    spans.forEach((s) => { s.style.setProperty('--h', '6%'); });
    return;
  }
  fpsHistory.push(Math.max(0, Number(sampleFps)));
  while (fpsHistory.length > spans.length) fpsHistory.shift();
  const cap = Math.max(1, Number(maxFps) || 30);
  const pad = spans.length - fpsHistory.length;
  spans.forEach((span, idx) => {
    const val = idx < pad ? 0 : fpsHistory[idx - pad];
    const pct = val <= 0 ? 6 : Math.max(10, Math.min(100, Math.round((val / cap) * 100)));
    span.style.setProperty('--h', `${pct}%`);
  });
}

function drawLcdTestPattern(canvas, pattern) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const solid = {
    red: '#ff0000',
    green: '#00ff00',
    blue: '#0000ff',
    white: '#ffffff',
    black: '#000000'
  };
  if (solid[pattern]) {
    ctx.fillStyle = solid[pattern];
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (pattern === 'pixel') {
    const cell = 12;
    for (let y = 0; y < h - 40; y += cell) {
      for (let x = 0; x < w; x += cell) {
        ctx.fillStyle = ((x / cell + y / cell) % 2 === 0) ? '#ffffff' : '#000000';
        ctx.fillRect(x, y, cell, cell);
      }
    }
    ctx.fillStyle = '#ff0000'; ctx.fillRect(0, h - 40, w / 3, 40);
    ctx.fillStyle = '#00ff00'; ctx.fillRect(w / 3, h - 40, w / 3, 40);
    ctx.fillStyle = '#0000ff'; ctx.fillRect((w * 2) / 3, h - 40, w / 3, 40);
    return;
  }
  if (pattern === 'grid') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    for (let p = 0; p <= w; p += 24) {
      ctx.beginPath(); ctx.moveTo(p + 0.5, 0); ctx.lineTo(p + 0.5, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p + 0.5); ctx.lineTo(w, p + 0.5); ctx.stroke();
    }
    ctx.strokeStyle = '#3dd6e8';
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    return;
  }
  if (pattern === 'center') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3dd6e8';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    ctx.strokeStyle = '#70d9e8';
    ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 30, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 75, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(w / 2 - 2, h / 2 - 2, 4, 4);
  }
}

function renderDisplaySettingsView(status) {
  if (!status || !dispModeGroup) return;
  const on = Boolean(status.displayOn);
  if (dispWakeBtn) dispWakeBtn.hidden = on;
  if (dispWakeBtnAdv) dispWakeBtnAdv.hidden = on;

  const range = status.supportedFpsRange || { min: 10, max: 40 };
  dispCustomFpsInput.min = range.min;
  dispCustomFpsInput.max = range.max;
  if (!dispCustomFpsInput.dataset.dragging) {
    dispCustomFpsInput.value = status.targetFps;
    dispCustomFpsVal.textContent = `${status.targetFps} FPS`;
  }

  dispModeGroup.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.dmode === status.performanceMode);
  });

  const isVideo = status.activeMediaKind === 'video' && Boolean(status.activeMediaId);
  const srcFps = isVideo ? (status.activeMediaFps || 20) : null;
  const effectiveRender = isVideo ? Math.min(srcFps, status.targetFps) : status.targetFps;
  dispSourceFps.textContent = isVideo ? `${srcFps} FPS` : (status.activeMediaKind === 'image' ? 'Static' : status.activeMediaKind === 'aquarium' ? 'Procedural' : 'N/A');
  dispTargetFps.textContent = `${status.targetFps} FPS`;
  dispActualFps.textContent = !on
    ? '0.0 (Off)'
    : (status.simulation ? `${Number(effectiveRender).toFixed(1)} (SIM)` : (status.actualFps != null ? `${status.actualFps}` : 'Chưa đo'));

  const pat = status.lcdTestPattern || null;
  dispTestExitBtn.hidden = !pat;
  dispLcdTestHint.hidden = Boolean(pat);
  dispTestGroup.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.ltest === pat);
  });
  const patKey = String(pat || '');
  if (dispLcdTestCanvas.dataset.lastPat !== patKey) {
    dispLcdTestCanvas.dataset.lastPat = patKey;
    if (pat) {
      drawLcdTestPattern(dispLcdTestCanvas, pat);
    } else {
      const ctx = dispLcdTestCanvas.getContext('2d');
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, dispLcdTestCanvas.width, dispLcdTestCanvas.height);
    }
  }
}

async function wakeDisplayViaAp() {
  try {
    await HoloCubeAdapter.setDisplay(true);
    await refreshStatus();
    showToast('Đã bật lại màn hình qua Web AP.');
  } catch (err) {
    showToast(err?.message || 'Không thể bật màn hình.');
  }
}

if (dispWakeBtn) dispWakeBtn.addEventListener('click', wakeDisplayViaAp);
if (dispWakeBtnAdv) dispWakeBtnAdv.addEventListener('click', wakeDisplayViaAp);

dispModeGroup.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-dmode]');
  if (!btn) return;
  try {
    await HoloCubeAdapter.setPerformanceMode(btn.dataset.dmode);
    await refreshStatus();
  } catch (err) {
    showToast(err?.message || 'Không thể đổi chế độ FPS.');
  }
});

dispCustomFpsInput.addEventListener('input', (event) => {
  dispCustomFpsVal.textContent = `${event.target.value} FPS`;
});
// Keep status polls from moving the thumb under the user's finger.
dispCustomFpsInput.addEventListener('pointerdown', () => {
  dispCustomFpsInput.dataset.dragging = '1';
  const release = () => {
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    delete dispCustomFpsInput.dataset.dragging;
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
});
dispCustomFpsInput.addEventListener('change', async (event) => {
  try {
    await HoloCubeAdapter.setFps(event.target.value);
    await refreshStatus();
  } catch (err) {
    showToast(err?.message || 'Không thể đặt FPS tùy chỉnh.');
  }
});

dispTestGroup.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-ltest]');
  if (!btn) return;
  try {
    await HoloCubeAdapter.setLcdTest(btn.dataset.ltest);
    await refreshStatus();
    showToast(`Đang chạy mẫu kiểm tra LCD: ${btn.textContent}.`);
  } catch (err) {
    showToast(err?.message || 'Không thể bật mẫu LCD Test.');
  }
});

dispTestExitBtn.addEventListener('click', async () => {
  try {
    await HoloCubeAdapter.setLcdTest(null);
    await refreshStatus();
    showToast('Đã thoát LCD Test và khôi phục nội dung đang phát.');
  } catch (err) {
    showToast(err?.message || 'Không thể thoát LCD Test.');
  }
});

dispResetBtn.addEventListener('click', async () => {
  try {
    await HoloCubeAdapter.resetDisplaySettings();
    await refreshStatus();
    showToast('Đã khôi phục cài đặt màn hình mặc định.');
  } catch (err) {
    showToast(err?.message || 'Không thể khôi phục mặc định.');
  }
});

// Start REST telemetry after the Dashboard, Studio and Network views are initialized.
void refreshStatus().then((status) => {
  if (status && !mediaView.hidden) void refreshMediaLibrary();
});
