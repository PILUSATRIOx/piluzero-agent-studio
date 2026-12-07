"use strict";

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const COLORS = {
  paper: "#F4ECE0",
  ink: "#1B130C",
  rust: "#B04125",
  gold: "#D49B2A"
};

let width = 0;
let height = 0;
let dpr = 1;
let center = { x: 0, y: 0 };
let dialRadius = 100;
let needleAngle = -Math.PI / 2;
let state = "start";
let score = 0;
let bestScore = Number(localStorage.getItem("dialDefenderBest") || 0);
let lives = 3;
let combo = 0;
let autopilot = false;
let sparks = [];
let particles = [];
let spawnTimer = 0;
let elapsed = 0;
let shake = 0;
let lastTime = 0;
const held = new Set();

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  center = { x: width / 2, y: height / 2 };
  dialRadius = Math.max(72, Math.min(width, height) * 0.125);
}

function resetGame() {
  score = 0;
  lives = 3;
  combo = 0;
  sparks = [];
  particles = [];
  spawnTimer = 0.55;
  elapsed = 0;
  shake = 0;
  needleAngle = -Math.PI / 2;
  state = "playing";
}

function spawnSpark() {
  const edge = Math.floor(Math.random() * 4);
  const margin = 30;
  let x;
  let y;
  if (edge === 0) { x = Math.random() * width; y = -margin; }
  if (edge === 1) { x = width + margin; y = Math.random() * height; }
  if (edge === 2) { x = Math.random() * width; y = height + margin; }
  if (edge === 3) { x = -margin; y = Math.random() * height; }

  const targetAngle = Math.atan2(center.y - y, center.x - x) + (Math.random() - 0.5) * 0.22;
  const speed = 92 + elapsed * 3.5 + Math.random() * 42;
  sparks.push({
    x, y,
    vx: Math.cos(targetAngle) * speed,
    vy: Math.sin(targetAngle) * speed,
    radius: 5 + Math.random() * 2,
    rotation: Math.random() * Math.PI * 2
  });
}

function burst(x, y, count, color, power) {
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = power * (0.35 + Math.random() * 0.75);
    particles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.32 + Math.random() * 0.38,
      maxLife: 0.7,
      size: 1.5 + Math.random() * 2.5,
      color
    });
  }
}

function pointToSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return Math.hypot(px - cx, py - cy);
}

function nearestSparkAngle() {
  let nearest = null;
  let distance = Infinity;
  for (const spark of sparks) {
    const d = Math.hypot(spark.x - center.x, spark.y - center.y);
    if (d < distance) {
      distance = d;
      nearest = spark;
    }
  }
  return nearest ? Math.atan2(nearest.y - center.y, nearest.x - center.x) : null;
}

function angleDelta(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function update(dt) {
  if (state !== "playing") {
    updateParticles(dt);
    return;
  }

  elapsed += dt;
  const turnSpeed = 3.5;
  if (autopilot && sparks.length) {
    const target = nearestSparkAngle();
    const delta = angleDelta(needleAngle, target);
    needleAngle += Math.sign(delta) * Math.min(Math.abs(delta), turnSpeed * 1.18 * dt);
  } else {
    if (held.has("ArrowLeft")) needleAngle -= turnSpeed * dt;
    if (held.has("ArrowRight")) needleAngle += turnSpeed * dt;
  }

  spawnTimer -= dt;
  const interval = Math.max(0.24, 0.95 - elapsed * 0.012);
  if (spawnTimer <= 0) {
    spawnSpark();
    spawnTimer += interval;
  }

  const tipX = center.x + Math.cos(needleAngle) * (dialRadius + 52);
  const tipY = center.y + Math.sin(needleAngle) * (dialRadius + 52);

  for (let i = sparks.length - 1; i >= 0; i -= 1) {
    const spark = sparks[i];
    spark.x += spark.vx * dt;
    spark.y += spark.vy * dt;
    spark.rotation += dt * 7;

    const needleHit = pointToSegmentDistance(spark.x, spark.y, center.x, center.y, tipX, tipY) < spark.radius + 5;
    if (needleHit) {
      combo += 1;
      const gained = 1 + Math.floor(combo / 5);
      score += gained;
      bestScore = Math.max(bestScore, score);
      localStorage.setItem("dialDefenderBest", String(bestScore));
      burst(spark.x, spark.y, 14, COLORS.gold, 125);
      sparks.splice(i, 1);
      continue;
    }

    if (Math.hypot(spark.x - center.x, spark.y - center.y) < dialRadius * 0.72) {
      lives -= 1;
      combo = 0;
      shake = 0.24;
      burst(spark.x, spark.y, 18, COLORS.rust, 170);
      sparks.splice(i, 1);
      if (lives <= 0) state = "gameover";
    }
  }

  updateParticles(dt);
  shake = Math.max(0, shake - dt);
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const p = particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.97;
    p.vy *= 0.97;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
}

function drawText(text, x, y, size, align = "center", color = COLORS.ink) {
  ctx.fillStyle = color;
  ctx.font = `700 ${size}px "Trebuchet MS", "Segoe UI", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

function drawDial() {
  ctx.save();
  ctx.translate(center.x, center.y);

  ctx.fillStyle = COLORS.paper;
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, dialRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
    const outer = dialRadius - 9;
    const inner = outer - (i % 6 === 0 ? 14 : 8);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = i % 6 === 0 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
    ctx.stroke();
  }

  ctx.rotate(needleAngle);
  ctx.strokeStyle = COLORS.rust;
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-16, 0);
  ctx.lineTo(dialRadius + 51, 0);
  ctx.stroke();

  ctx.fillStyle = COLORS.ink;
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.rust;
  ctx.beginPath();
  ctx.arc(0, 0, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSpark(spark) {
  ctx.save();
  ctx.translate(spark.x, spark.y);
  ctx.rotate(spark.rotation);
  ctx.fillStyle = COLORS.gold;
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const r = i % 2 === 0 ? spark.radius + 3 : spark.radius * 0.52;
    const a = (i / 8) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawHud() {
  drawText(`SCORE ${score}`, 32, 40, 18, "left");
  drawText(`BEST ${bestScore}`, width - 32, 40, 18, "right");

  ctx.textAlign = "center";
  for (let i = 0; i < 3; i += 1) {
    ctx.fillStyle = i < lives ? COLORS.rust : "rgba(27, 19, 12, 0.16)";
    ctx.beginPath();
    ctx.arc(width / 2 + (i - 1) * 20, 40, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  if (combo > 1) drawText(`COMBO ×${combo}`, width / 2, height - 42, 16, "center", COLORS.rust);
  drawText(`A: AUTOPILOT ${autopilot ? "ON" : "OFF"}`, width - 32, height - 30, 13, "right", autopilot ? COLORS.rust : COLORS.ink);
}

function drawOverlay(title, subtitle, extra) {
  ctx.fillStyle = "rgba(244, 236, 224, 0.83)";
  ctx.fillRect(0, 0, width, height);
  drawText("DIAL DEFENDER", width / 2, height / 2 - 64, 38);
  drawText(title, width / 2, height / 2 - 4, 22, "center", COLORS.rust);
  drawText(subtitle, width / 2, height / 2 + 39, 17);
  if (extra) drawText(extra, width / 2, height / 2 + 75, 14);
}

function render() {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  if (shake > 0) {
    const magnitude = shake * 18;
    ctx.translate((Math.random() - 0.5) * magnitude, (Math.random() - 0.5) * magnitude);
  }

  for (const spark of sparks) drawSpark(spark);
  drawDial();

  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  if (state === "playing") drawHud();
  if (state === "start") drawOverlay("PRESS SPACE TO START", "Turn with Left / Right arrows", "Press A to toggle autopilot");
  if (state === "gameover") drawOverlay("GAME OVER", "Press Space to play again", `Final score: ${score}   Best: ${bestScore}`);
}

function frame(time) {
  const dt = Math.min(0.04, (time - lastTime) / 1000 || 0);
  lastTime = time;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

window.addEventListener("resize", resize);
window.addEventListener("keydown", (event) => {
  if (["ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
  if (event.code === "ArrowLeft" || event.code === "ArrowRight") held.add(event.code);
  if (event.code === "KeyA" && !event.repeat) autopilot = !autopilot;
  if (event.code === "Space" && !event.repeat && state !== "playing") resetGame();
});
window.addEventListener("keyup", (event) => held.delete(event.code));
window.addEventListener("blur", () => held.clear());

resize();
canvas.focus();
requestAnimationFrame(frame);