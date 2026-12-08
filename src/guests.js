// One prefetched guest, one active guest, and one non-overlapping loopback poll.
export function createGuestFeed(onEvent) {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return null;
  let ready = null;
  let active = null;
  const receipts = new Set();
  let sendingReceipt = false;
  let failures = 0;
  let skip = null;

  async function request(path, options) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch(path, { cache:'no-store', signal:controller.signal, ...options });
      return { status: response.status, data: response.ok ? await response.json() : null };
    } finally {
      clearTimeout(timeout);
    }
  }

  function release() {
    if (ready?.source) URL.revokeObjectURL(ready.source);
    ready = null;
  }

  async function preview(row) {
    if (!row.has_image) return { ...row, source:null };
    const image = new Image();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),4500);
    let source;
    try {
      const response = await fetch('/api/photo/' + encodeURIComponent(row.id),{signal:controller.signal});
      if (!response.ok) return null;
      source = URL.createObjectURL(await response.blob());
      image.src = source;
      await image.decode();
      return { ...row, source, ratio:image.naturalWidth / image.naturalHeight };
    } catch {
      if (source) URL.revokeObjectURL(source);
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function sendReceipt() {
    const id = receipts.values().next().value;
    if (!id || sendingReceipt) return;
    sendingReceipt = true;
    try {
      const result = await request('/api/shown', {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id})});
      if (result.status === 200) receipts.delete(id);
    } catch {
      // Retry independently of the feed.
    } finally {
      sendingReceipt = false;
    }
  }

  async function poll() {
    void sendReceipt();
    try {
      const checks=[active,ready?.id].filter(Boolean).join(',');
      const result=await request('/api/feed?check='+checks);
      if (result.status === 404) return;
      if (!result.data) throw Error('unavailable');
      const { next, invalid, event }=result.data;
      if (ready && invalid.includes(ready.id)) release();
      onEvent(event,invalid);
      if (ready?.played && next && !next.played && next.id !== active) release();
      if (!ready && next && next.id!==active && (skip?.id!==next.id || skip.until<Date.now())) {
        ready=await preview(next);
        if (!ready) skip={id:next.id,until:Date.now()+10000};
      }
      failures=0;
    } catch {
      failures++;
    }
    setTimeout(poll,Math.min(8000,1000*2**Math.min(failures,3)));
  }

  void poll();
  return {
    peek:()=>ready,
    busy:()=>active!==null,
    take:()=>{
      if (!ready) return null;
      const selected=ready;
      ready=null;
      active=selected.id;
      receipts.add(selected.id);
      return selected;
    },
    releaseActive:row=>{
      if (row.source) URL.revokeObjectURL(row.source);
      if (active===row.id) active=null;
    }
  };
}
