const NAMES = ['amp', 'dur', 'delay', 'tstop', 'celsius'];

const form = document.getElementById('sim-form');
const status = document.getElementById('status');
let worker, data, params;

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
  say('Идёт расчёт…');
  try {
    worker = new Worker('js/worker.js');
  } catch (err) {
    say('Воркер не создан: откройте страницу через сервер (Live Server, GitHub Pages). ' + err.message, 'error');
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
    text += 'Спайк дошёл до конца аксона в t = ' + num(data.reach) + ' мс.';
    say(text, 'success');
  }
}

//Передача на чтение
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const p = readForm();
  if (p) run(p);
});

const first = readForm();
if (first) run(first);