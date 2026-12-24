// Balayage pour tourner la page, deux doigts pour zoomer.
export function attachGestures(stage, holder, viewer, { turn, zoomed, swipeAllowed }) {
  let swipe = null;
  let pinch = null;
  const distance = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  stage.addEventListener('touchstart', (event) => {
    if (event.touches.length === 1 && !pinch && swipeAllowed()) {
      const t = event.touches[0];
      const max = stage.scrollWidth - stage.clientWidth;
      swipe = { x: t.clientX, y: t.clientY, at: Date.now(),
        left: stage.scrollLeft <= 2, right: stage.scrollLeft >= max - 2 };
    } else if (event.touches.length === 2) {
      swipe = null;
      const box = holder.getBoundingClientRect();
      const x = (event.touches[0].clientX + event.touches[1].clientX) / 2;
      const y = (event.touches[0].clientY + event.touches[1].clientY) / 2;
      pinch = { start: distance(event.touches), ratio: 1, x, y, toX: x, toY: y, inX: x - box.left, inY: y - box.top };
      holder.style.transformOrigin = `${pinch.inX}px ${pinch.inY}px`;
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (event) => {
    if (!pinch || event.touches.length < 2) return;
    event.preventDefault();
    const ratio = distance(event.touches) / pinch.start;
    pinch.toX = (event.touches[0].clientX + event.touches[1].clientX) / 2;
    pinch.toY = (event.touches[0].clientY + event.touches[1].clientY) / 2;
    pinch.ratio = Math.min(4 / viewer.zoom, Math.max(1 / viewer.zoom, ratio));
    holder.style.transform = `scale(${pinch.ratio})`;
  }, { passive: false });

  async function end(event) {
    if (pinch) {
      if (event.touches.length > 0) return;
      const { ratio, x, y, toX, toY, inX, inY } = pinch;
      pinch = null;
      if (Math.abs(ratio - 1) < 0.03) { // les deux doigts glissent ensemble : on se déplace dans la page
        holder.style.transform = '';
        stage.scrollLeft -= toX - x;
        stage.scrollTop -= toY - y;
        return;
      }
      viewer.zoom = Math.min(4, Math.max(1, viewer.zoom * ratio));
      await viewer.refresh();
      holder.style.transform = '';
      const box = holder.getBoundingClientRect();
      stage.scrollLeft += box.left + inX * ratio - toX;
      stage.scrollTop += box.top + inY * ratio - toY;
      zoomed(viewer.zoom);
      return;
    }
    if (!swipe || event.type === 'touchcancel' || !swipeAllowed()) { swipe = null; return; }
    const t = event.changedTouches[0];
    const dx = t.clientX - swipe.x;
    const dy = t.clientY - swipe.y;
    const quick = Date.now() - swipe.at < 700;
    const horizontal = Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy);
    if (quick && horizontal && (dx < 0 ? swipe.right : swipe.left)) turn(dx < 0 ? 1 : -1);
    swipe = null;
  }
  stage.addEventListener('touchend', end);
  stage.addEventListener('touchcancel', end);
}
