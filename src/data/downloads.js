// Everything the page downloads, counted by the byte, in the order it is needed: first the light copy of Downtown and the
// land under it, then the rest of the city, then the detailed Downtown. The sizes are written into the build (see
// vite.config.js) because the server compresses some files, so the size it announces is not the size that arrives.
const BYTES = typeof __BYTES__ === 'undefined' ? {} : __BYTES__;

/** @param {(stage: string, got: number, total: number) => void} onChange */
export function createDownloads(onChange) {
  const got = new Map(), stages = new Map();
  let shown = '';
  const size = (path) => BYTES[path] || 0;
  const sum = (stage) => {
    let a = 0, b = 0;
    for (const p of stages.get(stage) || []) { b += size(p); a += Math.min(got.get(p) || 0, size(p)); }
    return [a, b];
  };
  const tell = () => { if (shown) onChange(shown, ...sum(shown)); };
  const report = (path, bytes = size(path)) => { got.set(path, bytes); tell(); };

  async function once(path) {
    const res = await fetch(new URL(path, document.baseURI));
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
    const parts = [];
    let n = 0;
    for (const reader = res.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      report(path, (n += value.length));
    }
    return new Blob(parts);
  }

  return {
    report,
    /** Name the files of a stage. */
    plan(stage, paths) { stages.set(stage, paths); },
    /** Report this stage from now on; an empty name reports nothing. */
    show(stage) { shown = stage; tell(); },
    /** Fetch one file as a Blob, counting as it comes in. A dropped connection gets a second try. */
    async get(path) {
      try {
        return await once(path);
      } catch {
        report(path, 0);
        await new Promise((r) => setTimeout(r, 600));
        return once(path);
      }
    },
  };
}
