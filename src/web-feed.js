export const submissionUrl = 'https://script.google.com/macros/s/AKfycbyy-PdDQn2JNtcLR6ozEJ9xhTyB4lkHgc8TCDh7kNGC5BUuPnuwVOpXR7ARjcVO68CL/exec';

async function readExhibit(params) {
  const url = new URL(submissionUrl);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {
    credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw Error('展示データを取得できませんでした。');
  const data = await response.json();
  if (data.error) throw Error('展示データを取得できませんでした。');
  return data;
}

export function watchExhibit(onUpdate) {
  let version = '';
  let timer;
  let running = false;
  let failures = 0;
  async function poll() {
    clearTimeout(timer);
    if (running || document.hidden) return;
    running = true;
    try {
      const data = await readExhibit({exhibit:'feed', version});
      if (typeof data.version !== 'string' || (!data.unchanged && !Array.isArray(data.works))) {
        throw Error('展示データの形式が無効です。');
      }
      onUpdate(data);
      version = data.version;
      failures = 0;
    } catch {
      failures++;
    } finally {
      running = false;
      if (!document.hidden) timer = setTimeout(poll, failures ? Math.min(30000, 5000 * 2 ** failures) : 5000);
    }
  }
  document.addEventListener('visibilitychange', poll);
  void poll();
}

export async function webPhoto(id, thumb = false) {
  const data = await readExhibit({exhibit:'photo', id, thumb:thumb ? '1' : '0'});
  if (typeof data.image !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.image)) {
    throw Error('写真を取得できませんでした。');
  }
  return 'data:image/jpeg;base64,' + data.image;
}

export function createWebProjectionFeed(onEvent, onIntake) {
  let works = [];
  let ready;
  let active;
  let loading = false;
  const played = new Map();
  const retryAfter = new Map();
  async function prepare() {
    if (ready || loading) return;
    const now = Date.now();
    const row = works.filter(work => work.id !== active && (retryAfter.get(work.id) || 0) <= now)
      .sort((a,b) => (played.get(a.id) || 0) - (played.get(b.id) || 0))[0];
    if (!row) return;
    loading = true;
    try {
      let source = null;
      let ratio = 1;
      if (row.has_image) {
        source = await webPhoto(row.id);
        const image = new Image();
        image.src = source;
        await image.decode();
        ratio = image.naturalWidth / image.naturalHeight;
      }
      if (works.some(work => work.id === row.id)) {
        ready = {...row, source, ratio, played:played.get(row.id) || 0};
        retryAfter.delete(row.id);
      }
    } catch {
      retryAfter.set(row.id, Date.now() + 30000);
    } finally {
      loading = false;
    }
  }
  watchExhibit(data => {
    if (!data.unchanged) works = data.works;
    const ids = new Set(works.map(row => row.id));
    const invalid = active && !ids.has(active) ? [active] : [];
    if (ready && (!ids.has(ready.id) || (ready.played &&
        works.some(row => row.id !== active && !played.has(row.id) && !retryAfter.has(row.id))))) ready = null;
    onEvent({hidden:data.hidden || [], paused:false}, invalid);
    onIntake(data.intake === '受付中');
    void prepare();
  });
  return {
    peek:() => ready,
    busy:() => Boolean(active),
    take:() => {
      const row = ready;
      if (!row) return null;
      ready = null;
      active = row.id;
      played.set(row.id, Date.now());
      void prepare();
      return row;
    },
    releaseActive:row => {
      if (active === row.id) active = null;
    }
  };
}
