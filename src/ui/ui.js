// Plain DOM overlay: loading screen, status line, loading bar, time slider, tour button, quality toggle, landmark chips.
// The OSM credit lives in index.html and is never hidden (not even by H, which hides everything else).

export function createUI({ onTime, onTour, onQuality, onLandmark }) {
  const $ = (id) => document.getElementById(id);
  const status = $('status'), cover = $('cover');
  const bars = { first: [$('cover-loading'), $('cover-bar')], later: [$('loading'), $('loading-bar')] };
  const mb = (bytes) => (bytes / 1e6).toFixed(1);
  let message = '';
  const slider = $('time'), tourButton = $('tour');
  const qualityButtons = [...document.querySelectorAll('#quality button')];

  slider.addEventListener('input', () => onTime(parseFloat(slider.value)));
  tourButton.addEventListener('click', () => onTour());
  for (const b of qualityButtons) b.addEventListener('click', () => onQuality(b.dataset.quality));
  for (const b of document.querySelectorAll('#chips button')) b.addEventListener('click', () => onLandmark(b.dataset.landmark));

  // H hides the overlay for recording. The OSM credit is not part of it and stays visible.
  let hidden = false;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyH' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
    hidden = !hidden;
    document.body.classList.toggle('hud-hidden', hidden);
  });

  return {
    /** Keys that must not skip the tour. */
    isHudKey(e) {
      return e.code === 'KeyH';
    },
    /** Elements that should not count as "the user touched the scene". */
    isControl(target) {
      return target instanceof Element && !!target.closest('#panel, #chips, #credit');
    },
    setStatus(text) {
      status.textContent = message = text;
    },
    /** @param {'first' | 'city' | 'detail' | 'done'} stage what is loading; bytes so far and in all */
    setProgress(stage, got = 1, total = 1) {
      if (stage === 'detail' && got >= total) stage = 'done';
      const [box, bar] = stage === 'first' ? bars.first : bars.later, f = total ? got / total : 0, pct = Math.floor(f * 100);
      bar.style.width = `${pct}%`;
      box.setAttribute('aria-valuenow', String(pct));
      box.classList.toggle('done', stage === 'done');
      const count = `${mb(got)} of ${mb(total)} MB`;
      if (stage === 'first') {
        cover.classList.toggle('waiting', got === 0 || got >= total); // nothing to count: the bar moves by itself
        $('cover-text').textContent = got === 0 ? 'Connecting…' : got >= total ? 'Building Downtown…' : `Loading Downtown, ${count}`;
      } else if (stage === 'city') status.textContent = got >= total ? 'Finishing the city…' : `Loading the rest of the city, ${count}`;
      else status.textContent = stage === 'detail' ? `${message}\nAdding fine detail to Downtown, ${count}` : message || status.textContent;
    },
    /** Take the loading screen away: there is something to see. */
    reveal() {
      cover.classList.add('gone');
      document.body.classList.remove('covered');
      cover.addEventListener('transitionend', () => cover.remove(), { once: true });
    },
    /** Keep the picture as it is now on top while the scene is worked on. Returns a function that fades it out and resolves when it has gone. */
    hold(canvas) {
      const still = document.createElement('canvas');
      still.className = 'still';
      still.width = canvas.width;
      still.height = canvas.height;
      still.getContext('2d').drawImage(canvas, 0, 0);
      canvas.after(still);
      return () => new Promise((resolve) => {
        requestAnimationFrame(() => { still.style.opacity = 0; });
        setTimeout(() => { still.remove(); resolve(); }, 650); // the transition in style.css, and a little
      });
    },
    setTime(t) {
      slider.value = String(t);
    },
    setTourPlaying(playing) {
      tourButton.textContent = playing ? 'Stop tour' : 'Play tour';
      tourButton.setAttribute('aria-pressed', String(playing));
    },
    setQuality(level) {
      for (const b of qualityButtons) b.setAttribute('aria-pressed', String(b.dataset.quality === level));
    },
  };
}
