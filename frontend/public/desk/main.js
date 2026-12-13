import { $, action, coordinates, list, notify } from "./client.js";
import { ingest, itemsFor, nextReadingCode, readBooks, stations } from "./books.js";

// 本机观察存在 IndexedDB，台账补传写进与工作台共用的 localStorage。
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open("engine-room-watch-desk", 1);
  request.onupgradeneeded = () =>
    request.result.createObjectStore("observations", { keyPath: "id" });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function records() {
  const db = await database;
  return new Promise((resolve, reject) => {
    const request = db
      .transaction("observations")
      .objectStore("observations")
      .getAll();
    request.onsuccess = () =>
      resolve(
        request.result.sort((a, b) => b.created.localeCompare(a.created)),
      );
    request.onerror = () => reject(request.error);
  });
}

async function store(row) {
  const db = await database;
  await new Promise((resolve, reject) => {
    const tx = db.transaction("observations", "readwrite");
    tx.objectStore("observations").put(row);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("本机存储不可用"));
  });
}

const draftKey = "engine-room-watch:desk-draft";
let draft = { id: crypto.randomUUID(), point: null };
try {
  Object.assign(draft, JSON.parse(localStorage.getItem(draftKey) || "{}"));
} catch {
  notify("未能恢复上次草稿", true);
}

function fillStations() {
  const options = stations();
  const nodes = options.map((option) => {
    const node = document.createElement("option");
    node.value = option.code;
    node.textContent = `${option.code} ${option.name}（${option.vessel}）`;
    return node;
  });
  if (!nodes.length) {
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "暂无已启用路线下的运行设备";
    nodes.push(empty);
  }
  $("site").replaceChildren(...nodes);
}

function fillItems() {
  const nodes = itemsFor($("site").value).map((item) => {
    const node = document.createElement("option");
    node.value = item;
    return node;
  });
  $("item-options").replaceChildren(...nodes);
}

fillStations();
$("site").value = draft.site || $("site").value;
$("item").value = draft.item || "";
$("value").value = draft.value || "";
$("range").value = draft.range || "";
$("note").value = draft.note || "";
fillItems();
$("location").textContent = coordinates(draft.point);

function saveDraft() {
  draft.site = $("site").value;
  draft.item = $("item").value;
  draft.value = $("value").value;
  draft.range = $("range").value;
  draft.note = $("note").value;
  try {
    localStorage.setItem(draftKey, JSON.stringify(draft));
  } catch {
    notify("草稿写入失败，请检查本机可用空间", true);
  }
}

$("form").addEventListener("input", saveDraft);
$("site").addEventListener("change", () => {
  fillItems();
  saveDraft();
});
window.addEventListener("pagehide", saveDraft);

action($("locate"), "click", async () => {
  if (!navigator.geolocation)
    throw new Error("此设备无法定位，可以手工填写观察备注");
  const activeDraft = draft;
  const pos = await new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      timeout: 10000,
      enableHighAccuracy: true,
    }),
  );
  if (activeDraft !== draft) return;
  draft.point = {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    accuracy: pos.coords.accuracy,
  };
  $("location").textContent = coordinates(draft.point);
  saveDraft();
  notify("定位已加入草稿");
});

function statusText(row) {
  if (row.conflict) return `冲突：${row.syncMessage || "台账里已有不同内容"}`;
  if (row.synced) return `已补传，回执 ${row.receiptNo}`;
  return "待补传";
}

async function refresh() {
  list(
    await records(),
    (el, row) => {
      const title = document.createElement("strong"),
        text = document.createElement("p"),
        meta = document.createElement("small");
      el.classList.toggle("conflict", Boolean(row.conflict));
      el.classList.toggle("synced", Boolean(row.synced));
      title.textContent = `${row.code} · ${row.site} · ${row.item}`;
      text.textContent = `实测 ${row.value}，标准范围 ${row.range}${row.note ? `；${row.note}` : ""}`;
      meta.textContent = `${new Date(row.created).toLocaleString()} · ${coordinates(row.point)} · ${statusText(row)}`;
      el.append(title, text, meta);
    },
    "本机尚无观察记录。",
  );
}

action($("form"), "submit", async () => {
  saveDraft();
  if (!draft.site || !draft.item.trim() || !draft.value.trim() || !draft.range.trim())
    throw new Error("请填写巡检点、读数项目、实测数值与标准范围");
  const code = nextReadingCode(readBooks().reading ?? []);
  await store({
    id: draft.id,
    requestKey: `desk-${draft.id}`,
    code,
    site: draft.site,
    item: draft.item.trim(),
    value: draft.value.trim(),
    range: draft.range.trim(),
    note: draft.note.trim(),
    recorder: "现场记录",
    point: draft.point,
    created: new Date().toISOString(),
    synced: false,
    conflict: false,
    receiptNo: "",
    syncMessage: "",
  });
  draft = { id: crypto.randomUUID(), point: null };
  $("form").reset();
  $("location").textContent = coordinates(null);
  saveDraft();
  await refresh();
  notify(`已保存在这台设备，读数编号 ${code}，可稍后补传`);
});

action($("sync"), "click", async () => {
  const pending = (await records()).filter((row) => !row.synced);
  if (!pending.length) {
    notify("没有待补传的观察");
    return;
  }
  let landed = 0;
  let conflicts = 0;
  for (const row of pending) {
    const result = ingest(row);
    await store({
      ...row,
      synced: Boolean(result.ok),
      conflict: Boolean(result.conflict),
      receiptNo: result.receiptNo || "",
      syncMessage: result.message || "",
    });
    if (result.ok) landed += 1;
    else conflicts += 1;
  }
  await refresh();
  notify(`补传完成：落账 ${landed} 条，冲突 ${conflicts} 条`, conflicts > 0);
});

action($("export"), "click", async () => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(await records(), null, 2)], {
      type: "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "engine-room-watch-desk.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

refresh().catch((e) => notify(e.message, true));
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("./sw.js")
    .catch(() => notify("离线启动未就绪，请联网重开一次", true));
