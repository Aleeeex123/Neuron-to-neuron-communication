const NAMES = ['amp', 'dur', 'delay', 'weight', 'syndelay', 'echo', 'use', 'trec', 'tstop', 'celsius'];
const SPEED = 15; // Скорость анимации, мс модели в секунду
const V_MIN = -75, V_MAX = 40; // Диапазон потенциала на рисунках, мВ

const form = document.getElementById('sim-form');
const status = document.getElementById('status');
const playBtn = document.getElementById('play');
const morph = document.getElementById('morph').getContext('2d');
const trace = document.getElementById('trace').getContext('2d');
let worker, data, params, t = 0, playing = false, last = 0, raf = 0;

const num = (x) => String(+x.toFixed(2)).replace('.', ',');
const peak = (rows, i) => Math.max(...rows.map((row) => row[i])); // Максимум потенциала сегмента i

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

function fillForm(p) {
  for (const name of NAMES) form.elements[name].value = p[name];
}

//Передача воркеру
function run(p) {
  if (worker) worker.terminate();
  stop();
  say('Идёт расчёт…');
  try {
    worker = new Worker('js/worker.js');
  } catch (err) {
    say('Воркер не создан. ' + err.message, 'error');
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

//Почему сигнал не дошёл
function explain(a, b) {
  const p = params;
  if (a.length == 0) {
    if (p.amp == 0) return 'Ток равен 0: нейрон A не стимулируется.';
    if (p.delay >= p.tstop) return 'Стимул начинается в t = ' + num(p.delay) + ' мс, а расчёт заканчивается в ' + num(p.tstop) + ' мс.';
    if (p.celsius > 30) return 'Температура ' + num(p.celsius) + ' градусов слишком высокая: каналы работают слишком быстро и спайк гаснет.';
    if (p.dur < 0.3) return 'Стимул слишком короткий (' + num(p.dur) + ' мс): мембрана не успевает зарядиться. Увеличьте длительность или ток.';
    return 'Стимул слабый: сома A поднялась только до ' + num(peak(data.a, data.soma)) + ' мВ. Увеличьте ток (сейчас ' + num(p.amp) + ' нА) или длительность.';
  }
  if (data.events.length == 0) return 'Спайк A не дошёл до синапса: увеличьте время расчёта (сейчас ' + num(p.tstop) + ' мс).';
  if (b.length == 0) {
    if (p.weight == 0) return 'Вес синапса равен 0: сигнал не передаётся.';
    if (p.tstop - data.events[0] < 5) return 'Синапс сработал в t = ' + num(data.events[0]) + ' мс, B не успел ответить. Увеличьте время расчёта.';
    return 'Синапс сработал, но B поднялся только до ' + num(peak(data.b, data.soma)) + ' мВ. Увеличьте вес синапса (сейчас ' + num(p.weight) + ' нСм).';
  }
  return '';
}

//Итог цикла
function echoText(a) {
  const p = params, n = a.length - 1;
  if (n > 0) {
    const lastSpike = a[n], period = (lastSpike - a[0]) / n;
    if (p.tstop - lastSpike > 2.5 * period) {
      return ' Эхо затухло через ' + n + ' кр. (период около ' + num(period) + ' мс): синапс истощился, вес упал с ' +
        num(p.weight) + ' до ' + num(data.amps[data.amps.length - 1]) + ' нСм - ниже порога.';
    }
    return ' Эхо идёт до конца расчёта: ' + n + ' кр., период около ' + num(period) + ' мс.' +
      (p.use == 0 ? ' Депрессии нет (U = 0), поэтому эхо не затухает.' : ' Увеличьте время - эхо может затухнуть.');
  }
  if (data.events2.length == 0) return ' Эхо не успело: обратный синапс не сработал до конца расчёта. Увеличьте время.';
  const t0 = data.events2[0];
  if (p.tstop - t0 < 5) return ' Обратный синапс сработал в t = ' + num(t0) + ' мс, A не успел ответить. Увеличьте время.';
  const v = Math.max(...data.a.slice(Math.floor(t0 / data.dt)).map((row) => row[data.soma]));
  return ' Эхо не получилось: после обратного синапса A поднялся только до ' + num(v) + ' мВ. Увеличьте вес обратной связи (сейчас ' + num(p.echo) + ' нСм).';
}

//Вывод результата
function finish(result, ms) {
  data = result;
  const a = spikeTimes(data.a.map((row) => row[data.soma]));
  const b = spikeTimes(data.b.map((row) => row[data.soma]));
  let text = 'Расчёт завершён за ' + ms + ' мс. Спайков: A - ' + a.length + ', B - ' + b.length + '. ';
  const problem = explain(a, b);
  if (problem) {
    text += problem;
  } else {
    text += 'Задержка B после A: ' + num(b[0] - a[0]) + ' мс.';
    if (params.echo > 0) text += echoText(a);
  }
  say(text, problem ? '' : 'success');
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

// Визуализация нейрона
function drawNeuron(v, y, mirror, name) {
  const N = v.length;
  const px = (i) => mirror ? 800 - (40 + 720 * i / (N - 1)) : 40 + 720 * i / (N - 1);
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

function drawSynapse(x, g, label) {
  morph.strokeStyle = 'gray';
  morph.lineWidth = 1;
  line(morph, x, 80, x, 220);
  morph.fillStyle = g > 1 ? 'orange' : 'white'; // Оранжевый, пока проводимость больше 1 нСм
  morph.fillRect(x - 5, 145, 10, 10);
  morph.strokeStyle = 'black';
  morph.strokeRect(x - 5, 145, 10, 10);
  morph.fillStyle = 'black';
  morph.fillText(label, x > 400 ? x - 55 : x + 10, 154);
}

function drawMorph(f) {
  morph.clearRect(0, 0, 800, 300);
  morph.font = '13px sans-serif';
  drawSynapse(760, data.g[f], 'A -> B');
  if (params.echo > 0) drawSynapse(40, data.g2[f], 'B -> A');
  drawNeuron(data.a[f], 80, false, 'A.soma');
  drawNeuron(data.b[f], 220, true, 'B.soma');
  morph.fillText('Цвет - потенциал: от -75 мВ (синий) до 40 мВ (красный)', 200, 290);
}


// График потенциалы сом от времени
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
  [[data.a, 'red', 'A.soma'], [data.b, 'blue', 'B.soma']].forEach(([rows, c, name], k) => {
    trace.strokeStyle = c;
    trace.fillStyle = c;
    trace.fillText(name, 70 + 90 * k, 12);
    trace.beginPath();
    rows.forEach((row, f) => {
      if (f == 0) trace.moveTo(X(0), Y(row[data.soma]));
      else trace.lineTo(X(f * data.dt), Y(row[data.soma]));
    });
    trace.stroke();
  });
  trace.strokeStyle = 'gray'; // Текущий момент
  line(trace, X(t), 20, X(t), 270);
}

//Записи
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const p = readForm();
  if (!p) return;
  history.pushState(p, '');
  run(p);
});

window.addEventListener('popstate', (e) => {
  if (e.state) {
    fillForm(e.state);
    run(e.state);
  }
});

//Кнопки
playBtn.addEventListener('click', () => (playing ? stop() : start()));
document.getElementById('rewind').addEventListener('click', () => { stop(); t = 0; render(); });
document.getElementById('back').addEventListener('click', () => history.back());
document.getElementById('forward').addEventListener('click', () => history.forward());

const first = readForm();
history.replaceState(first, '');
if (first) run(first);
