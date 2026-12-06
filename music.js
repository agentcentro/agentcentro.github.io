// Original ambient score. All sounds are synthesized locally.
const musicButton = document.querySelector('#ambient-music');
let musicContext;
let musicLoop;

function composeLoop(context) {
  const bar = 3.75;
  const chords = [
    [50, 57, 60, 64], [53, 57, 60, 67],
    [48, 55, 59, 64], [43, 55, 62, 65]
  ];
  const melody = [[76, 72], [69, 74], [71, 67], [74, 69]];
  const rate = 22050;
  const buffer = context.createBuffer(1, rate * bar * chords.length, rate);
  const samples = buffer.getChannelData(0);

  function tone(note, start, duration, volume, bell = false) {
    const omega = 2 * Math.PI * 440 * 2 ** ((note - 69) / 12);
    const offset = Math.round(start * rate);
    for (let i = 0; i < duration * rate; i++) {
      const t = i / rate;
      const phase = omega * t;
      const envelope = bell
        ? Math.min(1, t / 0.025) * Math.exp(-2 * t) * Math.min(1, (duration - t) / 0.2)
        : Math.sin(Math.PI * t / duration) ** 2;
      const sound = Math.sin(phase) + 0.2 * Math.sin(phase * (bell ? 3 : 1.002));
      samples[(offset + i) % samples.length] += sound * envelope * volume;
    }
  }

  chords.forEach((chord, i) => {
    chord.forEach(note => tone(note, i * bar, bar + 0.8, 0.045));
    melody[i].forEach((note, beat) => {
      const start = i * bar + 0.48 + beat * 1.87;
      tone(note, start, 2.4, 0.06, true);
      tone(note, start + 0.36, 2.4, 0.014, true);
    });
  });
  return buffer;
}

let musicEnabled = true;
let volume;

function startMusic() {
  if (!musicEnabled) return;
  try {
    musicContext ??= new AudioContext();
    if (!musicLoop) {
      volume = musicContext.createGain();
      volume.connect(musicContext.destination);
      const source = musicContext.createBufferSource();
      source.buffer = composeLoop(musicContext);
      source.loop = true;
      source.connect(volume);
      source.start();
      musicLoop = source;
    }
    if (musicContext.state !== 'running') musicContext.resume().catch(() => {});
  } catch {
    musicButton.disabled = true;
    musicButton.title = 'Music unavailable';
    musicButton.setAttribute('aria-pressed', 'false');
  }
}

musicButton.addEventListener('click', () => {
  musicEnabled = !musicEnabled;
  musicButton.setAttribute('aria-pressed', String(musicEnabled));
  musicButton.title = musicEnabled ? 'Mute music' : 'Unmute music';
  if (volume) volume.gain.setTargetAtTime(Number(musicEnabled), musicContext.currentTime, 0.015);
  if (musicEnabled) startMusic();
});

for (const event of ['click', 'keydown']) {
  document.addEventListener(event, interaction => {
    if (!musicButton.contains(interaction.target) && musicContext?.state !== 'running') startMusic();
  });
}
startMusic();
