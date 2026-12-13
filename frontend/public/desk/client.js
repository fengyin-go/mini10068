export const $ = (id) => document.getElementById(id);

export function notify(message, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
}

/** 同一个按钮在处理中不重复触发，避免离线队列里出现两条相同观察。 */
export function action(element, event, fn) {
  let busy = false;
  element.addEventListener(event, async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    element.setAttribute("aria-busy", "true");
    try {
      await fn();
    } catch (err) {
      notify(err.message, true);
    } finally {
      busy = false;
      element.removeAttribute("aria-busy");
    }
  });
}

export function list(items, render, empty) {
  const nodes = items.map((item) => {
    const article = document.createElement("article");
    render(article, item);
    return article;
  });
  $("items").replaceChildren(...(nodes.length ? nodes : [empty]));
}

export function coordinates(point) {
  return point
    ? `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}（±${Math.round(point.accuracy)} 米）`
    : "尚未定位";
}
