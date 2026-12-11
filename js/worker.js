//Задача параметров нейрону
const PARTS = [ // Число сегментов, длина (мкм), диаметр (мкм), есть ли каналы
  { n: 5, L: 200, d: 2, hh: false }, // дендрит
  { n: 1, L: 20, d: 20, hh: true }, // сома
  { n: 20, L: 1600, d: 1, hh: true } // аксон
];
const SOMA = 5, END = 25; // Номер сомы и последнего сегмента аксона
const GNA = 0.12, GK = 0.036, GL = 0.0003; // Максимальные проводимости, См/см^2
const ENA = 50, EK = -77, EL = -54.3, EREST = -65; // Потенциалы равновесия, мВ
const RA = 35.4, CM = 1; // Сопротивление цитоплазмы (Ом*см), ёмкость мембраны (мкФ/см^2)
const DT = 0.005, EVERY = 50; //Шаг расчёта, записи (0,25 мс)
const TAU = 2; // Время спада проводимости синапса, мс

//Геометрия отдельного сегмента
const seg = []; 
for (const part of PARTS) {
  for (let k = 0; k < part.n; k++) {
    const L = part.L / part.n * 1e-4, d = part.d * 1e-4;     // см
    seg.push({
      hh: part.hh,
      area: Math.PI * d * L,
      C: CM * Math.PI * d * L * 1000,
      R: RA * L / (Math.PI * (d / 2) * (d / 2))
    });
  }
}
const gax = []; // Проводимость между соседними сегментами, мкСм
for (let i = 0; i < seg.length - 1; i++) gax.push(1e6 / ((seg[i].R + seg[i + 1].R) / 2));

//Каналы hh
function rates(v) {                     
  let x = v + 40, y = v + 55;
  if (x == 0) x = 1e-6;                 
  if (y == 0) y = 1e-6;
  return {
    am: 0.1 * x / (1 - Math.exp(-x / 10)), bm: 4 * Math.exp(-(v + 65) / 18),
    ah: 0.07 * Math.exp(-(v + 65) / 20), bh: 1 / (1 + Math.exp(-(v + 35) / 10)),
    an: 0.01 * y / (1 - Math.exp(-y / 10)), bn: 0.125 * Math.exp(-(v + 65) / 80)
  };
}

function makeNeuron() {                
  const r = rates(-65);
  return {
    V: seg.map(() => -65),
    m: seg.map(() => r.am / (r.am + r.bm)),
    h: seg.map(() => r.ah / (r.ah + r.bh)),
    n: seg.map(() => r.an / (r.an + r.bn))
  };
}

//Расчёт на один шаг (0,005 мс) методом Эйлера (незначительно снижена точность в сравнении с NEURON, но легче считать)
function step(nr, q, iinj, gsyn) {
  const newV = [];
  for (let i = 0; i < seg.length; i++) {
    const v = nr.V[i], s = seg[i];
    let current; // нА
    if (s.hh) {
      const r = rates(v);
      nr.m[i] += DT * q * (r.am * (1 - nr.m[i]) - r.bm * nr.m[i]);
      nr.h[i] += DT * q * (r.ah * (1 - nr.h[i]) - r.bh * nr.h[i]);
      nr.n[i] += DT * q * (r.an * (1 - nr.n[i]) - r.bn * nr.n[i]);
      const gna = GNA * Math.pow(nr.m[i], 3) * nr.h[i] * s.area * 1e6;   // мкСм
      const gk = GK * Math.pow(nr.n[i], 4) * s.area * 1e6;
      current = gna * (v - ENA) + gk * (v - EK) + GL * s.area * 1e6 * (v - EL);
    } else {
      current = GL * s.area * 1e6 * (v - EREST);
    }
    if (i == 0) current += gsyn * (v - 0); // Синапс на конце дендрита, потенциал равновесия 0 мВ
    if (i == SOMA) current -= iinj; // стимул вливается в сому
    if (i > 0) current += gax[i - 1] * (v - nr.V[i - 1]);
    if (i < seg.length - 1) current += gax[i] * (v - nr.V[i + 1]);
    newV.push(v - DT * current / s.C);
  }
  nr.V = newV;
}

//Синапс
function makeSynapse() { return { g: 0, x: 1, last: 0, queue: [], events: [], amps: [] }; }

//Задаём синапсу депрессию
function release(syn, t, weight, p) {
  syn.x = 1 - (1 - syn.x) * Math.exp(-(t - syn.last) / p.trec); // Восстановление ресурсов
  syn.last = t;
  const amp = weight * syn.x;
  syn.x -= p.use * syn.x; //Трата ресурсов
  syn.g += amp / 1000; //нСм в мкСм
  syn.events.push(t);
  syn.amps.push(amp);
}

//Весь расчёт
function simulate(p) {
  const q = Math.pow(3, (p.celsius - 6.3) / 10);   // Q10 = 3, при 6,3 градусах Цельсия q = 1 (как в NEURON)
  const A = makeNeuron(), B = makeNeuron();
  const ab = makeSynapse(); // Синапс A -> B
  const ba = makeSynapse();
  const decay = Math.exp(-DT / TAU);
  const out = { soma: SOMA, dt: DT * EVERY, a: [A.V], b: [B.V], g: [0], g2: [0] };
  const steps = Math.round(p.tstop / DT);

  for (let s = 1; s <= steps; s++) {
    const t = s * DT;
    if (ab.queue.length > 0 && ab.queue[0] <= t) { ab.queue.shift(); release(ab, t, p.weight, p); }
    if (ba.queue.length > 0 && ba.queue[0] <= t) { ba.queue.shift(); release(ba, t, p.echo, p); }

    const prevA = A.V[END], prevB = B.V[END];
    step(A, q, t > p.delay && t <= p.delay + p.dur ? p.amp : 0, ba.g);
    step(B, q, 0, ab.g);
    ab.g *= decay;
    ba.g *= decay;

    if (prevA < 0 && A.V[END] >= 0) ab.queue.push(t + p.syndelay); // Спайк дошёл до конца аксона
    if (p.echo > 0 && prevB < 0 && B.V[END] >= 0) ba.queue.push(t + p.syndelay);
    if (s % EVERY == 0) {
      out.a.push(A.V); out.b.push(B.V);
      out.g.push(ab.g * 1000); out.g2.push(ba.g * 1000);
    }
  }
  if (isNaN(A.V[0])) throw new Error('расчёт разошёлся (не число)');
  out.events = ab.events; out.amps = ab.amps;
  out.events2 = ba.events; out.amps2 = ba.amps;
  return out;
}

if (typeof WorkerGlobalScope !== 'undefined') {
  onmessage = (e) => {
    try {
      postMessage(simulate(e.data));
    } catch (err) {
      postMessage({ error: err.message });
    }
  };
} else if (typeof module !== 'undefined') {
  module.exports = { simulate };
}