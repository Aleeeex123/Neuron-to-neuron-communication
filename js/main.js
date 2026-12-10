const NAMES = ['amp', 'dur', 'delay', 'tstop', 'celsius'];
const SPEED = 15; // Скорость анимации, мс модели в секунду
const V_MIN = -75, V_MAX = 40; // Диапазон потенциала на рисунках, мВ

const form = document.getElementById('sim-form');
const status = document.getElementById('status');
const playBtn = document.getElementById('play');
const morph = document.getElementById('morph').getContext('2d');
const trace = document.getElementById('trace').getContext('2d');
let worker, data, params, t = 0, playing = false, last = 0, raf = 0;

const num = (x) => String(+x.toFixed(2)).replace('.', ',');

function say(text, kind) {
  status.textContent = text;
  status.className = kind || '';
}

// Чтение полей
function readForm() {
  const p = {};
  for (const name of NAMES) {
    const input = form.elements[name];
    const v = parseFloat(input.value);
    if (isNaN(v) || v < Number(input.min) || v > Number(input.max)) {
      say('Проверьте поле "' + input.parentNode.textContent.trim() + '": нужно число от ' + input.min + ' до ' + input.max + '.', 'error');
      return null;
    }
    p[name] = v;
  }
  return p;
}

//Передача воркеру
function run(p) {
  if (worker) worker.terminate();
  stop();
  say('Идёт расчёт…');
  try {
    worker = new Worker('js/worker.js');
  } catch (err) {
    say('Воркер не создан ' + err.message, 'error');
    return;
  }
  params = p;
  const start = Date.now();
  worker.onmessage = (e) => {
    if (e.data.error) say('Ошибка расчёта: ' + e.data.error, 'error');
    else finish(e.data, Date.now() - start);
  };
  worker.onerror = () => say('Ошибка воркера', 'error');
  worker.postMessage(p);
}

//Спайк
function spikeTimes(rows) {
  const times = [];
  let inSpike = false;
  rows.forEach((v, f) => {
    if (v > 0 && !inSpike) { inSpike = true; times.push(f * data.dt); }
    if (v < -20) inSpike = false;
  });
  return times;
}

//Вывод результата
function finish(result, ms) {
  data = result;
  const soma = data.a.map((row) => row[data.soma]);
  const spikes = spikeTimes(soma);
  let text = 'Расчёт завершён за ' + ms + ' мс. Спайков сомы: ' + spikes.length + '. ';
  if (spikes.length == 0) {
    text += 'Стимул слабый: сома поднялась только до ' + num(Math.max(...soma)) + ' мВ. Увеличьте ток (сейчас ' + num(params.amp) + ' нА) или длительность.';
    say(text);
  } else if (data.reach === null) {
    text += 'Спайк не дошёл до конца аксона: увеличьте время расчёта.';
    say(text);
  } else {
    text += 'Спайк дошёл до конца аксона за t = ' + num(data.reach) + ' мс.';
    say(text, 'success');
  }
  t = 0;
  start();
}

//Анимация
function start() {
  if (!data) return;
  if (t >= params.tstop) t = 0;
  playing = true;
  playBtn.textContent = 'Пауза';
  last = Date.now();
  raf = requestAnimationFrame(tick);
}

function stop() {
  playing = false;
  playBtn.textContent = 'Пуск';
  cancelAnimationFrame(raf);
}

function tick() {
  const now = Date.now();
  t = Math.min(params.tstop, t + (now - last) / 1000 * SPEED); // Сколько мс модели прошло за кадр
  last = now;
  render();
  if (t >= params.tstop) stop();
  else raf = requestAnimationFrame(tick);
}

function render() {
  document.getElementById('clock').textContent = 't = ' + num(t) + ' мс';
  if (!data) return;
  drawMorph(Math.min(Math.floor(t / data.dt), data.a.length - 1));
  drawTrace();
}

//Холст
function color(v) { // Покой - синий, спайк - красный
  const x = Math.min(1, Math.max(0, (v - V_MIN) / (V_MAX - V_MIN)));
  return 'rgb(' + Math.round(255 * x) + ', 0, ' + Math.round(255 * (1 - x)) + ')';
}

function line(g, x1, y1, x2, y2) {
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke();
}

//Визуализация нейрона
function drawNeuron(v, y, name) {
  const N = v.length;
  const px = (i) => 40 + 720 * i / (N - 1);
  morph.lineWidth = 4;
  for (let i = 0; i < N - 1; i++) {
    morph.strokeStyle = color(v[i]);
    line(morph, px(i), y, px(i + 1), y);
  }
  morph.beginPath();
  morph.arc(px(data.soma), y, 10, 0, 2 * Math.PI);
  morph.fillStyle = color(v[data.soma]);
  morph.fill();
  morph.fillStyle = 'black';
  morph.fillText(name, px(data.soma) - 12, y - 18);
}

function drawMorph(f) {
  morph.clearRect(0, 0, 800, 300);
  morph.font = '13px sans-serif';
  drawNeuron(data.a[f], 150, 'soma');
  morph.fillText('Цвет - потенциал: от -75 мВ (синий) до 40 мВ (красный)', 200, 290);
}

// График потенциалы сомы от времени
function drawTrace() {
  const T = params.tstop;
  const X = (ms) => 50 + ms / T * 730;
  const Y = (v) => 20 + (V_MAX - v) / (V_MAX - V_MIN) * 250;
  trace.clearRect(0, 0, 800, 300);
  trace.font = '13px sans-serif';
  trace.strokeStyle = 'black';
  trace.fillStyle = 'black';
  trace.lineWidth = 1;
  line(trace, 50, 20, 50, 270); // Оси
  line(trace, 50, 270, 780, 270);
  for (let v = -60; v <= 40; v += 20) {
    line(trace, 45, Y(v), 50, Y(v));
    trace.fillText(v, 18, Y(v) + 4);
  }
  for (let k = 0; k <= 5; k++) {
    line(trace, X(T * k / 5), 270, X(T * k / 5), 275);
    trace.fillText(num(T * k / 5), X(T * k / 5) - 8, 290);
  }
  trace.fillText('мВ', 6, 12);
  trace.fillText('мс', 783, 274);
  trace.strokeStyle = 'red';
  trace.fillStyle = 'red';
  trace.fillText('soma', 70, 12);
  trace.beginPath();
  data.a.forEach((row, f) => {
    if (f == 0) trace.moveTo(X(0), Y(row[data.soma]));
    else trace.lineTo(X(f * data.dt), Y(row[data.soma]));
  });
  trace.stroke();
  trace.strokeStyle = 'gray'; 
  line(trace, X(t), 20, X(t), 270);
}

//Кнопки
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const p = readForm();
  if (p) run(p);
});
playBtn.addEventListener('click', () => (playing ? stop() : start()));
document.getElementById('rewind').addEventListener('click', () => { stop(); t = 0; render(); });

const first = readForm();
if (first) run(first);