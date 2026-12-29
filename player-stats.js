function openPlayerStatsDialog(player, history, unavailableMessage = "") {
  let dialog = document.querySelector("#player-stats-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "player-stats-dialog";
    dialog.className = "player-stats-dialog";
    dialog.setAttribute("aria-labelledby", "player-stats-title");
    dialog.innerHTML = `
      <div class="player-stats-heading">
        <div>
          <p class="eyebrow">PLAYER STATS</p>
          <h2 id="player-stats-title"></h2>
          <p id="player-stats-subtitle"></p>
        </div>
        <button class="icon-button" type="button" aria-label="Close player stats">×</button>
      </div>
      <div class="player-stats-grid">
        <div><span>Rank</span><strong id="player-stat-rank"></strong></div>
        <div><span>Games</span><strong id="player-stat-games"></strong></div>
        <div><span>Wins</span><strong id="player-stat-wins"></strong></div>
        <div><span>Losses</span><strong id="player-stat-losses"></strong></div>
        <div><span>Win rate</span><strong id="player-stat-win-rate"></strong></div>
        <div><span>Point differential</span><strong id="player-stat-point-differential"></strong></div>
      </div>
      <div class="player-history-section">
        <h3>Game history</h3>
        <ol class="player-history-list" id="player-history-list"></ol>
        <p class="player-history-empty" id="player-history-empty" hidden>No recorded matches for this player.</p>
      </div>
    `;
    dialog.querySelector("button").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    document.body.append(dialog);
  }

  const setText = (selector, value) => { dialog.querySelector(selector).textContent = value; };
  const winRate = player.gamesPlayed ? Math.round(player.wins / player.gamesPlayed * 100) : 0;
  setText("#player-stats-title", player.name);
  setText("#player-stats-subtitle", `${player.checkedOut ? "Checked out · " : ""}${player.rank === null ? `Unranked until ${player.rankingMinGames} games` : `Place ${player.rank}`}`);
  setText("#player-stat-rank", player.rank === null ? "—" : `#${player.rank}`);
  setText("#player-stat-games", player.gamesPlayed);
  setText("#player-stat-wins", player.wins);
  setText("#player-stat-losses", player.losses ?? "—");
  setText("#player-stat-win-rate", `${winRate}%`);
  setText("#player-stat-point-differential", `${player.pointDifferential > 0 ? "+" : ""}${player.pointDifferential}`);

  const showHistory = Array.isArray(history) || Boolean(unavailableMessage);
  dialog.querySelector(".player-history-section").hidden = !showHistory;
  const list = dialog.querySelector("#player-history-list");
  list.replaceChildren();
  const empty = dialog.querySelector("#player-history-empty");
  empty.textContent = unavailableMessage || "No recorded matches for this player.";
  empty.hidden = !showHistory || (Array.isArray(history) && history.length > 0);
  (Array.isArray(history) ? [...history].reverse() : []).forEach((match) => {
    const team = Math.floor(match.slot / match.teamSize);
    const teamStart = team * match.teamSize;
    const partners = match.playerNames.slice(teamStart, teamStart + match.teamSize)
      .filter((_, index) => teamStart + index !== match.slot);
    const opponents = match.playerNames.slice((1 - team) * match.teamSize, (2 - team) * match.teamSize);
    const won = team === match.winnerTeam;
    const item = document.createElement("li");
    item.className = "player-history-row";
    const heading = document.createElement("div");
    heading.className = "player-history-heading";
    const result = document.createElement("span");
    result.className = `player-history-result${won ? " is-win" : " is-loss"}`;
    result.textContent = won ? "Win" : "Loss";
    const number = document.createElement("strong");
    number.textContent = `Match ${match.number}`;
    heading.append(result, number);
    if (match.gameTo !== null) {
      const score = document.createElement("span");
      score.className = "player-history-score";
      score.textContent = won
        ? `${match.gameTo}–${match.losingScore}` : `${match.losingScore}–${match.gameTo}`;
      heading.append(score);
    }
    item.append(heading);
    if (partners.length) {
      const withPlayers = document.createElement("p");
      withPlayers.textContent = `With: ${partners.join(" & ")}`;
      item.append(withPlayers);
    }
    const againstPlayers = document.createElement("p");
    againstPlayers.textContent = `Against: ${opponents.join(" & ")}`;
    item.append(againstPlayers);
    list.append(item);
  });
  dialog.showModal();
}
