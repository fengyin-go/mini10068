// 现场记录页与业务工作台共用同一份本地台账：这里只做读、补传写入和幂等/冲突判断，
// 读数是否超范围、是否生成报警仍由工作台的领域逻辑决定。
const ENTRIES_KEY = "engine-room-watch:entries";
const RECEIPT_KEY = "engine-room-watch:receipts";
const SEQUENCE_KEY = "engine-room-watch:desk-seq";

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function readBooks() {
  const books = readJson(ENTRIES_KEY, {});
  return books && typeof books === "object" ? books : {};
}

export function readReceipts() {
  const receipts = readJson(RECEIPT_KEY, []);
  return Array.isArray(receipts) ? receipts : [];
}

function nextId(rows) {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1;
}

/** 读数编号同时参考台账与本机序号，离线连续登记也不会撞号。 */
export function nextReadingCode(rows) {
  const used = new Set(rows.map((row) => String(row["读数编号"] ?? "").toUpperCase()));
  const fromBooks = rows.reduce((max, row) => {
    const tail = Number(String(row["读数编号"] ?? "").slice(-4));
    return Number.isFinite(tail) ? Math.max(max, tail) : max;
  }, 0);
  let serial = Math.max(fromBooks, Number(localStorage.getItem(SEQUENCE_KEY) || 0)) + 1;
  let code = `READ-${String(serial).padStart(4, "0")}`;
  while (used.has(code)) {
    serial += 1;
    code = `READ-${String(serial).padStart(4, "0")}`;
  }
  localStorage.setItem(SEQUENCE_KEY, String(serial));
  return code;
}

/** 可选巡检点：所属船舶有已启用路线、且设备仍在运行。 */
export function stations() {
  const books = readBooks();
  const vessels = new Set(
    (books.route ?? [])
      .filter((route) => route.status === "已启用")
      .map((route) => String(route["所属船舶"] ?? "")),
  );
  return (books.cabin ?? [])
    .filter(
      (device) =>
        device.status === "运行中" && vessels.has(String(device["所属船舶"] ?? "")),
    )
    .map((device) => ({
      code: String(device["设备编号"] ?? ""),
      name: String(device["设备名称"] ?? ""),
      vessel: String(device["所属船舶"] ?? ""),
    }));
}

/** 该设备已经记录过的读数项目，用来减少手输。 */
export function itemsFor(deviceCode) {
  const books = readBooks();
  const items = (books.reading ?? [])
    .filter((row) => String(row["设备编号"] ?? "") === deviceCode)
    .map((row) => String(row["读数项目"] ?? ""))
    .filter(Boolean);
  return [...new Set(items)];
}

/**
 * 把一条离线观察补传进台账。
 * 同一请求号只落一次；同编号但内容不同按冲突拒绝，不覆盖工作台已经改写的内容。
 */
export function ingest(observation) {
  const receipts = readReceipts();
  const replay = receipts.find((receipt) => receipt.requestKey === observation.requestKey);
  if (replay) {
    return { ok: true, replayed: true, receiptNo: replay.receiptNo, code: observation.code };
  }
  const books = readBooks();
  const rows = books.reading ?? [];
  const clash = rows.find((row) => String(row["读数编号"] ?? "") === observation.code);
  if (clash) {
    const same =
      String(clash["实测数值"] ?? "") === String(observation.value) &&
      String(clash["标准范围"] ?? "") === String(observation.range) &&
      String(clash["读数项目"] ?? "") === String(observation.item);
    if (!same) {
      return {
        ok: false,
        conflict: true,
        message: `读数编号 ${observation.code} 已在台账里且内容不同，请回工作台核对`,
      };
    }
  }
  const now = new Date().toISOString();
  const rowId = clash ? Number(clash.id) : nextId(rows);
  const receiptNo = `READING-${rowId}-补传-${observation.requestKey.slice(-8).toUpperCase()}`;
  const note = [observation.note, observation.point ? `定位 ${coordinates(observation.point)}` : ""]
    .filter(Boolean)
    .join("；");
  const row = {
    id: rowId,
    status: "待确认",
    pending: true,
    abnormal: false,
    修订号: clash ? Number(clash.修订号 ?? 0) + 1 : 1,
    更新时间: now,
    最近回执: receiptNo,
    读数编号: observation.code,
    设备编号: observation.site,
    读数项目: observation.item,
    实测数值: String(observation.value),
    标准范围: String(observation.range),
    记录人: String(observation.recorder || "现场记录"),
    备注: note,
  };
  const nextRows = clash
    ? rows.map((item) => (Number(item.id) === rowId ? row : item))
    : [...rows, row];
  writeJson(ENTRIES_KEY, { ...books, reading: nextRows });
  const receipt = {
    receiptNo,
    module: "reading",
    rowId,
    action: "补传",
    requestKey: observation.requestKey,
    actor: row.记录人,
    at: now,
    status: row.status,
    detail: `现场观察 ${observation.code} 已补传为待确认读数`,
    effects: [],
  };
  writeJson(RECEIPT_KEY, [...receipts.filter((item) => item.requestKey !== receipt.requestKey), receipt]);
  return { ok: true, replayed: false, receiptNo, code: observation.code };
}

function coordinates(point) {
  return `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}（±${Math.round(point.accuracy)} 米）`;
}
