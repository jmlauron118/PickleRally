const STORAGE_KEY = "rally-pickleball-state";
const THEME_KEY = "rally-theme";
const COLORS = ["#eaf1df", "#edf0ff", "#fff0e9", "#e7f4f1", "#f7ecdc", "#f4e9f2"];
const GAME_TARGETS = [11, 15, 21];
const SHARE_LINK_TTL_MS = 2 * 60 * 60 * 1000;
const SKILL_LABELS = ["Unrated", "Beginner", "Novice", "Intermediate", "Advance", "Expert"];

function validSkill(skill) {
  if (Number.isInteger(skill) && skill >= 0 && skill <= 5) return skill;
  if (skill === "beginner") return 1;
  if (skill === "advanced") return 4;
  return 3;
}

function skillLabel(player) {
  return SKILL_LABELS[validSkill(player.skill)];
}

function makeSkillRating(player, onSelect = null) {
  const rating = document.createElement("span");
  rating.className = `player-rating${onSelect ? " is-editable" : ""}`;
  if (onSelect) {
    rating.setAttribute("role", "group");
    rating.setAttribute("aria-label", `Skill rating for ${player.name}`);
  } else {
    rating.setAttribute("role", "img");
    rating.setAttribute("aria-label", `${validSkill(player.skill)} out of 5 stars: ${skillLabel(player)}`);
  }
  const stars = document.createElement("span");
  stars.className = "rating-stars";
  if (!onSelect) stars.setAttribute("aria-hidden", "true");
  for (let value = 1; value <= 5; value += 1) {
    const star = document.createElement(onSelect ? "button" : "span");
    star.className = `rating-star${value <= validSkill(player.skill) ? " is-filled" : ""}`;
    star.textContent = "★";
    if (onSelect) {
      star.type = "button";
      star.title = `${value} ${value === 1 ? "star" : "stars"} — ${SKILL_LABELS[value]}`;
      star.setAttribute("aria-label", star.title);
      star.setAttribute("aria-pressed", String(value === validSkill(player.skill)));
      star.addEventListener("click", () => onSelect(value));
    }
    stars.append(star);
  }
  const label = document.createElement("span");
  label.className = "rating-label";
  label.textContent = skillLabel(player);
  rating.append(stars, label);
  return rating;
}

function updatePlayerSkill(player, value) {
  const skill = validSkill(value);
  if (player.skill === skill) return;
  player.skill = skill;
  if (state.sessionStarted && state.balanceMode && state.upNextMatches.length > 0) {
    const amount = state.format === "singles" ? 2 : 4;
    const matchCount = state.upNextMatches.length;
    const matches = [];
    let pool = matchEligiblePlayers();
    for (let index = 0; index < matchCount && pool.length >= amount; index += 1) {
      const ids = bestMatchFromPool(pool, amount, matches);
      if (!ids) break;
      matches.push(ids);
      const selected = new Set(ids);
      pool = pool.filter((candidate) => !selected.has(candidate.id));
    }
    state.upNextMatches = matches;
  }
  saveState();
  render();
}

function isValidLosingScore(score, gameTo) {
  return Number.isInteger(score) && score >= 0 && score < gameTo;
}

const playerList = document.querySelector("#player-list");
const courtGrid = document.querySelector("#court-grid");
const notice = document.querySelector("#notice");
const editDialog = document.querySelector("#edit-dialog");
const managePlayersDialog = document.querySelector("#manage-players-dialog");
const replaceDialog = document.querySelector("#replace-dialog");
const choosePlayersDialog = document.querySelector("#choose-players-dialog");
const changeUpNextDialog = document.querySelector("#change-up-next-dialog");
const resultsDialog = document.querySelector("#results-dialog");
const recordDialog = document.querySelector("#record-dialog");
const confirmDialog = document.querySelector("#confirm-dialog");
let noticeTimeout;
let activeRecord = null;
let activeReplacement = null;
let choosingCourtId = null;
let changingUpNext = null;
let pendingConfirmation = null;
let editingSkill = 0;
let manageNewSkill = 0;
let shareLinkExpiresAt = null;
let shareLinkExpiryTimer = null;

function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readSavedState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return null;
  try {
    const value = JSON.parse(saved);
    if (!value || !Array.isArray(value.players) || !Array.isArray(value.courts)) {
      throw new TypeError("Saved Pickle Rally data has an invalid shape.");
    }
    return value;
  } catch (error) {
    console.error("Could not load saved Pickle Rally data.", error);
    return null;
  }
}

const savedState = readSavedState();
const savedMatches = Array.isArray(savedState?.matches) ? savedState.matches : [];
const state = {
  players: savedState?.players?.filter((player) => player && typeof player.id === "string" && typeof player.name === "string").map((player) => {
    const wins = Number.isInteger(player.wins) && player.wins > 0 ? player.wins : 0;
    const losses = Number.isInteger(player.losses) && player.losses > 0 ? player.losses : 0;
    return {
      id: player.id,
      name: player.name,
      skill: validSkill(player.skill),
      checkedIn: player.checkedIn === true,
      checkedOut: player.checkedOut === true,
      wins,
      losses,
      gamesPlayed: Number.isInteger(player.gamesPlayed) && player.gamesPlayed >= 0
        ? Math.max(player.gamesPlayed, wins + losses)
        : wins + losses
    };
  }) ?? [],
  format: savedState?.format === "singles" ? "singles" : "doubles",
  courts: savedState?.courts?.filter((court) => court && typeof court.id === "string").map((court) => ({
    id: court.id,
    round: Number.isInteger(court.round) && court.round > 0 ? court.round : 0,
    playerIds: Array.isArray(court.playerIds) ? court.playerIds.filter((id) => typeof id === "string") : [],
    winner: court.winner === "team-a" || court.winner === "team-b" ? court.winner : null,
    matchId: typeof court.matchId === "string" ? court.matchId : null,
    startedAt: Number.isInteger(court.startedAt) && court.startedAt > 0 ? court.startedAt : null
  })) ?? [],
  matches: savedMatches.filter((match) => match
    && typeof match.id === "string"
    && Number.isInteger(match.number) && match.number > 0
    && (match.winner === "team-a" || match.winner === "team-b")
    && (match.teamSize === 1 || match.teamSize === 2)
    && Array.isArray(match.playerIds) && match.playerIds.every((id) => typeof id === "string")
    && Array.isArray(match.playerNames) && match.playerNames.every((name) => typeof name === "string")
    && match.playerIds.length === match.playerNames.length
    && match.playerIds.length === match.teamSize * 2
    && ((match.gameTo === null && match.losingScore === null)
      || (GAME_TARGETS.includes(match.gameTo) && isValidLosingScore(match.losingScore, match.gameTo))))
    .map((match) => ({
      id: match.id,
      number: match.number,
      courtId: typeof match.courtId === "string" ? match.courtId : "",
      playerIds: [...match.playerIds],
      playerNames: [...match.playerNames],
      teamSize: match.teamSize,
      winner: match.winner,
      gameTo: match.gameTo,
      losingScore: match.losingScore
    })) ?? [],
  nextMatchNumber: Math.max(
    Number.isInteger(savedState?.nextMatchNumber) && savedState.nextMatchNumber > 0 ? savedState.nextMatchNumber : 1,
    savedMatches.reduce((max, match) => Number.isInteger(match?.number) ? Math.max(max, match.number + 1) : max, 1)
  ),
  recordScores: savedState?.recordScores !== false,
  balanceMode: savedState?.balanceMode === true,
  gameLimit: Number.isInteger(savedState?.gameLimit) && savedState.gameLimit > 0 ? savedState.gameLimit : null,
  rankingMode: savedState?.rankingMode === "percentage" ? "percentage" : "wins",
  rankingMinGames: Number.isInteger(savedState?.rankingMinGames) && savedState.rankingMinGames > 0
    ? savedState.rankingMinGames : 3,
  sessionStarted: savedState?.sessionStarted === true,
  sessionEnded: savedState?.sessionEnded === true,
  setupInProgress: savedState?.setupInProgress === true,
  upNextMatches: (Array.isArray(savedState?.upNextMatches)
    ? savedState.upNextMatches
    : Array.isArray(savedState?.upNextIds) ? [savedState.upNextIds] : [])
    .filter(Array.isArray)
    .map((ids) => ids.filter((id) => typeof id === "string")),
  savedRoster: (Array.isArray(savedState?.savedRoster) ? savedState.savedRoster : savedState?.players ?? [])
    .filter((player) => player && typeof player.id === "string" && typeof player.name === "string")
    .map((player) => ({ id: player.id, name: player.name, skill: validSkill(player.skill) })),
  sessionUncheckedPlayers: (Array.isArray(savedState?.sessionUncheckedPlayers) ? savedState.sessionUncheckedPlayers : [])
    .filter((player) => player && typeof player.id === "string" && typeof player.name === "string")
    .map((player) => ({ id: player.id, name: player.name, skill: validSkill(player.skill) }))
};

if (state.courts.length === 0) {
  state.courts = [createCourt(), createCourt()];
}

function createCourt() {
  return { id: makeId(), round: 0, playerIds: [], startedAt: null };
}

function saveState() {
  try {
    if (state.sessionStarted) {
      state.savedRoster = [...state.players, ...state.sessionUncheckedPlayers]
        .map(({ id, name, skill }) => ({ id, name, skill }));
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("Could not save Pickle Rally data.", error);
    showNotice("Your changes could not be saved in this browser.");
  }
}

function showNotice(message) {
  window.clearTimeout(noticeTimeout);
  notice.textContent = message;
  const setupError = document.querySelector("#setup-error");
  if (document.querySelector("#workspace").dataset.stage === "setup") {
    setupError.textContent = message;
  } else if (!message) {
    setupError.textContent = "";
  }
  if (message) {
    noticeTimeout = window.setTimeout(() => {
      notice.textContent = "";
      if (setupError.textContent === message) setupError.textContent = "";
    }, 5000);
  }
}

function setStage(stage) {
  const resumableStage = state.sessionStarted ? "game" : state.setupInProgress ? "setup" : state.sessionEnded ? "summary" : null;
  const resumeButton = document.querySelector("#resume-session");
  const newSessionButton = document.querySelector("#new-session");
  resumeButton.hidden = !resumableStage;
  resumeButton.textContent = resumableStage === "setup" ? "Continue Setup"
    : resumableStage === "summary" ? "View Last Results" : "Resume Session";
  newSessionButton.classList.toggle("primary-button", !resumableStage);
  newSessionButton.classList.toggle("secondary-button", Boolean(resumableStage));
  document.querySelector("#existing-session").hidden = resumableStage === "game" || resumableStage === "setup" || state.savedRoster.length === 0;
  document.querySelector(".session-home-actions").classList.toggle("is-new-only", !resumableStage && state.savedRoster.length === 0);
  document.querySelector("#session-home-description").textContent = resumableStage === "game"
    ? "Your session is saved. Resume where you left off or start a new one."
    : resumableStage === "setup"
      ? "Your player list is saved. Continue setup or start a new session."
      : state.savedRoster.length === 0
        ? "Start with a fresh player list."
        : "Start with a fresh player list or bring back your saved players.";
  document.querySelector(".app-shell").dataset.stage = stage;
  document.querySelector("#session-home").hidden = stage !== "home";
  document.querySelector("#session-summary").hidden = stage !== "summary";
  document.querySelector("#workspace").hidden = stage === "home" || stage === "summary";
  document.querySelector("#workspace").dataset.stage = stage;
  document.querySelector("#session-menu").hidden = stage !== "game";
  document.querySelector("#show-results").hidden = stage !== "game";
  document.querySelector("#setup-error").textContent = "";
  window.scrollTo(0, 0);
}

function prepareSession(useExistingPlayers) {
  resetSharePanel();
  state.players = useExistingPlayers
    ? state.savedRoster.map(({ id, name, skill }) => ({ id, name, skill: validSkill(skill), checkedIn: false, checkedOut: false, wins: 0, losses: 0, gamesPlayed: 0 }))
    : [];
  state.sessionUncheckedPlayers = [];
  state.matches = [];
  state.nextMatchNumber = 1;
  state.upNextMatches = [];
  state.courts = state.courts.map(() => createCourt());
  state.sessionStarted = false;
  state.sessionEnded = false;
  state.setupInProgress = true;
  showNotice("");
  saveState();
  render();
  setStage("setup");
  document.querySelector("#player-name").focus();
}

function getStartGameBlocker() {
  const required = state.format === "singles" ? 2 : 4;
  if (state.players.length < required) {
    return `Add at least ${required} players for ${state.format}.`;
  }
  const checkedInPlayers = state.players.filter((player) => player.checkedIn);
  if (checkedInPlayers.length < required) {
    return `Check in at least ${required} players for ${state.format}.`;
  }
  if (state.balanceMode && checkedInPlayers.some((player) => validSkill(player.skill) === 0)) {
    return "Select star ratings for all checked-in players before starting Balance mode.";
  }
  return "";
}

function startGame() {
  const blocker = getStartGameBlocker();
  if (blocker) {
    document.querySelector("#setup-error").textContent = blocker;
    return;
  }
  const checkedInPlayers = state.players.filter((player) => player.checkedIn);
  state.sessionUncheckedPlayers = state.players.filter((player) => !player.checkedIn)
    .map(({ id, name, skill }) => ({ id, name, skill }));
  checkedInPlayers.forEach((player) => { player.checkedOut = false; });
  state.players = checkedInPlayers;
  state.sessionStarted = true;
  state.setupInProgress = false;
  state.courts = state.courts.map(() => createCourt());
  state.upNextMatches = [];
  setStage("game");
  saveState();
  render();
}

function endSession() {
  resetSharePanel();
  state.savedRoster = [...state.players, ...state.sessionUncheckedPlayers]
    .map(({ id, name, skill }) => ({ id, name, skill }));
  if (state.sessionStarted && !state.recordScores) {
    const amount = state.format === "singles" ? 2 : 4;
    state.courts.forEach((court) => {
      if (court.playerIds.length !== amount || court.matchId) return;
      court.playerIds.forEach((id) => {
        const player = playerById(id);
        if (player) player.gamesPlayed += 1;
      });
    });
  }
  state.sessionStarted = false;
  state.sessionEnded = true;
  state.setupInProgress = false;
  state.sessionUncheckedPlayers = [];
  state.upNextMatches = [];
  state.courts = state.courts.map(() => createCourt());
  saveState();
  render();
  setStage("summary");
}

async function buildShareLink(createdAt = Date.now()) {
  const names = [];
  const nameIndexes = new Map();
  const historyById = new Map(state.players.map((player) => [player.id, []]));
  state.matches.forEach((match, matchIndex) => {
    match.playerIds.forEach((id, slot) => historyById.get(id)?.push([matchIndex, slot]));
  });
  const nameIndex = (name) => {
    if (!nameIndexes.has(name)) {
      nameIndexes.set(name, names.length);
      names.push(name);
    }
    return nameIndexes.get(name);
  };
  const snapshot = {
    v: 6,
    t: createdAt,
    n: names,
    r: state.rankingMode === "percentage" ? "p" : "w",
    g: state.rankingMinGames,
    p: rankPlayers(state.players).map((player) => [
      nameIndex(player.name), player.rank, player.wins, player.gamesPlayed,
      player.checkedOut ? 1 : 0, player.pointDifferential, player.losses,
      historyById.get(player.id) ?? []
    ]),
    m: state.matches.map((match) => [
      match.number, match.teamSize, match.winner === "team-a" ? 0 : 1,
      match.gameTo, match.losingScore, match.playerNames.map(nameIndex)
    ])
  };
  const rawBytes = new TextEncoder().encode(JSON.stringify(snapshot));
  let payload = rawBytes;
  let compressed = false;
  if (typeof CompressionStream === "function" && typeof DecompressionStream === "function") {
    try {
      const stream = new Blob([rawBytes]).stream().pipeThrough(new CompressionStream("deflate"));
      const compressedBytes = new Uint8Array(await new Response(stream).arrayBuffer());
      if (compressedBytes.length < rawBytes.length) {
        payload = compressedBytes;
        compressed = true;
      }
    } catch (error) {
      console.warn("Could not compress the results link.", error);
    }
  }
  let binary = "";
  for (const byte of payload) {
    binary += String.fromCharCode(byte);
  }
  const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const url = new URL("./share.html", window.location.href);
  url.hash = `result=${compressed ? "z." : ""}${encoded}`;
  return url.href;
}

function renderShareQr(link) {
  const container = document.querySelector("#share-qr");
  container.replaceChildren();
  try {
    const qr = qrcode(0, "L");
    qr.addData(link, "Byte");
    qr.make();
    const quietZone = 4;
    const size = qr.getModuleCount() + quietZone * 2;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "QR code for the shared results link");
    svg.setAttribute("shape-rendering", "crispEdges");
    const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    background.setAttribute("width", "100%");
    background.setAttribute("height", "100%");
    background.setAttribute("fill", "#fff");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const cells = [];
    for (let row = 0; row < qr.getModuleCount(); row += 1) {
      for (let column = 0; column < qr.getModuleCount(); column += 1) {
        if (qr.isDark(row, column)) cells.push(`M${column + quietZone},${row + quietZone}h1v1h-1z`);
      }
    }
    path.setAttribute("d", cells.join(""));
    path.setAttribute("fill", "#111");
    svg.append(background, path);
    container.append(svg);
    container.hidden = false;
    return true;
  } catch (error) {
    console.warn("Could not generate a QR code for this results link.", error);
    container.hidden = true;
    return false;
  }
}

function resetSharePanel() {
  window.clearTimeout(shareLinkExpiryTimer);
  shareLinkExpiresAt = null;
  document.querySelector("#share-panel").hidden = true;
  document.querySelector("#share-link").value = "";
  document.querySelector("#share-qr").replaceChildren();
  document.querySelector("#share-qr").hidden = true;
  document.querySelector("#share-qr-caption").hidden = true;
  document.querySelector("#copy-share-link").disabled = true;
  document.querySelector("#share-status").textContent = "";
}

function expireShareLink() {
  if (shareLinkExpiresAt === null || Date.now() < shareLinkExpiresAt) return false;
  document.querySelector("#share-link").value = "";
  document.querySelector("#share-qr").replaceChildren();
  document.querySelector("#share-qr").hidden = true;
  document.querySelector("#share-qr-caption").hidden = true;
  document.querySelector("#copy-share-link").disabled = true;
  document.querySelector("#share-status").textContent = "This link expired. Select Share results to generate a new one.";
  shareLinkExpiresAt = null;
  return true;
}

function getPreferredTheme() {
  const savedTheme = localStorage.getItem(THEME_KEY);
  if (savedTheme === "dark" || savedTheme === "light") {
    return savedTheme;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);

  const button = document.querySelector("#theme-toggle");
  if (!button) return;
  const isDark = theme === "dark";
  button.setAttribute("aria-pressed", String(isDark));
  button.querySelector("span[aria-hidden='true']").textContent = isDark ? "☀" : "☾";
  button.querySelector(".theme-toggle-text").textContent = isDark ? "Light mode" : "Dark mode";
}

function toggleTheme() {
  const nextTheme = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  applyTheme(nextTheme);
}

function playerInitials(name) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1
    ? words.slice(0, 2).map((word) => Array.from(word)[0])
    : Array.from(words[0] ?? "").slice(0, 2);
  return letters.length ? `${letters[0]}${letters[1] ?? letters[0]}`.toLocaleUpperCase() : "";
}

function playerById(id) {
  return state.players.find((player) => player.id === id);
}

function activePlayers() {
  return state.players.filter((player) => !player.checkedOut);
}

function pointDifferentialFor(player) {
  return state.matches.reduce((total, match) => {
    const playerIndex = match.playerIds.indexOf(player.id);
    if (playerIndex < 0 || match.gameTo === null) return total;
    const playerWon = (playerIndex < match.teamSize) === (match.winner === "team-a");
    const teamScore = playerWon ? match.gameTo : match.losingScore;
    const opponentScore = playerWon ? match.losingScore : match.gameTo;
    return total + teamScore - opponentScore;
  }, 0);
}

function compareStanding(a, b) {
  const aGames = Math.max(1, a.gamesPlayed);
  const bGames = Math.max(1, b.gamesPlayed);
  const winsDifference = b.wins - a.wins;
  const percentageDifference = b.wins * aGames - a.wins * bGames;
  return (state.rankingMode === "percentage" ? percentageDifference : winsDifference)
    || (state.rankingMode === "percentage" ? winsDifference : percentageDifference)
    || b.gamesPlayed - a.gamesPlayed
    || b.pointDifferential - a.pointDifferential;
}

function rankPlayers(players) {
  const standings = players.map((player) => ({
    ...player,
    gamesPlayed: player.gamesPlayed,
    pointDifferential: pointDifferentialFor(player)
  }));
  const rankedPlayers = standings.filter((player) => player.gamesPlayed >= state.rankingMinGames)
    .sort((a, b) => compareStanding(a, b) || a.name.localeCompare(b.name));
  const unrankedPlayers = standings.filter((player) => player.gamesPlayed < state.rankingMinGames)
    .sort((a, b) => b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name));

  let currentRank = 0;
  const ranked = rankedPlayers.map((player, index) => {
    const previous = rankedPlayers[index - 1];
    const tied = previous && compareStanding(player, previous) === 0;
    if (!tied) currentRank = index + 1;
    return { ...player, rank: currentRank };
  });
  return [...ranked, ...unrankedPlayers.map((player) => ({ ...player, rank: null }))];
}

function renderPlayers() {
  playerList.replaceChildren();
  const activeIds = new Set(state.courts.flatMap((court) => court.playerIds));
  const queuedPlayers = state.players
    .map((player, index) => ({ player, index }))
    .filter(({ player }) => !player.checkedOut && !activeIds.has(player.id));
  queuedPlayers.forEach(({ player, index }) => {
    const item = document.createElement("li");
    item.className = "player-row";

    const avatar = document.createElement("span");
    avatar.className = "player-avatar";
    avatar.textContent = playerInitials(player.name);
    avatar.style.backgroundColor = COLORS[index % COLORS.length];

    const identity = document.createElement("span");
    identity.className = "player-identity";
    const name = document.createElement("span");
    name.className = "player-name";
    name.textContent = player.name;
    identity.append(name);
    if (state.balanceMode && state.setupInProgress) {
      identity.append(makeSkillRating(player, (value) => updatePlayerSkill(player, value)));
    }

    const games = document.createElement("span");
    games.className = "player-games";
    const gamesPlayed = player.gamesPlayed;
    games.textContent = `${gamesPlayed} ${gamesPlayed === 1 ? "game" : "games"}`;

    const actions = document.createElement("span");
    actions.className = "row-actions";

    if (state.setupInProgress) {
      const checkIn = document.createElement("button");
      checkIn.className = `check-in-button${player.checkedIn ? " is-checked-in" : ""}`;
      checkIn.type = "button";
      checkIn.dataset.playerId = player.id;
      checkIn.textContent = player.checkedIn ? "Checked-In" : "Check-In";
      checkIn.setAttribute("aria-label", `${player.checkedIn ? "Uncheck" : "Check in"} ${player.name}`);
      checkIn.setAttribute("aria-pressed", String(player.checkedIn));
      checkIn.addEventListener("click", () => {
        player.checkedIn = !player.checkedIn;
        document.querySelector("#setup-error").textContent = "";
        saveState();
        render();
        [...document.querySelectorAll(".check-in-button")]
          .find((button) => button.dataset.playerId === player.id)?.focus();
      });
      item.append(avatar, identity, games, checkIn, actions);
    } else {
      item.append(avatar, identity, games);
    }

    if (state.setupInProgress) {
      const edit = document.createElement("button");
      edit.className = "icon-button";
      edit.type = "button";
      edit.setAttribute("aria-label", `Edit ${player.name}`);
      edit.title = "Edit player";
      edit.textContent = "✎";
      edit.addEventListener("click", () => openEditDialog(player));

      const remove = document.createElement("button");
      remove.className = "icon-button delete-player";
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${player.name}`);
      remove.title = "Remove player";
      remove.textContent = "×";
      remove.addEventListener("click", () => removePlayer(player.id));

      actions.append(edit, remove);
    }
    playerList.append(item);
  });

  document.querySelector("#player-count").textContent = queuedPlayers.length;
  const checkInAll = document.querySelector("#check-in-all");
  checkInAll.disabled = !state.setupInProgress || state.players.length === 0
    || state.players.every((player) => player.checkedIn);
  const emptyRoster = document.querySelector("#empty-roster");
  emptyRoster.hidden = queuedPlayers.length > 0;
  const noActivePlayers = activePlayers().length === 0;
  emptyRoster.querySelector("p").textContent = noActivePlayers
    ? state.setupInProgress ? "Your crew will show up here." : "No players available."
    : "Everyone is on court.";
  emptyRoster.querySelector("span:last-child").textContent = noActivePlayers
    ? state.setupInProgress ? "Add at least 2 players to get started." : "Check in a player below or use Manage players to add someone."
    : state.setupInProgress ? "Add a player to join the queue." : "Players will return here when a court opens.";
}

function renderCheckedOutPlayers() {
  const panel = document.querySelector("#checked-out-panel");
  const list = document.querySelector("#checked-out-list");
  const players = state.sessionStarted ? state.players.filter((player) => player.checkedOut) : [];
  panel.hidden = players.length === 0;
  document.querySelector("#checked-out-count").textContent = players.length;
  list.replaceChildren();
  players.forEach((player) => {
    const row = document.createElement("li");
    row.className = "checked-out-player";
    const avatar = document.createElement("span");
    avatar.className = "player-avatar";
    avatar.textContent = playerInitials(player.name);
    avatar.setAttribute("aria-hidden", "true");
    const details = document.createElement("span");
    details.className = "checked-out-player-details";
    const name = document.createElement("span");
    name.className = "checked-out-player-name";
    name.textContent = player.name;
    const games = document.createElement("span");
    games.className = "checked-out-player-games";
    games.textContent = `${player.gamesPlayed} ${player.gamesPlayed === 1 ? "game" : "games"} played`;
    details.append(name, games);
    const checkIn = document.createElement("button");
    checkIn.className = "check-in-button";
    checkIn.type = "button";
    checkIn.textContent = "Check in";
    checkIn.setAttribute("aria-label", `Check in ${player.name}`);
    checkIn.addEventListener("click", () => checkInCheckedOutPlayer(player.id));
    row.append(avatar, details, checkIn);
    list.append(row);
  });
}

function formatCourtElapsed(startedAt, now = Date.now()) {
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  const seconds = String(elapsed % 60).padStart(2, "0");
  const minutes = Math.floor(elapsed / 60);
  return minutes < 60
    ? `${minutes}:${seconds}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${seconds}`;
}

function refreshCourtTimers() {
  const now = Date.now();
  document.querySelectorAll(".court-timer-value").forEach((value) => {
    value.textContent = formatCourtElapsed(Number(value.dataset.startedAt), now);
  });
}

function renderCourts() {
  courtGrid.replaceChildren();
  const teamSize = state.format === "singles" ? 1 : 2;
  const playersPerCourt = teamSize * 2;

  state.courts.forEach((court, index) => {
    const assignedPlayers = court.playerIds.map(playerById).filter(Boolean);
    const hasMatch = assignedPlayers.length === playersPerCourt;
    const card = document.createElement("article");
    card.className = `court-card${hasMatch ? " has-match" : " is-empty"}`;

    const head = document.createElement("div");
    head.className = "court-card-head";
    const title = document.createElement("span");
    title.className = "court-title";
    const number = document.createElement("span");
    number.className = "court-number";
    number.textContent = index + 1;
    title.append(number, document.createTextNode(`Court ${index + 1}`));
    if (court.playerIds.length === 0) {
      const available = document.createElement("span");
      available.className = "court-available";
      available.textContent = "Available";
      title.append(available);
    }
    const clear = document.createElement("button");
    clear.className = "court-clear";
    clear.type = "button";
    clear.textContent = "×";
    clear.disabled = court.playerIds.length === 0;
    clear.setAttribute("aria-label", `Empty Court ${index + 1}`);
    clear.title = `Empty Court ${index + 1}`;
    clear.addEventListener("click", () => clearCourt(court.id));
    let courtTimer = null;
    if (hasMatch && court.startedAt) {
      const timer = document.createElement("span");
      timer.className = "court-timer";
      timer.setAttribute("role", "timer");
      timer.setAttribute("aria-label", `Court ${index + 1} elapsed time`);
      const timerIcon = document.createElement("span");
      timerIcon.setAttribute("aria-hidden", "true");
      timerIcon.textContent = "◷";
      const timerValue = document.createElement("span");
      timerValue.className = "court-timer-value";
      timerValue.dataset.startedAt = court.startedAt;
      timerValue.textContent = formatCourtElapsed(court.startedAt);
      timer.append(timerIcon, timerValue);
      courtTimer = timer;
    }
    head.append(title, clear);

    const body = document.createElement("div");
    body.className = "court-card-body";
    if (hasMatch) {
      const match = document.createElement("div");
      match.className = "match-row";
      match.append(makeTeam(assignedPlayers.slice(0, teamSize), "team-a", court.id, index + 1), makeVs(), makeTeam(assignedPlayers.slice(teamSize), "team-b", court.id, index + 1));
      body.append(match);

      const winnerControl = document.createElement("div");
      winnerControl.className = "winner-control";
      const winnerLabel = document.createElement("span");
      winnerLabel.className = "winner-label";
      winnerLabel.textContent = court.winner ? "CHANGE WINNER" : "TAG WINNER";
      const winnerActions = document.createElement("div");
      winnerActions.className = "winner-actions";
      ["team-a", "team-b"].forEach((team) => {
        const winnerButton = document.createElement("button");
        winnerButton.className = `winner-button${court.winner === team ? " is-selected" : ""}`;
        winnerButton.type = "button";
        winnerButton.textContent = `${team === "team-a" ? "Team A" : "Team B"} won`;
        winnerButton.setAttribute("aria-pressed", String(court.winner === team));
        winnerButton.addEventListener("click", () => recordWinner(court.id, team));
        winnerActions.append(winnerButton);
      });
      winnerControl.append(winnerLabel, winnerActions);
      body.append(winnerControl);
    } else {
      const empty = document.createElement("div");
      empty.className = "court-empty";
      const nextIds = state.upNextMatches[0] ?? [];
      const nextReady = state.sessionStarted && court.playerIds.length === 0 && nextIds.length === playersPerCourt;
      if (nextReady) {
        empty.append(makeCourtNextPreview(nextIds, teamSize));
      } else {
        const message = document.createElement("p");
        message.className = "court-empty-message";
        message.textContent = "Not enough available players to prepare Up Next.";
        empty.append(message);
      }
      const actions = document.createElement("div");
      actions.className = "court-empty-actions";
      const startNext = document.createElement("button");
      startNext.className = "primary-button court-start-next";
      startNext.type = "button";
      startNext.textContent = "Start Up Next 1";
      startNext.disabled = !nextReady;
      startNext.addEventListener("click", () => sendUpNextToCourt(court.id));
      const choose = document.createElement("button");
      choose.className = "secondary-button court-choose-players";
      choose.type = "button";
      choose.textContent = "Choose Players";
      choose.disabled = court.playerIds.length > 0 || matchEligiblePlayers().length < playersPerCourt;
      choose.addEventListener("click", () => openChoosePlayersDialog(court.id));
      actions.append(startNext, choose);
      empty.append(actions);
      body.append(empty);
    }

    card.append(head, body);
    if (hasMatch) {
      const foot = document.createElement("div");
      foot.className = "court-card-foot";
      const status = document.createElement("span");
      status.className = "court-status";
      const dot = document.createElement("span");
      dot.className = "status-dot";
      const statusText = court.winner
        ? `${court.winner === "team-a" ? "Team A" : "Team B"} won`
        : "In play";
      status.append(dot, document.createTextNode(statusText));
      foot.append(status);
      if (courtTimer) foot.append(courtTimer);
      card.append(foot);
    }
    courtGrid.append(card);
  });

  document.querySelector("#court-count").textContent = state.courts.length;
  document.querySelector("#remove-court").disabled = state.courts.length <= 1;
  document.querySelector("#game-court-count").textContent = state.courts.length;
  const gameRemoveCourt = document.querySelector("#game-remove-court");
  const canRemoveEmptyCourt = state.courts.length > 1
    && state.courts.some((court) => court.playerIds.length === 0);
  gameRemoveCourt.disabled = !canRemoveEmptyCourt;
  gameRemoveCourt.title = canRemoveEmptyCourt ? "Remove an empty court" : "Empty a court before removing it";
  const amount = state.format === "singles" ? 2 : 4;
  document.querySelector("#setup-hint-text").textContent = `Add at least ${amount} players to fill a ${state.format === "singles" ? "singles" : "doubles"} court.`;
  document.querySelectorAll(".format-option").forEach((button) => {
    const selected = button.dataset.format === state.format;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelector("#balance-mode").checked = state.balanceMode;
  document.querySelector("#setup-hint-text").textContent += state.balanceMode
    ? " Select the stars under each player's name to balance matchups."
    : "";
}

function makeCourtNextPreview(playerIds, teamSize) {
  const preview = document.createElement("div");
  preview.className = "court-next-preview";
  [playerIds.slice(0, teamSize), playerIds.slice(teamSize)].forEach((teamIds, index) => {
    const team = document.createElement("div");
    team.className = "court-next-team";
    teamIds.forEach((id) => {
      const name = document.createElement("span");
      name.textContent = playerById(id)?.name ?? "";
      team.append(name);
    });
    if (index > 0) preview.append(makeVs());
    preview.append(team);
  });
  return preview;
}

function makeMatchActionIcon(pathData) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function matchRowValues(match) {
  const winnerTeam = match.winner === "team-a" ? 0 : 1;
  const winnerNames = match.playerNames.slice(winnerTeam * match.teamSize, (winnerTeam + 1) * match.teamSize);
  const loserNames = match.playerNames.slice((1 - winnerTeam) * match.teamSize, (2 - winnerTeam) * match.teamSize);
  const values = [
    { className: "match-number", text: String(match.number) },
    { className: "match-winner", text: winnerNames.join(" & ") },
    { className: "match-loser", text: loserNames.join(" & ") }
  ];
  if (state.recordScores) {
    values.push({ className: "match-score", text: match.gameTo === null ? "—" : `${match.gameTo}–${match.losingScore}` });
  }
  return values;
}

function renderMatchLog() {
  const list = document.querySelector("#match-log-list");
  const empty = document.querySelector("#match-log-empty");
  const query = document.querySelector("#match-search").value.trim().toLocaleLowerCase();
  list.replaceChildren();
  const matches = [...state.matches].reverse().filter((match) => {
    if (!query) return true;
    const searchText = [
      match.number,
      ...match.playerNames,
      ...(match.gameTo === null ? [] : [
        match.gameTo,
        match.losingScore,
        `${match.gameTo}-${match.losingScore}`,
        `${match.gameTo}–${match.losingScore}`
      ])
    ].join(" ").toLocaleLowerCase();
    return searchText.includes(query);
  });
  empty.hidden = matches.length > 0;
  empty.textContent = query ? "No matches found." : "Completed games will appear here.";
  matches.forEach((match) => {
    const row = document.createElement("tr");
    matchRowValues(match).forEach(({ className, text }) => {
      const cell = document.createElement("td");
      cell.className = className;
      cell.textContent = text;
      row.append(cell);
    });

    const actions = document.createElement("td");
    actions.className = "match-actions";
    const swap = document.createElement("button");
    swap.className = "match-action";
    swap.type = "button";
    swap.title = "Swap winner";
    swap.setAttribute("aria-label", `Swap winner for Match ${match.number}`);
    swap.append(makeMatchActionIcon("M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"));
    swap.addEventListener("click", () => swapMatchWinner(match.id));
    const remove = document.createElement("button");
    remove.className = "match-action match-delete";
    remove.type = "button";
    remove.title = "Delete Match";
    remove.setAttribute("aria-label", `Delete Match ${match.number}`);
    remove.append(makeMatchActionIcon("M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v7M14 10v7"));
    remove.addEventListener("click", () => confirmAction(
      `Delete Match ${match.number}?`,
      "This will remove the match from the log and update player records.",
      () => deleteMatch(match.id),
      "Delete Match"
    ));
    actions.append(swap, remove);
    row.append(actions);
    list.append(row);
  });
}

function renderSummaryMatchLog() {
  const list = document.querySelector("#summary-match-list");
  const empty = document.querySelector("#summary-match-empty");
  list.replaceChildren();
  empty.hidden = state.matches.length > 0;
  empty.textContent = "No matches were recorded.";
  [...state.matches].reverse().forEach((match) => {
    const row = document.createElement("tr");
    matchRowValues(match).forEach(({ className, text }) => {
      const cell = document.createElement("td");
      cell.className = className;
      cell.textContent = text;
      row.append(cell);
    });
    list.append(row);
  });
}

function makeTeam(players, className, courtId, courtNumber) {
  const team = document.createElement("div");
  team.className = `team ${className}`;
  players.forEach((player) => {
    const entry = document.createElement("button");
    entry.className = "team-player";
    entry.type = "button";
    entry.setAttribute("aria-label", `Change ${player.name} on Court ${courtNumber}`);
    entry.title = `Change ${player.name}`;
    entry.addEventListener("click", () => openReplaceDialog(courtId, player.id));
    const avatar = document.createElement("span");
    avatar.className = "mini-avatar";
    avatar.textContent = playerInitials(player.name);
    const name = document.createElement("span");
    name.className = "team-player-name";
    name.textContent = player.name;
    const identity = document.createElement("span");
    identity.className = "team-player-identity";
    identity.append(name);
    const change = document.createElement("span");
    change.className = "team-player-change";
    change.setAttribute("aria-hidden", "true");
    change.textContent = "↻";
    entry.append(avatar, identity, change);
    team.append(entry);
  });
  return team;
}

function makeVs() {
  const label = document.createElement("span");
  label.className = "vs";
  label.textContent = "VS";
  return label;
}

function recordWinner(courtId, winner) {
  const court = state.courts.find((item) => item.id === courtId);
  const playersPerCourt = state.format === "singles" ? 2 : 4;
  if (!court || (winner !== "team-a" && winner !== "team-b") || court.playerIds.length !== playersPerCourt) return;
  if (!state.recordScores) {
    const existing = state.matches.find((match) => match.id === court.matchId);
    if (existing?.winner === winner) {
      clearCourt(court.id);
      return;
    }
    if (existing) {
      applyMatchRecord(existing, -1);
      existing.winner = winner;
      applyMatchRecord(existing, 1);
    } else {
      const players = court.playerIds.map(playerById).filter(Boolean);
      if (players.length !== playersPerCourt) return;
      const match = {
        id: makeId(),
        number: state.nextMatchNumber,
        courtId: court.id,
        playerIds: players.map((player) => player.id),
        playerNames: players.map((player) => player.name),
        teamSize: playersPerCourt / 2,
        winner,
        gameTo: null,
        losingScore: null
      };
      state.matches.push(match);
      state.nextMatchNumber += 1;
      court.matchId = match.id;
      applyMatchRecord(match, 1);
    }
    clearCourt(court.id);
    return;
  }
  activeRecord = {
    courtId,
    winner,
    gameTo: 11,
    losingScore: null,
    legacyWinner: !state.matches.some((match) => match.id === court.matchId) ? court.winner : null
  };
  const previous = state.matches.find((match) => match.id === court.matchId);
  if (previous) {
    activeRecord.gameTo = previous.gameTo;
    activeRecord.losingScore = previous.losingScore;
  }
  renderRecordDialog();
  recordDialog.showModal();
}

function renderRecordDialog() {
  const court = state.courts.find((item) => item.id === activeRecord?.courtId);
  if (!court || !activeRecord) return;
  const teamSize = state.format === "singles" ? 1 : 2;
  const teams = [
    court.playerIds.slice(0, teamSize).map(playerById).filter(Boolean),
    court.playerIds.slice(teamSize).map(playerById).filter(Boolean)
  ];
  const container = document.querySelector("#record-teams");
  container.replaceChildren();
  teams.forEach((teamPlayers, index) => {
    const team = index === 0 ? "team-a" : "team-b";
    const winning = activeRecord.winner === team;
    const row = document.createElement("div");
    row.className = `record-team${winning ? " is-winning" : ""}`;
    const badge = document.createElement("span");
    badge.className = `record-badge${winning ? " is-win" : ""}`;
    badge.textContent = winning ? "WIN" : "LOSE";
    const names = document.createElement("span");
    names.className = "record-team-names";
    names.textContent = teamPlayers.map((player) => player.name).join(" & ");
    const score = document.createElement("strong");
    score.className = "record-team-score";
    score.textContent = winning ? String(activeRecord.gameTo) : activeRecord.losingScore === null ? "—" : String(activeRecord.losingScore);
    row.append(badge, names, score);
    container.append(row);
  });
  const targets = document.querySelector("#game-targets");
  targets.replaceChildren();
  GAME_TARGETS.forEach((target) => {
    const button = document.createElement("button");
    button.className = `record-choice${activeRecord.gameTo === target ? " is-selected" : ""}`;
    button.type = "button";
    button.textContent = `${activeRecord.gameTo === target ? "✓ " : ""}${target}`;
    button.setAttribute("aria-pressed", String(activeRecord.gameTo === target));
    button.addEventListener("click", () => {
      activeRecord.gameTo = target;
      if (!isValidLosingScore(activeRecord.losingScore, target)) {
        activeRecord.losingScore = null;
      }
      renderRecordDialog();
    });
    targets.append(button);
  });
  const losingScores = document.querySelector("#losing-scores");
  losingScores.replaceChildren();
  for (let score = 0; score < activeRecord.gameTo; score += 1) {
    const button = document.createElement("button");
    button.className = `record-choice${activeRecord.losingScore === score ? " is-selected" : ""}`;
    button.type = "button";
    button.textContent = String(score);
    button.setAttribute("aria-pressed", String(activeRecord.losingScore === score));
    button.addEventListener("click", () => {
      activeRecord.losingScore = score;
      renderRecordDialog();
    });
    losingScores.append(button);
  }
  document.querySelector("#record-match-form button[type='submit']").disabled = !isValidLosingScore(activeRecord.losingScore, activeRecord.gameTo);
}

function applyMatchRecord(match, amount) {
  match.playerIds.forEach((playerId, index) => {
    const player = playerById(playerId);
    if (!player) return;
    const playerWon = (index < match.teamSize) === (match.winner === "team-a");
    const result = playerWon ? "wins" : "losses";
    player[result] = Math.max(0, player[result] + amount);
    player.gamesPlayed = Math.max(0, player.gamesPlayed + amount);
  });
}

function saveMatchResult() {
  if (!activeRecord || !GAME_TARGETS.includes(activeRecord.gameTo)
    || !isValidLosingScore(activeRecord.losingScore, activeRecord.gameTo)) return;
  const court = state.courts.find((item) => item.id === activeRecord.courtId);
  if (!court) return;
  const existing = state.matches.find((match) => match.id === court.matchId);
  if (existing) {
    applyMatchRecord(existing, -1);
    existing.winner = activeRecord.winner;
    existing.gameTo = activeRecord.gameTo;
    existing.losingScore = activeRecord.losingScore;
    applyMatchRecord(existing, 1);
  } else {
    const teamSize = state.format === "singles" ? 1 : 2;
    const players = court.playerIds.map(playerById).filter(Boolean);
    if (players.length !== teamSize * 2) return;
    const match = {
      id: makeId(),
      number: state.nextMatchNumber,
      courtId: court.id,
      playerIds: players.map((player) => player.id),
      playerNames: players.map((player) => player.name),
      teamSize,
      winner: activeRecord.winner,
      gameTo: activeRecord.gameTo,
      losingScore: activeRecord.losingScore
    };
    state.matches.push(match);
    state.nextMatchNumber += 1;
    court.matchId = match.id;
    if (activeRecord.legacyWinner) {
      match.winner = activeRecord.legacyWinner;
      applyMatchRecord(match, -1);
      match.winner = activeRecord.winner;
    }
    applyMatchRecord(match, 1);
  }
  activeRecord = null;
  recordDialog.close();
  clearCourt(court.id);
}

function swapMatchWinner(matchId) {
  const match = state.matches.find((entry) => entry.id === matchId);
  if (!match) return;
  applyMatchRecord(match, -1);
  match.winner = match.winner === "team-a" ? "team-b" : "team-a";
  applyMatchRecord(match, 1);
  const court = state.courts.find((entry) => entry.matchId === match.id);
  if (court) court.winner = match.winner;
  saveState();
  render();
}

function deleteMatch(matchId) {
  const index = state.matches.findIndex((entry) => entry.id === matchId);
  if (index < 0) return;
  const [match] = state.matches.splice(index, 1);
  applyMatchRecord(match, -1);
  const court = state.courts.find((entry) => entry.matchId === match.id);
  if (court) {
    court.matchId = null;
    court.winner = null;
  }
  saveState();
  render();
}

function confirmAction(title, message, action, confirmLabel) {
  document.querySelector("#confirm-title").textContent = title;
  document.querySelector("#confirm-message").textContent = message;
  document.querySelector("#accept-confirm").textContent = confirmLabel;
  pendingConfirmation = action;
  confirmDialog.showModal();
}

function renderResults(list = document.querySelector("#results-list")) {
  list.replaceChildren();
  if (state.players.length === 0) {
    const empty = document.createElement("li");
    empty.className = "results-empty";
    empty.textContent = "No players to show in the results.";
    list.append(empty);
    return;
  }

  const rankedPlayers = rankPlayers(state.players);
  const recordCounts = new Map();
  rankedPlayers.forEach((player) => {
    const record = `${player.wins}:${player.gamesPlayed}`;
    recordCounts.set(record, (recordCounts.get(record) || 0) + 1);
  });

  rankedPlayers.forEach((player) => {
    const checkedOut = player.checkedOut === true;
    const place = player.rank;
    const item = document.createElement("li");
    item.className = "result-row";
    if (checkedOut) item.classList.add("result-checked-out");
    if (place === null) item.classList.add("result-unranked");
    if (place !== null && place <= 3) {
      item.classList.add(`result-place-${place}`);
    }

    const rank = document.createElement("span");
    rank.className = "result-rank";
    const medals = ["🥇", "🥈", "🥉"];
    rank.textContent = place === null ? "-" : place <= medals.length ? medals[place - 1] : String(place);
    rank.classList.toggle("result-rank-medal", place !== null && place <= medals.length);
    rank.setAttribute("aria-label", `${place === null
      ? `Unranked until ${state.rankingMinGames} games played` : `Place ${place}`}${checkedOut ? ", checked out" : ""}`);

    const playerInfo = document.createElement("div");
    playerInfo.className = "result-player-info";
    const name = document.createElement("span");
    name.className = "result-name";
    name.textContent = player.name;

    const gamesPlayed = player.gamesPlayed;
    const winRate = gamesPlayed ? Math.round((player.wins / gamesPlayed) * 100) : 0;
    const metrics = document.createElement("span");
    metrics.className = "result-metrics";
    metrics.textContent = `${state.rankingMode === "wins" ? `${winRate}% win rate` : `${player.wins} ${player.wins === 1 ? "win" : "wins"}`} · ${gamesPlayed} ${gamesPlayed === 1 ? "game" : "games"}`;
    if (place === null) {
      metrics.textContent += ` · Ranked after ${state.rankingMinGames} games`;
    } else if (recordCounts.get(`${player.wins}:${player.gamesPlayed}`) > 1) {
      metrics.textContent += ` · Point differential: ${player.pointDifferential > 0 ? "+" : ""}${player.pointDifferential}`;
    }
    if (checkedOut) metrics.textContent += " · Checked out";
    playerInfo.append(name, metrics);

    const primaryMetric = document.createElement("span");
    primaryMetric.className = "result-primary-metric";
    primaryMetric.textContent = state.rankingMode === "wins"
      ? `${player.wins} ${player.wins === 1 ? "Win" : "Wins"}` : `${winRate}% Win rate`;

    item.append(rank, playerInfo, primaryMetric);
    if (state.sessionEnded && list.id === "summary-results-list") {
      const open = document.createElement("button");
      open.className = "result-row-open";
      open.type = "button";
      open.setAttribute("aria-label", `View stats and game history for ${player.name}`);
      open.setAttribute("aria-haspopup", "dialog");
      open.addEventListener("click", () => {
        const history = state.matches.flatMap((match) => {
          const slot = match.playerIds.indexOf(player.id);
          return slot < 0 ? [] : [{
            number: match.number,
            teamSize: match.teamSize,
            winnerTeam: match.winner === "team-a" ? 0 : 1,
            playerNames: match.playerNames,
            gameTo: match.gameTo,
            losingScore: match.losingScore,
            slot
          }];
        });
        openPlayerStatsDialog({ ...player, rankingMinGames: state.rankingMinGames }, history);
      });
      item.classList.add("is-clickable");
      item.append(open);
    }
    list.append(item);
  });
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function selectFairPlayers(eligiblePlayers, amount, previousPlayers = new Set()) {
  return shuffle(eligiblePlayers)
    .sort((a, b) => a.gamesPlayed - b.gamesPlayed
      || Number(previousPlayers.has(a.id)) - Number(previousPlayers.has(b.id)))
    .slice(0, amount);
}

function sameTeamSet(first, second) {
  return first.length === second.length && first.every((id) => second.includes(id));
}

function teamSetKey(ids) {
  return [...ids].sort().join("|");
}

function teamPairings(ids) {
  if (ids.length === 2) return [[ids, []]];
  if (ids.length === 4) {
    return [
      [[ids[0], ids[1]], [ids[2], ids[3]]],
      [[ids[0], ids[2]], [ids[1], ids[3]]],
      [[ids[0], ids[3]], [ids[1], ids[2]]]
    ];
  }
  return [];
}

function candidateMatchScore(ids, teamSize, generatedMatches) {
  let score = 0;
  const teams = [ids.slice(0, teamSize), ids.slice(teamSize)];
  const historical = [
    ...state.matches,
    ...generatedMatches.map((playerIds) => ({ teamSize, playerIds }))
  ];
  historical.forEach((match) => {
    if (match.teamSize !== teamSize) return;
    const previousTeams = [
      match.playerIds.slice(0, teamSize),
      match.playerIds.slice(teamSize)
    ];
    teams.forEach((team) => {
      if (teamSize > 1 && previousTeams.some((previous) => sameTeamSet(team, previous))) score += 10;
    });
    if ((sameTeamSet(teams[0], previousTeams[0]) && sameTeamSet(teams[1], previousTeams[1]))
      || (sameTeamSet(teams[0], previousTeams[1]) && sameTeamSet(teams[1], previousTeams[0]))) {
      score += 100;
    }
  });
  return score * 1000 + ids.reduce((total, id) => total + (playerById(id)?.gamesPlayed ?? 0), 0);
}

function skillGap(ids, teamSize) {
  const teamTotal = (teamIds) => teamIds.reduce((total, id) =>
    total + validSkill(playerById(id)?.skill), 0);
  return Math.abs(teamTotal(ids.slice(0, teamSize)) - teamTotal(ids.slice(teamSize)));
}

function bestMatchFromPool(pool, amount, generatedMatches = []) {
  const teamSize = amount / 2;
  let bestIds = null;
  let bestGap = Infinity;
  let bestScore = Infinity;
  candidatePlayerSets(pool, amount).forEach((selected) => {
    candidateTeamOrientations(selected.map((player) => player.id), teamSize).forEach((ids) => {
      const gap = state.balanceMode ? skillGap(ids, teamSize) : 0;
      const score = candidateMatchScore(ids, teamSize, generatedMatches);
      if (gap < bestGap || (gap === bestGap && score < bestScore)) {
        bestGap = gap;
        bestScore = score;
        bestIds = ids;
      }
    });
  });
  return bestIds;
}

function bestOrientation(ids, teamSize, excludedIds = null) {
  let options = candidateTeamOrientations(ids, teamSize)
    .filter((candidate) => !excludedIds || teamSize === 1
      || (!sameTeamSet(candidate.slice(0, teamSize), excludedIds.slice(0, teamSize))
        && !sameTeamSet(candidate.slice(0, teamSize), excludedIds.slice(teamSize))));
  if (state.balanceMode && excludedIds) {
    const currentGap = skillGap(ids, teamSize);
    options = options.filter((candidate) => skillGap(candidate, teamSize) <= currentGap);
  }
  if (options.length === 0) return ids;
  const generatedMatches = state.upNextMatches.filter((match) => match !== excludedIds);
  return options.reduce((best, candidate) => {
    const gap = state.balanceMode ? skillGap(candidate, teamSize) : 0;
    const bestGap = state.balanceMode ? skillGap(best, teamSize) : 0;
    return gap < bestGap || (gap === bestGap
      && candidateMatchScore(candidate, teamSize, generatedMatches) < candidateMatchScore(best, teamSize, generatedMatches))
      ? candidate : best;
  });
}

function candidateTeamOrientations(ids, teamSize) {
  if (teamSize === 1) return [ids, [...ids].reverse()];
  const pairings = teamPairings(ids);
  const orientations = [];
  pairings.forEach(([teamA, teamB]) => {
    orientations.push([...teamA, ...teamB]);
    orientations.push([...teamB, ...teamA]);
  });
  return orientations;
}

function candidatePlayerSets(pool, amount) {
  const candidates = [];
  const fair = selectFairPlayers(pool, amount);
  candidates.push(fair);

  if (pool.length <= 12) {
    const addCombinations = (start, chosen) => {
      if (chosen.length === amount) {
        candidates.push([...chosen]);
        return;
      }
      for (let index = start; index <= pool.length - (amount - chosen.length); index += 1) {
        chosen.push(pool[index]);
        addCombinations(index + 1, chosen);
        chosen.pop();
      }
    };
    addCombinations(0, []);
  } else {
    for (let attempt = 0; attempt < 96; attempt += 1) {
      candidates.push(shuffle(pool).slice(0, amount));
    }
  }
  return candidates.filter((candidate, index, all) =>
    all.findIndex((other) => teamSetKey(candidate.map((player) => player.id).sort()) === teamSetKey(other.map((player) => player.id).sort())) === index
  );
}

function buildUpNext(fillAll = false) {
  const previous = JSON.stringify(state.upNextMatches);
  const amount = state.format === "singles" ? 2 : 4;
  let pool = matchEligiblePlayers();
  const count = state.sessionStarted
    ? (fillAll ? Math.floor(pool.length / amount) : Math.min(1, Math.floor(pool.length / amount)))
    : 0;
  const matches = [];
  for (let index = 0; index < count; index += 1) {
    const bestIds = bestMatchFromPool(pool, amount, matches);
    if (!bestIds) break;
    matches.push(bestIds);
    const selectedIds = new Set(bestIds);
    pool = pool.filter((player) => !selectedIds.has(player.id));
  }
  state.upNextMatches = matches;
}

function availableForNewUpNext() {
  const scheduledIds = new Set(state.upNextMatches.flat());
  return matchEligiblePlayers().filter((player) => !scheduledIds.has(player.id));
}

function addUpNextMatch() {
  const amount = state.format === "singles" ? 2 : 4;
  const pool = availableForNewUpNext();
  if (!state.sessionStarted || pool.length < amount) return;
  const ids = state.balanceMode
    ? bestMatchFromPool(pool, amount, state.upNextMatches)
    : shuffle(selectFairPlayers(pool, amount)).map((player) => player.id);
  if (!ids) return;
  state.upNextMatches.push(ids);
  saveState();
  render();
}

function rebuildUpNextMatch(matchIndex) {
  const ids = state.upNextMatches[matchIndex];
  if (!ids || ids.length < 2) return;
  const teamSize = state.format === "singles" ? 1 : 2;
  if (state.balanceMode) {
    state.upNextMatches[matchIndex] = bestOrientation(ids, teamSize, ids);
    saveState();
    render();
    return;
  }
  const currentTeam = new Set(ids.slice(0, teamSize));
  let shuffled = shuffle(ids);
  for (let attempt = 0; attempt < 8 && shuffled.slice(0, teamSize).every((id) => currentTeam.has(id)); attempt += 1) {
    shuffled = shuffle(ids);
  }
  if (shuffled.slice(0, teamSize).every((id) => currentTeam.has(id))) {
    shuffled = [...ids.slice(1), ids[0]];
  }
  state.upNextMatches[matchIndex] = shuffled;
  saveState();
  render();
}

function removeUpNextMatch(matchIndex) {
  if (matchIndex < 1 || matchIndex >= state.upNextMatches.length) return;
  state.upNextMatches.splice(matchIndex, 1);
  saveState();
  render();
}

function ensureUpNext() {
  const previous = JSON.stringify(state.upNextMatches);
  if (!state.sessionStarted) {
    state.upNextMatches = [];
    return previous !== "[]";
  }
  const amount = state.format === "singles" ? 2 : 4;
  const availableIds = new Set(matchEligiblePlayers().map((player) => player.id));
  const usedIds = new Set();
  state.upNextMatches = state.upNextMatches.filter((ids) => {
    if (ids.length !== amount || new Set(ids).size !== amount
      || !ids.every((id) => availableIds.has(id) && !usedIds.has(id))) return false;
    ids.forEach((id) => usedIds.add(id));
    return true;
  });
  if (state.upNextMatches.length === 0 && availableIds.size >= amount) buildUpNext();
  return JSON.stringify(state.upNextMatches) !== previous;
}

function getUpNextCourt(matchIndex = 0) {
  const available = state.courts.filter((court) => court.playerIds.length === 0);
  return available.length ? available[matchIndex % available.length] : null;
}

function upNextHistory(ids, teamSize) {
  const teams = [ids.slice(0, teamSize), ids.slice(teamSize)];
  const sameTeam = (first, second) => first.length === second.length
    && first.every((id) => second.includes(id));
  const together = [0, 0];
  let rematches = 0;
  state.matches.forEach((match) => {
    if (match.teamSize !== teamSize) return;
    const previousTeams = [
      match.playerIds.slice(0, teamSize),
      match.playerIds.slice(teamSize)
    ];
    if (teamSize > 1) {
      teams.forEach((team, index) => {
        if (previousTeams.some((previous) => sameTeam(team, previous))) together[index] += 1;
      });
    }
    if ((sameTeam(teams[0], previousTeams[0]) && sameTeam(teams[1], previousTeams[1]))
      || (sameTeam(teams[0], previousTeams[1]) && sameTeam(teams[1], previousTeams[0]))) {
      rematches += 1;
    }
  });
  return { together, rematches };
}

function renderUpNext() {
  const list = document.querySelector("#up-next-list");
  list.replaceChildren();
  const amount = state.format === "singles" ? 2 : 4;
  const matches = state.upNextMatches;
  document.querySelector("#rebuild-all-up-next").disabled = !state.sessionStarted
    || matchEligiblePlayers().length < amount;
  document.querySelector("#add-up-next-match").disabled = !state.sessionStarted
    || availableForNewUpNext().length < amount;
  if (matches.length === 0) {
    const card = document.createElement("section");
    card.className = "up-next-panel panel";
    const heading = document.createElement("div");
    heading.className = "up-next-heading";
    const title = document.createElement("h2");
    title.textContent = "Up Next ";
    const count = document.createElement("span");
    count.className = "count-pill";
    count.textContent = "0";
    title.append(count);
    heading.append(title);
    const empty = document.createElement("p");
    empty.className = "up-next-empty";
    empty.textContent = "Not enough available players to build the next match.";
    card.append(heading, empty);
    list.append(card);
    return;
  }

  matches.forEach((ids, matchIndex) => {
    const teamSize = amount / 2;
    const history = upNextHistory(ids, teamSize);
    const card = document.createElement("section");
    card.className = "up-next-panel panel";
    const heading = document.createElement("div");
    heading.className = "up-next-heading";
    const title = document.createElement("h2");
    title.textContent = "Up Next ";
    const count = document.createElement("span");
    count.className = "count-pill";
    count.textContent = matchIndex + 1;
    title.append(count);
    if (history.rematches > 0) {
      const rematch = document.createElement("span");
      rematch.className = "up-next-rematch";
      rematch.textContent = `Rematch${history.rematches > 1 ? ` ×${history.rematches}` : ""}`;
      rematch.title = `These teams have faced each other ${history.rematches} ${history.rematches === 1 ? "time" : "times"} this session.`;
      title.append(rematch);
    }
    const rebuild = document.createElement("button");
    rebuild.className = "up-next-rebuild";
    rebuild.type = "button";
    rebuild.textContent = "↻ Rebuild";
    rebuild.addEventListener("click", () => rebuildUpNextMatch(matchIndex));
    const headingActions = document.createElement("div");
    headingActions.className = "up-next-heading-actions";
    headingActions.append(rebuild);
    if (matchIndex > 0) {
      const remove = document.createElement("button");
      remove.className = "up-next-remove";
      remove.type = "button";
      remove.textContent = "×";
      remove.title = `Remove Up Next ${matchIndex + 1}`;
      remove.setAttribute("aria-label", remove.title);
      remove.addEventListener("click", () => removeUpNextMatch(matchIndex));
      headingActions.append(remove);
    }
    heading.append(title, headingActions);

    const match = document.createElement("div");
    match.className = "up-next-match";
    const teamA = document.createElement("div");
    const teamB = document.createElement("div");
    teamA.className = "up-next-team team-a";
    teamB.className = "up-next-team team-b";
    [teamA, teamB].forEach((team, index) => {
      const labelRow = document.createElement("div");
      labelRow.className = "up-next-team-label-row";
      const label = document.createElement("span");
      label.className = "up-next-team-label";
      label.textContent = index === 0 ? "TEAM A" : "TEAM B";
      labelRow.append(label);
      if (history.together[index] > 0) {
        const paired = document.createElement("span");
        paired.className = "up-next-history-badge";
        paired.textContent = `Played together${history.together[index] > 1 ? ` ×${history.together[index]}` : ""}`;
        paired.title = `These players teamed up ${history.together[index]} ${history.together[index] === 1 ? "time" : "times"} this session.`;
        labelRow.append(paired);
      }
      team.append(labelRow);
    });
    ids.forEach((id, index) => {
      const player = playerById(id);
      const row = document.createElement("button");
      row.className = "up-next-player";
      row.type = "button";
      row.setAttribute("aria-label", `Change ${player.name} in Up Next ${matchIndex + 1}`);
      row.title = `Change ${player.name}`;
      row.addEventListener("click", () => openChangeUpNextDialog(matchIndex, id));
      const avatar = document.createElement("span");
      avatar.className = "up-next-avatar";
      avatar.textContent = playerInitials(player.name);
      avatar.setAttribute("aria-hidden", "true");
      const name = document.createElement("strong");
      name.textContent = player.name;
      const identity = document.createElement("span");
      identity.className = "up-next-player-identity";
      identity.append(name);
      const changeIcon = document.createElement("span");
      changeIcon.className = "up-next-player-change";
      changeIcon.textContent = "↻";
      changeIcon.setAttribute("aria-hidden", "true");
      row.append(avatar, identity, changeIcon);
      (index < amount / 2 ? teamA : teamB).append(row);
    });
    match.append(teamA, teamB);

    const targetCourt = getUpNextCourt(matchIndex);
    card.append(heading, match);
    if (targetCourt) {
      const actions = document.createElement("div");
      actions.className = "up-next-actions";
      const send = document.createElement("button");
      send.className = "primary-button";
      send.type = "button";
      send.textContent = `Send to Court ${state.courts.indexOf(targetCourt) + 1}`;
      send.addEventListener("click", () => sendUpNext(matchIndex));
      actions.append(send);
      card.append(actions);
    }
    list.append(card);
  });
}

function openChangeUpNextDialog(matchIndex, currentId) {
  const ids = state.upNextMatches[matchIndex];
  const currentPlayer = playerById(currentId);
  if (!ids?.includes(currentId) || !currentPlayer) return;
  const replacements = matchEligiblePlayers().filter((player) => player.id !== currentId);
  if (replacements.length === 0) return;

  changingUpNext = { matchIndex, currentId };
  document.querySelector("#change-up-next-title").textContent = `Change ${currentPlayer.name} in Up Next ${matchIndex + 1}`;
  const replacement = document.querySelector("#change-up-next-replacement");
  replacement.replaceChildren();
  replacements.forEach((player) => {
    const option = document.createElement("option");
    option.value = player.id;
    const otherIndex = state.upNextMatches.findIndex((match) => match.includes(player.id));
    option.textContent = otherIndex < 0 ? player.name : `${player.name} (Up Next ${otherIndex + 1})`;
    replacement.append(option);
  });
  changeUpNextDialog.showModal();
  replacement.focus();
}

function changeUpNextPlayer(matchIndex, currentId, replacementId) {
  const ids = state.upNextMatches[matchIndex];
  const slot = ids?.indexOf(currentId) ?? -1;
  const availableIds = new Set(matchEligiblePlayers().map((player) => player.id));
  if (slot < 0 || currentId === replacementId || !availableIds.has(replacementId)) return false;

  const sameMatchSlot = ids.indexOf(replacementId);
  if (sameMatchSlot >= 0) {
    ids[sameMatchSlot] = currentId;
  } else {
    const otherIndex = state.upNextMatches.findIndex((match, index) => index !== matchIndex && match.includes(replacementId));
    if (otherIndex >= 0) {
      const other = state.upNextMatches[otherIndex];
      other[other.indexOf(replacementId)] = currentId;
    }
  }
  ids[slot] = replacementId;
  saveState();
  render();
  return true;
}

function availableReplacementPlayers() {
  const assigned = new Set(state.courts.flatMap((court) => court.playerIds));
  return activePlayers().filter((player) => !assigned.has(player.id)
    && (state.gameLimit === null || player.gamesPlayed < state.gameLimit));
}

function matchEligiblePlayers() {
  return availableReplacementPlayers().filter((player) => !state.balanceMode || validSkill(player.skill) > 0);
}

function openReplaceDialog(courtId, playerId) {
  const court = state.courts.find((item) => item.id === courtId);
  const player = playerById(playerId);
  if (!court?.playerIds.includes(playerId) || !player) return;

  activeReplacement = { courtId, playerId };
  const courtNumber = state.courts.indexOf(court) + 1;
  document.querySelector("#replace-description").textContent = `Replace ${player.name} on Court ${courtNumber}. The other players will stay in place.`;

  const select = document.querySelector("#replacement-player");
  select.replaceChildren();
  const available = matchEligiblePlayers().sort((a, b) => a.name.localeCompare(b.name));
  available.forEach((candidate) => {
    const option = document.createElement("option");
    option.value = candidate.id;
    option.textContent = candidate.name;
    select.append(option);
  });
  const empty = available.length === 0;
  select.disabled = empty;
  document.querySelector("#replace-empty").hidden = !empty;
  document.querySelector("#random-replacement").disabled = empty;
  document.querySelector("#save-replacement").disabled = empty;
  replaceDialog.showModal();
  if (!empty) select.focus();
}

function replaceCourtPlayer(courtId, playerId, replacementId) {
  const court = state.courts.find((item) => item.id === courtId);
  const slot = court?.playerIds.indexOf(playerId) ?? -1;
  if (slot < 0 || !matchEligiblePlayers().some((player) => player.id === replacementId)) return false;

  const completed = Boolean(court.winner || state.matches.some((match) => match.id === court.matchId));
  court.playerIds[slot] = replacementId;
  court.winner = null;
  court.matchId = null;
  if (completed) court.round += 1;
  showNotice("");
  saveState();
  render();
  return true;
}

function randomizeAll() {
  const amount = state.format === "singles" ? 2 : 4;
  if (!state.recordScores) {
    state.courts.forEach((court) => {
      if (court.matchId || court.playerIds.length !== amount) return;
      court.playerIds.forEach((playerId) => {
        const player = playerById(playerId);
        if (player) player.gamesPlayed += 1;
      });
    });
  }
  let pool = activePlayers().filter((player) => (state.gameLimit === null || player.gamesPlayed < state.gameLimit)
    && (!state.balanceMode || validSkill(player.skill) > 0));
  let filled = 0;
  const generatedMatches = [];
  state.courts.forEach((court) => {
    const completed = Boolean(court.winner || state.matches.some((match) => match.id === court.matchId));
    court.winner = null;
    court.matchId = null;
    if (pool.length >= amount) {
      const ids = state.balanceMode
        ? bestMatchFromPool(pool, amount, generatedMatches)
        : shuffle(selectFairPlayers(pool, amount)).map((player) => player.id);
      const selectedIds = new Set(ids);
      pool = pool.filter((player) => !selectedIds.has(player.id));
      court.playerIds = ids;
      generatedMatches.push(ids);
      court.startedAt = Date.now();
      if (court.round === 0 || completed) court.round += 1;
      filled += 1;
    } else {
      court.playerIds = [];
      court.startedAt = null;
    }
  });
  const shortfall = state.courts.length - filled;
  if (shortfall > 0) {
    showNotice(`Not enough players to fill every court. ${filled} ${filled === 1 ? "court was" : "courts were"} randomized.`);
  } else {
    showNotice("");
  }
  saveState();
  render();
}

function clearCourt(courtId) {
  const court = state.courts.find((item) => item.id === courtId);
  if (!court || court.playerIds.length === 0) return;
  court.playerIds = [];
  court.winner = null;
  court.matchId = null;
  court.startedAt = null;
  saveState();
  render();
}

function openChoosePlayersDialog(courtId) {
  const court = state.courts.find((item) => item.id === courtId);
  const amount = state.format === "singles" ? 2 : 4;
  const available = matchEligiblePlayers();
  if (!court || court.playerIds.length > 0 || available.length < amount) return;

  choosingCourtId = courtId;
  document.querySelector("#choose-players-title").textContent = `Choose players for Court ${state.courts.indexOf(court) + 1}`;
  const list = document.querySelector("#choose-players-list");
  list.replaceChildren();
  available.forEach((player) => {
    const option = document.createElement("label");
    option.className = "choose-player-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = player.id;
    const avatar = document.createElement("span");
    avatar.className = "choose-player-avatar";
    avatar.textContent = playerInitials(player.name);
    avatar.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.textContent = player.name;
    option.append(input, avatar, name);
    list.append(option);
  });
  updateChoosePlayersSelection();
  choosePlayersDialog.showModal();
}

function updateChoosePlayersSelection() {
  const amount = state.format === "singles" ? 2 : 4;
  const inputs = [...document.querySelectorAll("#choose-players-list input")];
  const selected = inputs.filter((input) => input.checked).length;
  document.querySelector("#choose-players-count").textContent = `${selected} of ${amount} players selected`;
  document.querySelector("#assign-choose-players").disabled = selected !== amount;
  inputs.forEach((input) => { input.disabled = selected >= amount && !input.checked; });
}

function assignPlayersToCourt(court, playerIds) {
  const amount = state.format === "singles" ? 2 : 4;
  if (!state.recordScores && !court.matchId && court.playerIds.length === amount) {
    court.playerIds.forEach((playerId) => {
      const player = playerById(playerId);
      if (player) player.gamesPlayed += 1;
    });
  }
  court.playerIds = [...playerIds];
  court.winner = null;
  court.matchId = null;
  court.startedAt = Date.now();
  court.round += 1;
  saveState();
  render();
}

function sendUpNextToCourt(courtId, matchIndex = 0) {
  const court = state.courts.find((item) => item.id === courtId);
  if (!court || court.playerIds.length !== 0) {
    render();
    showNotice("That court is no longer available. Empty a court first.");
    return;
  }
  const nextIds = state.upNextMatches[matchIndex];
  const amount = state.format === "singles" ? 2 : 4;
  const availableIds = new Set(matchEligiblePlayers().map((player) => player.id));
  if (!nextIds || nextIds.length !== amount || !nextIds.every((id) => availableIds.has(id))) {
    if (ensureUpNext()) saveState();
    render();
    showNotice("The queue changed. Review the new Up Next lineup before sending it.");
    return;
  }

  state.upNextMatches.splice(matchIndex, 1);
  assignPlayersToCourt(court, nextIds);
  showNotice(`Up Next was sent to Court ${state.courts.indexOf(court) + 1}.`);
}

function sendUpNext(matchIndex = 0) {
  const amount = state.format === "singles" ? 2 : 4;
  if (state.upNextMatches[matchIndex]?.length !== amount) return;
  const court = getUpNextCourt(matchIndex);
  if (!court) return;
  sendUpNextToCourt(court.id, matchIndex);
}

function openEditDialog(player) {
  document.querySelector("#edit-player-id").value = player.id;
  document.querySelector("#edit-player-name").value = player.name;
  document.querySelector("#edit-player-error").textContent = "";
  editingSkill = validSkill(player.skill);
  const rating = document.querySelector("#edit-player-rating");
  const renderRating = () => rating.replaceChildren(makeSkillRating({ ...player, skill: editingSkill }, (value) => {
    editingSkill = value;
    renderRating();
  }));
  renderRating();
  rating.hidden = !state.balanceMode && !state.sessionStarted;
  document.querySelector(".edit-skill-label").hidden = !state.balanceMode && !state.sessionStarted;
  editDialog.showModal();
  document.querySelector("#edit-player-name").focus();
}

function renderManageNewRating() {
  document.querySelector("#manage-new-player-rating").replaceChildren(makeSkillRating({
    name: "New player", skill: manageNewSkill
  }, (value) => {
    manageNewSkill = value;
    document.querySelector("#manage-player-error").textContent = "";
    renderManageNewRating();
  }));
}

function renderManagePlayers() {
  const list = document.querySelector("#manage-player-list");
  list.replaceChildren();
  const uncheckedIds = new Set(state.sessionUncheckedPlayers.map((player) => player.id));
  const players = [
    ...activePlayers(),
    ...state.sessionUncheckedPlayers,
    ...state.players.filter((player) => player.checkedOut)
  ];
  if (players.length === 0) {
    const empty = document.createElement("li");
    empty.className = "manage-player-empty";
    empty.textContent = "No players in this session yet.";
    list.append(empty);
  }
  players.forEach((player) => {
    const isUnchecked = uncheckedIds.has(player.id);
    const row = document.createElement("li");
    row.className = `manage-player-row${player.checkedOut ? " is-checked-out" : isUnchecked ? " is-not-checked-in" : ""}`;
    const avatar = document.createElement("span");
    avatar.className = "player-avatar";
    avatar.textContent = playerInitials(player.name);
    avatar.setAttribute("aria-hidden", "true");
    const details = document.createElement("span");
    details.className = "manage-player-details";
    const name = document.createElement("span");
    name.className = "manage-player-name";
    name.textContent = player.name;
    details.append(name, makeSkillRating(player));
    const status = document.createElement("span");
    status.className = `manage-player-status${!player.checkedOut && !isUnchecked ? " is-checked-in" : ""}`;
    status.textContent = player.checkedOut ? "Checked out" : isUnchecked ? "Not checked in" : "Checked in";
    details.append(status);
    const actions = document.createElement("span");
    actions.className = "manage-player-actions";
    if (player.checkedOut) {
      const checkIn = document.createElement("button");
      checkIn.className = "secondary-button";
      checkIn.type = "button";
      checkIn.textContent = "Check in";
      checkIn.setAttribute("aria-label", `Check in ${player.name}`);
      checkIn.addEventListener("click", () => checkInCheckedOutPlayer(player.id));
      actions.append(checkIn);
    } else {
      const update = document.createElement("button");
      update.className = "secondary-button";
      update.type = "button";
      update.textContent = "Update";
      update.setAttribute("aria-label", `Update ${player.name}`);
      update.addEventListener("click", () => openEditDialog(player));
      if (isUnchecked) {
        const checkIn = document.createElement("button");
        checkIn.className = "primary-button";
        checkIn.type = "button";
        checkIn.textContent = "Check in";
        checkIn.setAttribute("aria-label", `Check in ${player.name}`);
        checkIn.addEventListener("click", () => checkInPlayer(player.id));
        actions.append(update, checkIn);
      } else {
        const checkout = document.createElement("button");
        checkout.className = "manage-checkout-button";
        checkout.type = "button";
        checkout.textContent = "Check out";
        checkout.setAttribute("aria-label", `Check out ${player.name}`);
        checkout.addEventListener("click", () => checkoutPlayer(player.id));
        actions.append(update, checkout);
      }
    }
    row.append(avatar, details, actions);
    list.append(row);
  });
}

function checkInPlayer(playerId) {
  const index = state.sessionUncheckedPlayers.findIndex((player) => player.id === playerId);
  if (index < 0) return;
  const player = state.sessionUncheckedPlayers[index];
  if (state.balanceMode && validSkill(player.skill) === 0) {
    document.querySelector("#manage-list-error").textContent = `Set a skill rating for ${player.name} before checking in for Balance mode.`;
    return;
  }
  state.sessionUncheckedPlayers.splice(index, 1);
  state.players.unshift({ ...player, checkedIn: true, checkedOut: false, wins: 0, losses: 0, gamesPlayed: 0 });
  document.querySelector("#manage-list-error").textContent = "";
  saveState();
  render();
}

function checkInCheckedOutPlayer(playerId) {
  const player = playerById(playerId);
  if (!state.sessionStarted || !player?.checkedOut) return;
  player.checkedOut = false;
  player.checkedIn = true;
  saveState();
  render();
}

function checkoutPlayer(playerId) {
  const player = playerById(playerId);
  if (!player || player.checkedOut) return;
  player.checkedOut = true;
  player.checkedIn = false;
  state.courts.forEach((court) => {
    if (!court.playerIds.includes(playerId)) return;
    court.playerIds = [];
    court.winner = null;
    court.matchId = null;
    court.startedAt = null;
  });
  state.upNextMatches = state.upNextMatches.filter((ids) => !ids.includes(playerId));
  saveState();
  render();
}

function removePlayer(playerId) {
  state.players = state.players.filter((player) => player.id !== playerId);
  state.courts.forEach((court) => {
    if (court.playerIds.includes(playerId)) {
      court.playerIds = [];
      court.winner = null;
      court.matchId = null;
    }
  });
  saveState();
  render();
}

function ensureCourtTimers() {
  const amount = state.format === "singles" ? 2 : 4;
  const now = Date.now();
  let changed = false;
  state.courts.forEach((court) => {
    const occupied = state.sessionStarted && court.playerIds.length === amount;
    if (occupied && !court.startedAt) {
      court.startedAt = now;
      changed = true;
    } else if (!occupied && court.startedAt !== null) {
      court.startedAt = null;
      changed = true;
    }
  });
  return changed;
}

function renderSessionSettings() {
  document.querySelector("#balance-summary").textContent = state.balanceMode ? "On" : "Off";
  document.querySelector("#record-score-summary").textContent = state.recordScores ? "On" : "Off";
  document.querySelector("#game-limit-summary").textContent = state.gameLimit === null
    ? "No limit" : `${state.gameLimit} ${state.gameLimit === 1 ? "game" : "games"} per player`;
  document.querySelector("#ranking-summary").textContent = `${state.rankingMode === "wins" ? "Total wins" : "Win percentage"} · Ranked after ${state.rankingMinGames} ${state.rankingMinGames === 1 ? "game" : "games"}`;
  document.querySelector("#game-limit-mode").value = state.gameLimit === null ? "none" : "limited";
  const gameLimitCount = document.querySelector("#game-limit-count");
  gameLimitCount.hidden = state.gameLimit === null;
  if (state.gameLimit !== null) gameLimitCount.value = state.gameLimit;
  document.querySelector("#ranking-mode").value = state.rankingMode;
  document.querySelector("#ranking-min-games").value = state.rankingMinGames;
}

function render() {
  const timersChanged = ensureCourtTimers();
  const upNextChanged = ensureUpNext();
  if (timersChanged || upNextChanged) saveState();
  renderPlayers();
  renderCheckedOutPlayers();
  if (managePlayersDialog.open) renderManagePlayers();
  renderUpNext();
  renderCourts();
  renderMatchLog();
  renderResults(document.querySelector("#summary-results-list"));
  renderSummaryMatchLog();
  renderSessionSettings();
  const blocker = getStartGameBlocker();
  document.querySelector("#start-game").disabled = Boolean(blocker);
  const readiness = document.querySelector("#setup-readiness");
  readiness.textContent = blocker;
  readiness.hidden = !blocker;
  document.querySelector("#match-log-score-heading").hidden = !state.recordScores;
  document.querySelector("#summary-score-heading").hidden = !state.recordScores;
  document.querySelector("#record-score").checked = state.recordScores;
  document.querySelector("#workspace").dataset.recordScores = String(state.recordScores);
  document.querySelector("#existing-session").disabled = state.savedRoster.length === 0;
  document.querySelector("#summary-same-players").disabled = state.savedRoster.length === 0;
}

document.querySelectorAll("dialog").forEach((dialog) => {
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    const outside = event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom;
    if (outside) dialog.close();
  });
});

document.querySelector("#theme-toggle").addEventListener("click", toggleTheme);
applyTheme(getPreferredTheme());
document.querySelector("#session-menu").addEventListener("click", () => {
  confirmAction(
    "End session?",
    state.sessionStarted
      ? "View your results and match log. Your player roster will be saved for a future session."
      : "This setup will close and its session summary will be shown.",
    endSession,
    "End session"
  );
});
document.querySelector("#rebuild-all-up-next").addEventListener("click", () => {
  buildUpNext(true);
  saveState();
  render();
});
document.querySelector("#add-up-next-match").addEventListener("click", addUpNextMatch);
document.querySelector("#manage-players").addEventListener("click", () => {
  manageNewSkill = 0;
  document.querySelector("#manage-player-error").textContent = "";
  document.querySelector("#manage-list-error").textContent = "";
  document.querySelector("#manage-player-name").value = "";
  renderManageNewRating();
  renderManagePlayers();
  managePlayersDialog.showModal();
});
document.querySelector("#close-manage-players").addEventListener("click", () => managePlayersDialog.close());
document.querySelector("#manage-add-player-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!state.sessionStarted) return;
  const input = document.querySelector("#manage-player-name");
  const error = document.querySelector("#manage-player-error");
  const name = input.value.trim();
  if (!name) return;
  const duplicate = state.players.find((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (duplicate) {
    error.textContent = duplicate.checkedOut
      ? `${name} is checked out. Use Undo to bring this player back.`
      : `${name} is already in this session.`;
    return;
  }
  if (state.sessionUncheckedPlayers.some((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    error.textContent = `${name} is already in the list. Use Check in to bring this player into the session.`;
    return;
  }
  if (manageNewSkill === 0) {
    error.textContent = "Select a skill rating before adding this player.";
    document.querySelector("#manage-new-player-rating .rating-star")?.focus();
    return;
  }
  state.players.unshift({
    id: makeId(), name, skill: manageNewSkill, checkedIn: true, checkedOut: false,
    wins: 0, losses: 0, gamesPlayed: 0
  });
  input.value = "";
  error.textContent = "";
  manageNewSkill = 0;
  renderManageNewRating();
  saveState();
  render();
  input.focus();
});
document.querySelector("#show-results").addEventListener("click", () => {
  renderResults();
  resultsDialog.showModal();
});
document.querySelector("#close-results").addEventListener("click", () => resultsDialog.close());
document.querySelector(".brand").addEventListener("click", (event) => {
  event.preventDefault();
  setStage("home");
});
document.querySelector("#new-session").addEventListener("click", () => prepareSession(false));
document.querySelector("#resume-session").addEventListener("click", () => {
  setStage(state.sessionStarted ? "game" : state.setupInProgress ? "setup" : "summary");
});
document.querySelector("#existing-session").addEventListener("click", () => prepareSession(true));
document.querySelector("#summary-new-session").addEventListener("click", () => prepareSession(false));
document.querySelector("#summary-same-players").addEventListener("click", () => prepareSession(true));
document.querySelector("#summary-share-results").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const link = document.querySelector("#share-link");
  const status = document.querySelector("#share-status");
  const copy = document.querySelector("#copy-share-link");
  window.clearTimeout(shareLinkExpiryTimer);
  shareLinkExpiresAt = null;
  button.disabled = true;
  copy.disabled = true;
  link.value = "";
  document.querySelector("#share-qr").replaceChildren();
  document.querySelector("#share-qr").hidden = true;
  document.querySelector("#share-qr-caption").hidden = true;
  document.querySelector("#share-panel").hidden = false;
  status.textContent = "Generating link and QR code...";
  const createdAt = Date.now();
  try {
    link.value = await buildShareLink(createdAt);
    shareLinkExpiresAt = createdAt + SHARE_LINK_TTL_MS;
    window.clearTimeout(shareLinkExpiryTimer);
    shareLinkExpiryTimer = window.setTimeout(expireShareLink, Math.max(0, shareLinkExpiresAt - Date.now()));
    const hasQr = renderShareQr(link.value);
    document.querySelector("#share-qr-caption").hidden = !hasQr;
    status.textContent = hasQr ? "New link and QR code ready." : "Link ready. This result is too large for a QR code; copy the link instead.";
    copy.disabled = false;
    link.focus();
    link.select();
  } catch (error) {
    console.error("Could not generate a results link.", error);
    status.textContent = "Could not generate the results link. Please try again.";
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#copy-share-link").addEventListener("click", async () => {
  const link = document.querySelector("#share-link");
  const status = document.querySelector("#share-status");
  if (expireShareLink() || !link.value) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(link.value);
    status.textContent = "Link copied.";
  } catch {
    link.focus();
    link.select();
    const copied = typeof document.execCommand === "function" && document.execCommand("copy");
    status.textContent = copied ? "Link copied." : "Select the link and copy it.";
  }
});
document.addEventListener("visibilitychange", expireShareLink);
document.querySelector("#start-game").addEventListener("click", startGame);
document.querySelector("#check-in-all").addEventListener("click", () => {
  state.players.forEach((player) => { player.checkedIn = true; });
  document.querySelector("#setup-error").textContent = "";
  saveState();
  render();
});
document.querySelector("#record-score").addEventListener("change", (event) => {
  state.recordScores = event.target.checked;
  saveState();
  render();
});
document.querySelector("#balance-mode").addEventListener("change", (event) => {
  state.balanceMode = event.target.checked;
  saveState();
  render();
});
document.querySelector("#view-options").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const expanded = button.getAttribute("aria-expanded") === "true";
  button.setAttribute("aria-expanded", String(!expanded));
  button.querySelector("span").textContent = expanded ? "View options" : "Hide options";
  document.querySelector("#session-options").hidden = expanded;
  document.querySelector("#session-settings-summary").hidden = !expanded;
});
document.querySelector("#game-limit-mode").addEventListener("change", (event) => {
  state.gameLimit = event.target.value === "limited" ? 10 : null;
  saveState();
  render();
  if (state.gameLimit !== null) document.querySelector("#game-limit-count").focus();
});
document.querySelector("#game-limit-count").addEventListener("change", (event) => {
  state.gameLimit = Math.min(999, Math.max(1, Number.parseInt(event.target.value, 10) || 1));
  saveState();
  render();
});
document.querySelector("#ranking-mode").addEventListener("change", (event) => {
  state.rankingMode = event.target.value === "percentage" ? "percentage" : "wins";
  saveState();
  render();
});
document.querySelector("#ranking-min-games").addEventListener("change", (event) => {
  state.rankingMinGames = Math.min(999, Math.max(1, Number.parseInt(event.target.value, 10) || 1));
  saveState();
  render();
});

document.querySelector("#add-player-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = document.querySelector("#player-name");
  const name = input.value.trim();
  if (!name) return;
  if (state.players.some((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    showNotice(`${name} is already on the player list.`);
    input.focus();
    return;
  }
  state.players.unshift({
    id: makeId(), name,
    skill: 0,
    checkedIn: state.sessionStarted,
    checkedOut: false,
    wins: 0, losses: 0, gamesPlayed: 0
  });
  input.value = "";
  document.querySelector("#setup-error").textContent = "";
  showNotice("");
  saveState();
  render();
  input.focus();
});

document.querySelector("#edit-player-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = document.querySelector("#edit-player-id").value;
  const name = document.querySelector("#edit-player-name").value.trim();
  const activePlayer = playerById(id);
  const player = activePlayer ?? state.sessionUncheckedPlayers.find((candidate) => candidate.id === id);
  if (!player || !name) return;
  if (state.players.some((other) => other.id !== id && other.name.toLocaleLowerCase() === name.toLocaleLowerCase())
    || state.sessionUncheckedPlayers.some((other) => other.id !== id && other.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    document.querySelector("#edit-player-error").textContent = `${name} is already on the player list.`;
    return;
  }
  player.name = name;
  editDialog.close();
  if (!activePlayer) {
    player.skill = editingSkill;
    document.querySelector("#manage-list-error").textContent = "";
    saveState();
    render();
    return;
  }
  if ((state.balanceMode || state.sessionStarted) && player.skill !== editingSkill) {
    updatePlayerSkill(player, editingSkill);
    return;
  }
  saveState();
  render();
});

document.querySelector("#cancel-edit").addEventListener("click", () => editDialog.close());
document.querySelector("#replace-player-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!activeReplacement) return;
  const replacementId = document.querySelector("#replacement-player").value;
  if (replaceCourtPlayer(activeReplacement.courtId, activeReplacement.playerId, replacementId)) replaceDialog.close();
});
document.querySelector("#random-replacement").addEventListener("click", () => {
  if (!activeReplacement) return;
  const available = matchEligiblePlayers();
  if (available.length === 0) return;
  const player = available[Math.floor(Math.random() * available.length)];
  if (replaceCourtPlayer(activeReplacement.courtId, activeReplacement.playerId, player.id)) replaceDialog.close();
});
document.querySelector("#close-replace").addEventListener("click", () => replaceDialog.close());
replaceDialog.addEventListener("close", () => { activeReplacement = null; });
document.querySelector("#choose-players-list").addEventListener("change", updateChoosePlayersSelection);
document.querySelector("#choose-players-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const court = state.courts.find((item) => item.id === choosingCourtId);
  const amount = state.format === "singles" ? 2 : 4;
  const selectedIds = [...document.querySelectorAll("#choose-players-list input:checked")].map((input) => input.value);
  const availableIds = new Set(matchEligiblePlayers().map((player) => player.id));
  if (!court || court.playerIds.length > 0 || selectedIds.length !== amount
    || new Set(selectedIds).size !== amount || !selectedIds.every((id) => availableIds.has(id))) return;
  choosePlayersDialog.close();
  assignPlayersToCourt(court, state.balanceMode
    ? bestOrientation(selectedIds, amount / 2)
    : shuffle(selectedIds));
  showNotice(`Players were assigned to Court ${state.courts.indexOf(court) + 1}.`);
});
document.querySelector("#cancel-choose-players").addEventListener("click", () => choosePlayersDialog.close());
choosePlayersDialog.addEventListener("close", () => { choosingCourtId = null; });
document.querySelector("#change-up-next-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!changingUpNext) return;
  const replacementId = document.querySelector("#change-up-next-replacement").value;
  if (changeUpNextPlayer(changingUpNext.matchIndex, changingUpNext.currentId, replacementId)) changeUpNextDialog.close();
});
document.querySelector("#cancel-change-up-next").addEventListener("click", () => changeUpNextDialog.close());
changeUpNextDialog.addEventListener("close", () => { changingUpNext = null; });
document.querySelectorAll(".format-option").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.format === state.format) return;
    state.format = button.dataset.format;
    state.courts.forEach((court) => {
      court.playerIds = [];
      court.winner = null;
      court.matchId = null;
    });
    showNotice("Format changed. Randomize to create new matchups.");
    saveState();
    render();
  });
});
function addCourt() {
  state.courts.push(createCourt());
  saveState();
  render();
}

function removeCourt() {
  if (state.courts.length <= 1) return;
  let index = state.courts.length - 1;
  if (state.sessionStarted) {
    while (index >= 0 && state.courts[index].playerIds.length > 0) index -= 1;
    if (index < 0) return;
  }
  state.courts.splice(index, 1);
  saveState();
  render();
}

document.querySelector("#add-court").addEventListener("click", addCourt);
document.querySelector("#remove-court").addEventListener("click", removeCourt);
document.querySelector("#game-add-court").addEventListener("click", addCourt);
document.querySelector("#game-remove-court").addEventListener("click", removeCourt);
document.querySelector("#match-search").addEventListener("input", renderMatchLog);
document.querySelector("#accept-confirm").addEventListener("click", () => {
  const action = pendingConfirmation;
  pendingConfirmation = null;
  confirmDialog.close();
  action?.();
});
document.querySelector("#cancel-confirm").addEventListener("click", () => confirmDialog.close());
confirmDialog.addEventListener("close", () => { pendingConfirmation = null; });
document.querySelector("#record-match-form").addEventListener("submit", (event) => {
  event.preventDefault();
  saveMatchResult();
});
document.querySelector("#record-swap").addEventListener("click", () => {
  if (!activeRecord) return;
  activeRecord.winner = activeRecord.winner === "team-a" ? "team-b" : "team-a";
  renderRecordDialog();
});
document.querySelector("#close-record").addEventListener("click", () => recordDialog.close());
document.querySelector("#cancel-record").addEventListener("click", () => recordDialog.close());
recordDialog.addEventListener("close", () => { activeRecord = null; });

document.querySelector("#session-date").textContent = new Intl.DateTimeFormat(undefined, {
  weekday: "short", month: "short", day: "numeric", year: "numeric"
}).format(new Date());

render();
setStage(state.sessionStarted ? "game" : state.setupInProgress ? "setup" : state.sessionEnded ? "summary" : "home");
window.setInterval(refreshCourtTimers, 1000);
