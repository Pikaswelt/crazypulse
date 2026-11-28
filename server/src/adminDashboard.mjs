export function renderAdminDashboardHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>CrazyPulse Server — Live Status &amp; Admin</title>
  <style>
    :root {
      --bg: #f6f4ff;
      --card: rgba(255,255,255,0.88);
      --ink: #221d38;
      --muted: #655e82;
      --accent: #7c3aed;
      --border: rgba(124,58,237,0.18);
      --danger: #e11d48;
      --ok: #059669;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at top right, #ede9fe, #f6f4ff 55%, #ffffff 100%);
      color: var(--ink);
      min-height: 100vh;
      padding: 28px 18px 60px;
    }
    .wrap { max-width: 1040px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
    .hero {
      display: flex; align-items: center; gap: 18px; flex-wrap: wrap;
      background: var(--card); border: 1.5px solid var(--border); border-radius: 20px;
      padding: 20px 24px; box-shadow: 0 12px 32px rgba(76,29,149,0.08);
    }
    .hero img {
      width: 72px; height: 72px; border-radius: 16px; object-fit: cover;
      border: 2px solid var(--accent); background: #ede9fe;
    }
    .hero-meta { flex: 1; min-width: 220px; }
    .hero-meta h1 { font-size: 24px; font-weight: 900; letter-spacing: -0.02em; }
    .hero-meta p { font-size: 13px; color: var(--muted); margin-top: 4px; line-height: 1.45; }
    .badges { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
      border-radius: 99px; font-size: 11px; font-weight: 800;
      background: rgba(124,58,237,0.1); color: var(--accent);
    }
    .badge.ok { background: rgba(5,150,105,0.12); color: var(--ok); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 18px;
      padding: 18px; box-shadow: 0 8px 24px rgba(76,29,149,0.06);
      display: flex; flex-direction: column; gap: 12px;
    }
    .card h2 { font-size: 14px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
    .list { display: flex; flex-direction: column; gap: 8px; }
    .row {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 10px 12px; border-radius: 11px; background: rgba(246,244,255,0.85);
      border: 1px solid rgba(124,58,237,0.1); font-size: 13px;
    }
    .row small { color: var(--muted); display: block; font-size: 11px; margin-top: 2px; }
    .empty { font-size: 13px; color: var(--muted); padding: 14px 4px; }
    input, select, textarea {
      width: 100%; padding: 9px 11px; border-radius: 10px;
      border: 1px solid rgba(124,58,237,0.28); background: #fff; color: var(--ink);
      font: inherit; font-size: 13px;
    }
    button {
      padding: 9px 14px; border-radius: 10px; border: none; font: inherit;
      font-size: 13px; font-weight: 700; cursor: pointer;
      background: linear-gradient(105deg, #5b21b6, #7c3aed); color: #fff;
    }
    button.secondary {
      background: rgba(124,58,237,0.1); color: var(--accent);
    }
    button.danger { background: rgba(225,29,72,0.12); color: var(--danger); }
    .form-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .form-row > * { flex: 1; min-width: 140px; }
    .form-row > button { flex: 0 0 auto; }
    .field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 700; color: var(--muted); }
    .msg { font-size: 12px; font-weight: 700; min-height: 18px; }
    .msg.ok { color: var(--ok); }
    .msg.err { color: var(--danger); }
    code { background: rgba(124,58,237,0.1); padding: 2px 6px; border-radius: 6px; font-size: 12px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="hero">
      <img id="serverIcon" src="/api/icon" alt="Server Icon" />
      <div class="hero-meta">
        <h1 id="serverName">CrazyPulse Server</h1>
        <p id="serverMotd">Loading server status...</p>
        <div class="badges">
          <span class="badge ok" id="onlineBadge">Online</span>
          <span class="badge" id="roomsBadge">0 Rooms</span>
          <span class="badge" id="versionBadge">v2.0.0</span>
          <span class="badge" id="addrBadge">Connect in CrazyPulse → Servers</span>
        </div>
      </div>
    </header>

    <div class="grid">
      <section class="card">
        <h2>Active Rooms</h2>
        <div id="roomsList" class="list"><div class="empty">Loading...</div></div>
      </section>

      <section class="card">
        <h2>Top Pulse Rating</h2>
        <div id="leaderList" class="list"><div class="empty">Loading...</div></div>
      </section>
    </div>

    <section class="card">
      <h2>Admin Control Panel</h2>
      <div class="form-row">
        <input id="adminToken" type="password" placeholder="Paste Admin Token (printed in server logs / data/admin-token.txt)" />
        <button id="unlockBtn">Unlock Admin</button>
      </div>
      <div id="adminStatus" class="msg"></div>

      <div id="adminControls" style="display:none; flex-direction:column; gap:14px; margin-top:6px;">
        <div class="grid">
          <div class="field">
            <label>Server Name</label>
            <input id="cfgName" maxlength="48" />
          </div>
          <div class="field">
            <label>Accent Color</label>
            <input id="cfgColor" type="color" style="height:39px; padding:3px;" />
          </div>
        </div>
        <div class="field">
          <label>MOTD (Message of the Day)</label>
          <input id="cfgMotd" maxlength="180" />
        </div>
        <div class="form-row">
          <button id="saveSettingsBtn">Save Server Identity</button>
          <label class="field" style="flex:1;">
            <span>Upload Server Icon (PNG / JPG / WEBP, max 512 KB)</span>
            <input id="iconInput" type="file" accept="image/png,image/jpeg,image/webp" />
          </label>
          <button id="resetIconBtn" class="secondary">Reset Icon</button>
        </div>

        <hr style="border:none; border-top:1px solid var(--border);" />

        <div class="field">
          <label>Live Server Broadcast (Toast to all connected players)</label>
          <div class="form-row">
            <input id="broadcastText" maxlength="180" placeholder="Tournament starts in 5 minutes!" />
            <button id="broadcastBtn">Send Broadcast</button>
          </div>
        </div>

        <div class="field">
          <label>Add Featured / Daily Challenge Song (YouTube URL or 11-char ID)</label>
          <div class="form-row">
            <input id="featYt" placeholder="YouTube URL or ID" />
            <input id="featTitle" placeholder="Song Title" />
            <input id="featArtist" placeholder="Artist" />
            <select id="featDiff">
              <option value="easy">Easy</option>
              <option value="normal" selected>Normal</option>
              <option value="hard">Hard</option>
              <option value="insane">Insane</option>
            </select>
            <button id="addFeatBtn">Add Featured</button>
          </div>
        </div>
        <div id="featList" class="list"></div>

        <div class="field">
          <label>Online Players</label>
          <div id="playersList" class="list"></div>
        </div>
      </div>
    </section>
  </div>

  <script>
    const $ = (id) => document.getElementById(id);
    let token = sessionStorage.getItem('cp_admin_token') || '';
    if (token) $('adminToken').value = token;

    function setMsg(text, ok = true) {
      const el = $('adminStatus');
      el.textContent = text;
      el.className = 'msg ' + (ok ? 'ok' : 'err');
    }

    async function api(path, opts = {}) {
      const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      const res = await fetch(path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    }

    async function refreshPublic() {
      try {
        const [info, lb] = await Promise.all([api('/api/info'), api('/api/leaderboard')]);
        document.documentElement.style.setProperty('--accent', info.accentColor || '#7c3aed');
        $('serverName').textContent = info.name;
        $('serverMotd').textContent = info.motd;
        $('serverIcon').src = '/api/icon?v=' + encodeURIComponent(info.iconHash || '0');
        $('onlineBadge').textContent = info.playersOnline + ' / ' + info.maxPlayers + ' Online';
        $('roomsBadge').textContent = info.activeRooms + ' Active Rooms';
        $('versionBadge').textContent = 'Server v' + info.version;
        $('addrBadge').textContent = location.host;

        const roomsEl = $('roomsList');
        if (!info.publicRooms || info.publicRooms.length === 0) {
          roomsEl.innerHTML = '<div class="empty">No active public rooms right now.</div>';
        } else {
          roomsEl.innerHTML = info.publicRooms.map((r) =>
            '<div class="row"><div><strong>' + esc(r.name) + '</strong><small>' +
            esc(r.mode.toUpperCase()) + ' · Host: ' + esc(r.hostName) +
            (r.trackTitle ? ' · ' + esc(r.trackTitle) : '') +
            '</small></div><span class="badge">' + r.playerCount + '/' + r.maxPlayers + '</span></div>'
          ).join('');
        }

        const lbEl = $('leaderList');
        const players = lb.players || [];
        if (players.length === 0) {
          lbEl.innerHTML = '<div class="empty">No ranked matches recorded yet.</div>';
        } else {
          lbEl.innerHTML = players.slice(0, 8).map((p, idx) =>
            '<div class="row"><div><strong>#' + (idx + 1) + ' ' + esc(p.name) +
            '</strong><small>' + p.wins + 'W / ' + p.losses + 'L · Avg ' + p.avgAccuracy.toFixed(1) +
            '%</small></div><span class="badge">' + p.rating + ' RP</span></div>'
          ).join('');
        }
      } catch (e) {
        console.error(e);
      }
    }

    async function refreshAdmin() {
      if (!token) return;
      try {
        const state = await api('/api/admin/state');
        $('adminControls').style.display = 'flex';
        $('cfgName').value = state.settings.name || '';
        $('cfgMotd').value = state.settings.motd || '';
        $('cfgColor').value = state.settings.accentColor || '#7c3aed';

        const featEl = $('featList');
        const feats = state.settings.featuredSongs || [];
        featEl.innerHTML = feats.length === 0
          ? '<div class="empty">No featured songs configured.</div>'
          : feats.map((s) =>
              '<div class="row"><div><strong>' + esc(s.title) + '</strong><small>' +
              esc(s.artist) + ' · ' + esc(s.difficulty) + ' · ' + esc(s.youtubeId) +
              '</small></div><button class="danger" onclick="removeFeatured(\\'' + esc(s.youtubeId) + '\\')">Remove</button></div>'
            ).join('');

        const playersEl = $('playersList');
        const online = state.onlinePlayers || [];
        playersEl.innerHTML = online.length === 0
          ? '<div class="empty">No players connected right now.</div>'
          : online.map((p) =>
              '<div class="row"><div><strong>' + esc(p.name) + '</strong><small>Rating ' +
              p.rating + ' · ' + (p.roomCode ? 'Room ' + esc(p.roomCode) : 'Lobby') +
              '</small></div><div style="display:flex;gap:6px;"><button class="secondary" onclick="kickPlayer(\\'' +
              esc(p.id) + '\\', false)">Kick</button><button class="danger" onclick="kickPlayer(\\'' +
              esc(p.id) + '\\', true)">Ban</button></div></div>'
            ).join('');
      } catch (e) {
        setMsg('Admin auth failed: ' + e.message, false);
        $('adminControls').style.display = 'none';
      }
    }

    window.removeFeatured = async (ytId) => {
      try {
        await api('/api/admin/featured', { method: 'POST', body: JSON.stringify({ action: 'remove', youtubeId: ytId }) });
        setMsg('Removed featured song.');
        refreshAdmin();
      } catch (e) { setMsg(e.message, false); }
    };

    window.kickPlayer = async (playerId, ban) => {
      try {
        await api('/api/admin/kick', { method: 'POST', body: JSON.stringify({ playerId, ban }) });
        setMsg(ban ? 'Player banned.' : 'Player kicked.');
        refreshAdmin();
        refreshPublic();
      } catch (e) { setMsg(e.message, false); }
    };

    function esc(s) {
      return String(s || '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }

    $('unlockBtn').onclick = async () => {
      token = $('adminToken').value.trim();
      sessionStorage.setItem('cp_admin_token', token);
      await refreshAdmin();
      if ($('adminControls').style.display === 'flex') setMsg('Admin panel unlocked.');
    };

    $('saveSettingsBtn').onclick = async () => {
      try {
        await api('/api/admin/settings', {
          method: 'POST',
          body: JSON.stringify({
            name: $('cfgName').value,
            motd: $('cfgMotd').value,
            accentColor: $('cfgColor').value,
          }),
        });
        setMsg('Server identity saved & pushed to all clients.');
        refreshPublic();
      } catch (e) { setMsg(e.message, false); }
    };

    $('iconInput').onchange = async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          await api('/api/admin/icon', { method: 'POST', body: JSON.stringify({ imageBase64: reader.result }) });
          setMsg('Server icon updated!');
          refreshPublic();
        } catch (e) { setMsg(e.message, false); }
      };
      reader.readAsDataURL(file);
    };

    $('resetIconBtn').onclick = async () => {
      try {
        await api('/api/admin/icon', { method: 'POST', body: JSON.stringify({ reset: true }) });
        setMsg('Server icon reset to default.');
        refreshPublic();
      } catch (e) { setMsg(e.message, false); }
    };

    $('broadcastBtn').onclick = async () => {
      try {
        await api('/api/admin/broadcast', { method: 'POST', body: JSON.stringify({ message: $('broadcastText').value }) });
        $('broadcastText').value = '';
        setMsg('Announcement sent to all connected players!');
      } catch (e) { setMsg(e.message, false); }
    };

    $('addFeatBtn').onclick = async () => {
      try {
        await api('/api/admin/featured', {
          method: 'POST',
          body: JSON.stringify({
            action: 'add',
            youtubeUrlOrId: $('featYt').value,
            title: $('featTitle').value,
            artist: $('featArtist').value,
            difficulty: $('featDiff').value,
          }),
        });
        $('featYt').value = '';
        $('featTitle').value = '';
        $('featArtist').value = '';
        setMsg('Featured song added!');
        refreshAdmin();
        refreshPublic();
      } catch (e) { setMsg(e.message, false); }
    };

    refreshPublic();
    if (token) refreshAdmin();
    setInterval(refreshPublic, 6000);
  </script>
</body>
</html>`;
}
