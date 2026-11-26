/** Own asynchronous image loading and animation work for one disposable preview. */
export function managePreview(
  element: HTMLElement,
  url: string,
  loaded: (image: HTMLImageElement) => void,
  render?: (frame: number) => void,
  durations: number[] = [],
  frames = 1,
): void {
  let disposed = false;
  let visible = false;
  let ready = false;
  let started = false;
  let frame = 0;
  let timer: number | undefined;
  const image = new Image();
  image.decoding = "async";
  const stop = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };
  const schedule = () => {
    stop();
    element.style.animationPlayState = visible && !document.hidden ? "running" : "paused";
    if (disposed || !visible || document.hidden || !ready || !render || frames <= 1) return;
    timer = window.setTimeout(() => {
      if (!element.isConnected) { dispose(); return; }
      frame = (frame + 1) % frames;
      render(frame);
      schedule();
    }, Math.max(16, durations[frame] || durations[0] || 140));
  };
  const load = () => {
    if (started || disposed) return;
    started = true;
    image.onload = () => {
      if (disposed) return;
      loaded(image);
      ready = true;
      render?.(frame);
      image.onload = image.onerror = null;
      schedule();
    };
    image.onerror = () => {
      if (disposed) return;
      element.classList.remove("is-loading");
      element.classList.add("is-fallback");
      image.onload = image.onerror = null;
    };
    image.src = url;
  };
  const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
    visible = entries.some((entry) => entry.isIntersecting);
    if (visible) load();
    schedule();
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    observer?.disconnect();
    image.onload = image.onerror = null;
    image.removeAttribute("src");
    document.removeEventListener("visibilitychange", schedule);
    element.removeEventListener("remove", dispose);
  }
  element.addEventListener("remove", dispose, { once: true });
  document.addEventListener("visibilitychange", schedule);
  if (observer) observer.observe(element);
  else { visible = true; load(); }
}
