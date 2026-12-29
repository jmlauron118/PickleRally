const SHARE_LINK_TTL_MS = 2 * 60 * 60 * 1000;

async function decompressShareBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 1_000_000) {
      await reader.cancel();
      throw new Error("Results link is too large.");
    }
    chunks.push(value);
  }
  const output = new Uint8Array(length);
  let offset = 0;
  chunks.forEach((chunk) => {
    output.set(chunk, offset);
    offset += chunk.length;
  });
  return output;
}

async function readSharedResults() {
  const invalid = { status: "invalid" };
  if (!window.location.hash.startsWith("#result=")) return invalid;
  const encoded = window.location.hash.slice(8);
  const compressed = encoded.startsWith("z.");
  const payload = compressed ? encoded.slice(2) : encoded;
  if (!payload || encoded.length > 200000 || !/^[A-Za-z0-9_-]+$/.test(payload)) return invalid;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const jsonBytes = compressed ? await decompressShareBytes(bytes) : bytes;
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(jsonBytes));
    if (data?.v === 1) return { status: "expired" };
    const validIndex = (index) => Number.isInteger(index) && index >= 0 && index < data.n.length;
    const validCount = (value) => Number.isInteger(value) && value >= 0;
    if (![2, 3, 4, 5, 6].includes(data.v) || !Number.isSafeInteger(data.t) || data.t <= 0
      || !Array.isArray(data.n) || data.n.length > 500
      || !data.n.every((name) => typeof name === "string" && name.length <= 200)
      || (data.r !== "w" && data.r !== "p") || !Number.isInteger(data.g) || data.g < 1
      || !Array.isArray(data.p) || data.p.length > 500
      || (data.v <= 3 && (data.s !== 0 && data.s !== 1))
      || ((data.v <= 3 || data.v === 6) && (!Array.isArray(data.m) || data.m.length > 1000))) return invalid;
    if (!data.p.every((player) => Array.isArray(player) && player.length === ([3, 6].includes(data.v) ? 8 : data.v === 5 ? 7 : 6)
      && validIndex(player[0]) && (player[1] === null || (Number.isInteger(player[1]) && player[1] > 0))
      && validCount(player[2]) && validCount(player[3]) && player[2] <= player[3]
      && (player[4] === 0 || player[4] === 1) && Number.isInteger(player[5])
      && (![3, 5, 6].includes(data.v) || validCount(player[6]))
      && (![3, 6].includes(data.v) || (Array.isArray(player[7]) && player[7].length <= 1000)))) return invalid;
    if ((data.v <= 3 || data.v === 6) && !data.m.every((match) => Array.isArray(match) && match.length === 6
      && Number.isInteger(match[0]) && match[0] > 0 && (match[1] === 1 || match[1] === 2)
      && (match[2] === 0 || match[2] === 1)
      && ((match[3] === null && match[4] === null)
        || ([11, 15, 21].includes(match[3]) && Number.isInteger(match[4]) && match[4] >= 0 && match[4] < match[3]))
      && Array.isArray(match[5]) && match[5].length === match[1] * 2 && match[5].every(validIndex))) return invalid;
    if ([3, 6].includes(data.v) && !data.p.every((player) => player[7].every((entry) =>
      Array.isArray(entry) && entry.length === 2 && Number.isInteger(entry[0])
      && entry[0] >= 0 && entry[0] < data.m.length && Number.isInteger(entry[1])
      && entry[1] >= 0 && entry[1] < data.m[entry[0]][1] * 2))) return invalid;
    const now = Date.now();
    if (data.t > now) return invalid;
    if (now - data.t >= SHARE_LINK_TTL_MS) return { status: "expired" };
    return { status: "valid", data };
  } catch {
    return invalid;
  }
}

function renderSharedPlayers(data) {
  const list = document.querySelector("#shared-results-list");
  if (data.p.length === 0) {
    const empty = document.createElement("li");
    empty.className = "results-empty";
    empty.textContent = "No players to show in the results.";
    list.append(empty);
    return;
  }
  const recordCounts = new Map();
  data.p.forEach((player) => {
    const record = `${player[2]}:${player[3]}`;
    recordCounts.set(record, (recordCounts.get(record) || 0) + 1);
  });
  data.p.forEach(([nameIndex, place, wins, gamesPlayed, checkedOut, pointDifferential, losses, historyRefs]) => {
    const item = document.createElement("li");
    item.className = "result-row";
    if (checkedOut) item.classList.add("result-checked-out");
    if (place === null) item.classList.add("result-unranked");
    if (place !== null && place <= 3) item.classList.add(`result-place-${place}`);

    const rank = document.createElement("span");
    rank.className = "result-rank";
    const medals = ["🥇", "🥈", "🥉"];
    rank.textContent = place === null ? "-" : place <= 3 ? medals[place - 1] : String(place);
    rank.classList.toggle("result-rank-medal", place !== null && place <= 3);
    rank.setAttribute("aria-label", `${place === null ? `Unranked until ${data.g} games played` : `Place ${place}`}${checkedOut ? ", checked out" : ""}`);

    const info = document.createElement("div");
    info.className = "result-player-info";
    const name = document.createElement("span");
    name.className = "result-name";
    name.textContent = data.n[nameIndex];
    const winRate = gamesPlayed ? Math.round((wins / gamesPlayed) * 100) : 0;
    const metrics = document.createElement("span");
    metrics.className = "result-metrics";
    metrics.textContent = `${data.r === "w" ? `${winRate}% win rate` : `${wins} ${wins === 1 ? "win" : "wins"}`} · ${gamesPlayed} ${gamesPlayed === 1 ? "game" : "games"}`;
    if (place === null) {
      metrics.textContent += ` · Ranked after ${data.g} games`;
    } else if (recordCounts.get(`${wins}:${gamesPlayed}`) > 1) {
      metrics.textContent += ` · Point differential: ${pointDifferential > 0 ? "+" : ""}${pointDifferential}`;
    }
    if (checkedOut) metrics.textContent += " · Checked out";
    info.append(name, metrics);

    const primaryMetric = document.createElement("span");
    primaryMetric.className = "result-primary-metric";
    primaryMetric.textContent = data.r === "w"
      ? `${wins} ${wins === 1 ? "Win" : "Wins"}` : `${winRate}% Win rate`;
    item.append(rank, info, primaryMetric);
    const open = document.createElement("button");
    open.className = "result-row-open";
    open.type = "button";
    open.setAttribute("aria-label", `View stats and game history for ${data.n[nameIndex]}`);
    open.setAttribute("aria-haspopup", "dialog");
    open.addEventListener("click", () => {
      const history = historyRefs?.map(([matchIndex, slot]) => {
        const match = data.m[matchIndex];
        return {
          number: match[0], teamSize: match[1], winnerTeam: match[2],
          gameTo: match[3], losingScore: match[4],
          playerNames: match[5].map((index) => data.n[index]), slot
        };
      }) ?? null;
      openPlayerStatsDialog({
        name: data.n[nameIndex], rank: place, wins, gamesPlayed,
        losses: losses ?? null, checkedOut: Boolean(checkedOut),
        pointDifferential, rankingMinGames: data.g
      }, history, history ? "" : "Game history was not included in this link. Ask the organizer to generate a new one.");
    });
    item.classList.add("is-clickable");
    item.append(open);
    list.append(item);
  });
}

function showShareError(status) {
  const statsDialog = document.querySelector("#player-stats-dialog");
  if (statsDialog?.open) statsDialog.close();
  document.querySelector("#shared-summary").hidden = true;
  const error = document.querySelector("#share-error");
  if (status === "expired") {
    error.querySelector("h1").textContent = "Results link expired";
    error.querySelector("p").textContent = "This link lasted two hours. Ask the session organizer to generate a new link from the saved results.";
  }
  error.hidden = false;
}

readSharedResults().then((sharedResult) => {
  if (sharedResult.status !== "valid") {
    showShareError(sharedResult.status);
    return;
  }
  renderSharedPlayers(sharedResult.data);
  document.querySelector("#shared-summary").hidden = false;
  const expiresAt = sharedResult.data.t + SHARE_LINK_TTL_MS;
  const expireIfNeeded = () => {
    if (Date.now() >= expiresAt) showShareError("expired");
  };
  window.setTimeout(expireIfNeeded, Math.max(0, expiresAt - Date.now()));
  document.addEventListener("visibilitychange", expireIfNeeded);
  window.addEventListener("pageshow", expireIfNeeded);
}).catch(() => showShareError("invalid"));
