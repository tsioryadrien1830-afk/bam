/**
 * PLAYARENA MG — Switch : lobby, salle d'attente, course.
 *
 * Jeu : une balle colorée monte en traversant des obstacles tournants. Elle ne
 * passe que sur sa propre couleur ; les cibles multicolores changent sa couleur.
 *
 * La simulation (parcours + physique) est IDENTIQUE à celle de
 * includes/class-pamg-switch.php : le serveur rejoue ta partie avec tes appuis
 * pour vérifier ton score. Tout le monde joue le même parcours (même graine).
 */
(function (root) {
	'use strict';

	// Confirmation décorée (boîte moderne) avec repli sur window.confirm.
	function ask(message, onOk) {
		if (typeof window.pamgConfirm === 'function') { window.pamgConfirm(message, onOk); return; }
		if (window.confirm(message)) { onOk(); }
	}

	/* ------------------------------------------------------------------
	 *  Simulation déterministe (partagée, testable sous Node)
	 * ------------------------------------------------------------------ */

	var FPS = 60;          // identique à PAMG_Switch::FPS
	var MAXF = 5400;       // 90 s : identique à PAMG_Switch::MAXF
	var DT = 1 / 60;
	var GRAVITY = 1280;
	var JUMP_VEL = -530;
	var MAX_FALL = 580;
	var PR = 13;           // rayon de la balle (ramassage)
	var HR = 9.5;          // rayon de collision
	var GAP = 325;         // distance entre deux obstacles
	var FALL_LIMIT = 330;  // chute max sous le point le plus haut atteint
	var START_Y = 60;
	var NCHUNKS = 64;
	var TWO_PI = Math.PI * 2;

	function rngNext(o) {
		var x = o.x;
		x = (x ^ (x << 13)) >>> 0;
		x = (x ^ (x >>> 17)) >>> 0;
		x = (x ^ (x << 5)) >>> 0;
		o.x = x;
		return x;
	}

	/** Parcours complet (obstacles, pièces, cibles de couleur) à partir de la graine. */
	function makeWorld(seed) {
		var o = { x: (seed >>> 0) || 2463534242 };
		var u = function () { return rngNext(o) / 4294967296; };
		var startColor = Math.floor(u() * 4);
		var obs = [], coins = [], sws = [];
		var nextY = -170;

		for (var i = 1; i <= NCHUNKS; i++) {
			var diff = Math.min(1, i / 22);
			var u1 = u(), u2 = u(), u3 = u(), u4 = u(), u5 = u(), u6 = u(), u7 = u();
			var base = (1.15 + diff * 0.85) * (u1 < 0.5 ? 1 : -1);
			var type;
			if (i === 1) { type = 'ring'; }
			else if (i === 2) { type = 'bars'; }
			else if (i === 3) { type = 'square'; }
			else {
				var pool = i < 6 ? ['ring', 'bars', 'square', 'cross'] : ['ring', 'bars', 'square', 'cross', 'doubleRing'];
				type = pool[Math.floor(u2 * pool.length)];
			}
			var ob = { i: i, type: type, y: nextY, a0: u3 * TWO_PI, speed: base };
			if (type === 'ring') {
				ob.radius = 86 + (i % 2) * 8; ob.thick = 15;
			} else if (type === 'doubleRing') {
				ob.radius = 104; ob.inner = 70; ob.thick = 13;
				ob.a1 = u7 * TWO_PI; ob.speed1 = -base * 1.15;
			} else if (type === 'bars') {
				ob.segW = 108; ob.height = 17; ob.off0 = u4 * 432;
				ob.scroll = (95 + diff * 75) * (u5 < 0.5 ? 1 : -1);
			} else if (type === 'cross') {
				ob.cx = (u4 < 0.5 ? -1 : 1) * 56; ob.arm = 78; ob.thick = 15; ob.speed = base * 1.05;
			} else {
				ob.half = 76; ob.thick = 15; ob.speed = base * 0.85;
			}
			obs.push(ob);

			var cy = (type === 'bars') ? nextY - 54 : (type === 'cross' ? nextY - 48 : nextY);
			coins.push({ y: cy, gem: (i % 4 === 0) });

			var gap = type === 'doubleRing' ? GAP + 45 : GAP;
			sws.push({ y: nextY - gap * 0.52, k: Math.floor(u6 * 3) });
			nextY -= gap;
		}
		return { startColor: startColor, obs: obs, coins: coins, sws: sws };
	}

	function segDist(px, py, x1, y1, x2, y2) {
		var dx = x2 - x1, dy = y2 - y1;
		var l = dx * dx + dy * dy;
		var t = l === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / l;
		t = Math.max(0, Math.min(1, t));
		var ex = px - (x1 + t * dx), ey = py - (y1 + t * dy);
		return Math.sqrt(ex * ex + ey * ey);
	}

	/** Anneau à 4 quarts de couleurs (0,1,2,3). La balle est toujours à x = 0. */
	function ringHit(py, cy, R, thick, angle, pc) {
		var dy = py - cy;
		var d = Math.abs(dy);
		if (d + HR > R - thick / 2 && d - HR < R + thick / 2) {
			var lx = dy * Math.sin(angle);
			var ly = dy * Math.cos(angle);
			var k, a, b;
			if (lx > 0 && ly >= 0) { k = 0; a = lx; b = ly; }
			else if (lx <= 0 && ly > 0) { k = 1; a = ly; b = -lx; }
			else if (lx < 0 && ly <= 0) { k = 2; a = -lx; b = -ly; }
			else { k = 3; a = -ly; b = lx; }
			if (k === pc) { return false; }
			if (b < 0.07 * d && ((k + 3) % 4) === pc) { return false; }
			if (a < 0.07 * d && ((k + 1) % 4) === pc) { return false; }
			return true;
		}
		return false;
	}

	function armsHit(lx, ly, arms, thick, pc) {
		var wrong = false, right = false, th = thick / 2 + HR;
		for (var n = 0; n < arms.length; n++) {
			var s = arms[n];
			if (segDist(lx, ly, s[0], s[1], s[2], s[3]) < th) {
				if (s[4] === pc) { right = true; } else { wrong = true; }
			}
		}
		return wrong && !right;
	}

	function hits(ob, y, pc, t) {
		var tt = t * DT;
		var ty = ob.type;
		if (ty === 'ring') {
			return ringHit(y, ob.y, ob.radius, ob.thick, ob.a0 + ob.speed * tt, pc);
		}
		if (ty === 'doubleRing') {
			return ringHit(y, ob.y, ob.radius, ob.thick, ob.a0 + ob.speed * tt, pc) ||
				ringHit(y, ob.y, ob.inner, ob.thick, ob.a1 + ob.speed1 * tt, pc);
		}
		if (ty === 'bars') {
			if (Math.abs(y - ob.y) < ob.height / 2 + HR) {
				var period = ob.segW * 4;
				var off = ob.off0 + ob.scroll * tt;
				var relX = ((0 - off) % period + period) % period;
				var seg = Math.floor(relX / ob.segW) % 4;
				if (seg === pc) { return false; }
				var local = relX % ob.segW;
				if (local < 5 && ((seg + 3) % 4) === pc) { return false; }
				if (ob.segW - local < 5 && ((seg + 1) % 4) === pc) { return false; }
				return true;
			}
			return false;
		}
		var ang = ob.a0 + ob.speed * tt;
		var c = Math.cos(ang), s = -Math.sin(ang);
		if (ty === 'cross') {
			var dx = 0 - ob.cx, dy = y - ob.y;
			var rr = ob.arm + ob.thick + HR;
			if (dx * dx + dy * dy > rr * rr) { return false; }
			var lx = dx * c - dy * s, ly = dx * s + dy * c;
			var A = ob.arm;
			return armsHit(lx, ly, [[8, 0, A, 0, 0], [0, 8, 0, A, 1], [-8, 0, -A, 0, 2], [0, -8, 0, -A, 3]], ob.thick, pc);
		}
		var dy2 = y - ob.y;
		var maxD = ob.half * 1.45 + ob.thick + HR;
		if (Math.abs(dy2) > maxD) { return false; }
		var qx = 0 * c - dy2 * s, qy = 0 * s + dy2 * c;
		var S = ob.half;
		return armsHit(qx, qy, [[-S, -S, S, -S, 0], [S, -S, S, S, 1], [S, S, -S, S, 2], [-S, S, -S, -S, 3]], ob.thick, pc);
	}

	function Sim(world, maxf) {
		this.w = world;
		this.maxf = maxf || MAXF;
		this.t = 0;
		this.y = START_Y;
		this.vy = 0;
		this.top = START_Y;
		this.started = false;
		this.color = world.startColor;
		this.score = 0;
		this.over = false;
		this.dead = false;   // true = mort ; false + over = fin de temps
		this.deathT = 0;
		this.presses = [];
		this.got = [];       // pièces ramassées
		this.used = [];      // cibles de couleur utilisées
		this.passed = [];    // obstacles franchis (+5)
		this.events = [];    // pour les effets visuels : [type, x, y]
		for (var i = 0; i < world.obs.length; i++) { this.got.push(false); this.used.push(false); this.passed.push(false); }
	}

	Sim.prototype.die = function () {
		this.over = true;
		this.dead = true;
		this.deathT = this.t;
	};

	Sim.prototype.step = function (press) {
		if (this.over) { return; }
		var t = this.t, w = this.w, i;
		if (press) {
			this.started = true;
			this.vy = JUMP_VEL;
			this.presses.push(t);
		}
		if (this.started) {
			this.vy = Math.min(MAX_FALL, this.vy + GRAVITY * DT);
			this.y += this.vy * DT;
			if (this.y < this.top) { this.top = this.y; }
		} else {
			this.y = START_Y;
		}
		if (this.started && this.y > this.top + FALL_LIMIT) { this.die(); return; }

		/* Score = hauteur grimpée (10 px = 1 point). Les pièces + ne comptent pas. */
		var height = START_Y - this.top;
		if (height > 0) { this.score = Math.max(this.score, Math.floor(height / 10)); }

		var y = this.y, obs = w.obs;
		for (i = 0; i < obs.length; i++) {
			var ob = obs[i];
			if (!this.passed[i] && y < ob.y - 95) {
				this.passed[i] = true;
			}
			if (Math.abs(y - ob.y) < 160 && hits(ob, y, this.color, t)) { this.die(); return; }
		}
		for (i = 0; i < w.sws.length; i++) {
			var s = w.sws[i];
			if (!this.used[i] && Math.abs(y - s.y) < PR + 16) {
				this.used[i] = true;
				this.color = (this.color + 1 + s.k) % 4;
				this.events.push(['color', 0, s.y]);
			}
		}
		this.t = t + 1;
		if (this.t >= this.maxf) { this.over = true; this.deathT = this.maxf; }
	};

	/** Rejoue une liste d'appuis (frames) : renvoie {score, frames}. Utilisé par les tests. */
	function replay(seed, presses) {
		var sim = new Sim(makeWorld(seed));
		var pi = 0;
		while (!sim.over) {
			var press = false;
			while (pi < presses.length && presses[pi] === sim.t) { press = true; pi++; }
			sim.step(press);
		}
		return { score: sim.score, frames: sim.deathT };
	}

	if (typeof module !== 'undefined' && module.exports) {
		module.exports = { makeWorld: makeWorld, Sim: Sim, replay: replay, MAXF: MAXF, FPS: FPS };
	}

	var cfg = root && root.PAMG_SWITCH;
	if (!cfg || typeof document === 'undefined') {
		return;
	}

	/* ------------------------------------------------------------------
	 *  Outils
	 * ------------------------------------------------------------------ */

	var $ = function (sel, r) { return (r || document).querySelector(sel); };

	function money(n) {
		return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' Ar';
	}

	function secs(frames) {
		return (frames / FPS).toFixed(2).replace('.', ',') + ' s';
	}

	function ajax(action, data) {
		var fd = new FormData();
		fd.append('action', action);
		fd.append('nonce', cfg.nonce);
		Object.keys(data || {}).forEach(function (k) { fd.append(k, data[k]); });

		return fetch(cfg.ajax, { method: 'POST', credentials: 'same-origin', body: fd })
			.then(function (res) {
				return res.json().catch(function () { throw new Error(cfg.strings.offline); });
			})
			.then(function (json) {
				if (!json || !json.success) {
					var e = new Error((json && json.data && json.data.message) || cfg.strings.error);
					e.fatal = true;
					throw e;
				}
				return json.data;
			});
	}

	function showAlert(msg) {
		var el = $('#ps-alert');
		if (!el) { return; }
		el.textContent = msg;
		el.hidden = false;
		clearTimeout(el._t);
		el._t = setTimeout(function () { el.hidden = true; }, 6000);
	}

	/* ------------------------------------------------------------------
	 *  Lobby
	 * ------------------------------------------------------------------ */

	document.addEventListener('click', function (ev) {
		var btn = ev.target.closest('[data-ps-action]');
		if (!btn || btn.disabled) { return; }
		ev.preventDefault();

		var action = btn.getAttribute('data-ps-action');
		var match = btn.getAttribute('data-match') || 0;

		var send = function () {
			btn.disabled = true;
			ajax('pamg_switch_' + action, { match: match })
				.then(function (data) {
					if (data && data.redirect) { window.location.href = data.redirect; return; }
					window.location.reload();
				})
				.catch(function (err) {
					btn.disabled = false;
					showAlert(err.message);
				});
		};

		if (action === 'cancel') { ask('Annuler cette table ?', send); return; }
		send();
	});

	// Liste des tables ouvertes : mise à jour automatique, sans recharger.
	var openList = document.getElementById('ps-open-list');
	if (openList) {
		var lobbyBusy = false;
		var refreshLobby = function () {
			if (lobbyBusy || document.hidden) { return; }
			lobbyBusy = true;
			ajax('pamg_switch_tables', {})
				.then(function (data) {
					var html = (data && data.html) ? data.html : '';
					if (html && html !== openList.innerHTML) { openList.innerHTML = html; }
				})
				.catch(function () {})
				.then(function () { lobbyBusy = false; });
		};
		setInterval(refreshLobby, 3000);
		document.addEventListener('visibilitychange', function () {
			if (!document.hidden) { refreshLobby(); }
		});
	}

	/* ------------------------------------------------------------------
	 *  Course
	 * ------------------------------------------------------------------ */

	var rootEl = document.getElementById('pamg-switch');
	if (!rootEl) { return; }

	var matchId = parseInt(rootEl.getAttribute('data-match'), 10);
	var playersEl = $('#ps-players');
	var stageEl = $('#ps-stage');
	var overlayEl = $('#ps-overlay');
	var infoEl = $('#ps-info');
	var actionsEl = $('#ps-actions');
	var resultEl = $('#ps-result');
	var potEl = $('#ps-pot');
	var canvas = $('#ps-canvas');
	var ctx = canvas.getContext('2d');

	var sim = null;
	var running = false;
	var started = false;
	var submitted = false;
	var pending = false;
	var lastCount = null;
	var armed = false;
	var DROP_FRAMES = Math.round(1.6 * FPS);   // sans appui : la balle lâche après 1,6 s
	var startMs = 0;
	var offset = 0;
	var pollTimer = null;
	var lastState = null;

	function setInfo(text) { infoEl.textContent = text; }

	function renderPlayers(st) {
		playersEl.innerHTML = '';
		(st.players || []).forEach(function (p) {
			var chip = document.createElement('div');
			chip.className = 'ps-chip' + (p.you ? ' you' : '') + (st.winners && st.winners.indexOf(p.id) !== -1 ? ' win' : '');
			var name = document.createElement('b');
			name.textContent = p.name + (p.you ? ' (toi)' : '');
			var small = document.createElement('small');
			if (st.status === 'finished') {
				small.textContent = p.score ? p.score + ' pts' : 'Pas de résultat';
			} else if (st.status === 'playing') {
				small.textContent = p.submitted ? '✅ Terminé' : '🎮 En jeu';
			} else {
				small.textContent = 'Prêt';
			}
			chip.appendChild(name);
			chip.appendChild(small);
			playersEl.appendChild(chip);
		});
		for (var i = (st.players || []).length; i < (st.seats_max || 4) && st.status === 'waiting'; i++) {
			var empty = document.createElement('div');
			empty.className = 'ps-chip empty';
			empty.innerHTML = '<b>Place libre</b><small>…</small>';
			playersEl.appendChild(empty);
		}
	}

	function button(label, cls, onclick) {
		var b = document.createElement('button');
		b.type = 'button';
		b.className = 'pamg-btn ' + cls;
		b.textContent = label;
		b.addEventListener('click', onclick);
		return b;
	}

	function renderActions(st) {
		actionsEl.innerHTML = '';
		if (st.status === 'waiting') {
			if (st.is_creator) {
				if (st.players.length >= 2) {
					actionsEl.appendChild(button('Lancer maintenant (' + st.players.length + ' joueurs)', 'pamg-btn-gold', function () {
						ajax('pamg_switch_start', { match: matchId }).then(function (d) { window.location.href = d.redirect || window.location.href; }).catch(function (e) { showAlert(e.message); });
					}));
				}
				actionsEl.appendChild(button('Annuler ma table', 'pamg-btn-ghost', function () {
					ask('Annuler cette table ?', function () {
						ajax('pamg_switch_cancel', { match: matchId }).then(function (d) { window.location.href = d.redirect || cfg.lobby; }).catch(function (e) { showAlert(e.message); });
					});
				}));
			} else {
				actionsEl.appendChild(button('Quitter la table', 'pamg-btn-ghost', function () {
					ajax('pamg_switch_leave', { match: matchId }).then(function (d) { window.location.href = d.redirect || cfg.lobby; }).catch(function (e) { showAlert(e.message); });
				}));
			}
		} else if (st.status === 'finished' || st.status === 'cancelled') {
			var a = document.createElement('a');
			a.className = 'pamg-btn pamg-btn-gold';
			a.href = cfg.lobby;
			a.textContent = 'Retour à ' + (cfg.label || 'Switch');
			actionsEl.appendChild(a);
		}
	}

	function renderResult(st) {
		if (st.status !== 'finished') { resultEl.hidden = true; return; }
		stageEl.hidden = true;
		var youWon = st.winners && st.winners.indexOf(st.you) !== -1;
		var html;
		if (st.reason === 'nobody') {
			html = '<h3>Aucun résultat</h3><p>Personne n’a rendu de résultat : les mises sont remboursées.</p>';
		} else if (youWon && st.winners.length > 1) {
			html = '<h3>🤝 Égalité</h3><p>La cagnotte de <b>' + money(st.pot) + '</b> est partagée entre ' + st.winners.length + ' joueurs.</p>';
		} else if (youWon) {
			html = '<h3>🏆 Tu as gagné !</h3><p><b>' + money(st.pot) + '</b> ajoutés à ton solde.</p>';
		} else {
			html = '<h3>Perdu</h3><p>Tu perds ta mise de ' + money(st.stake) + '. Une revanche ?</p>';
		}
		resultEl.innerHTML = html;
		resultEl.hidden = false;
		setInfo('Solde : ' + money(st.balance));
	}

	function handleState(st) {
		lastState = st;
		if (potEl) { potEl.textContent = 'Cagnotte ' + money(st.pot); }
		renderPlayers(st);
		renderActions(st);
		renderResult(st);

		if (st.status === 'cancelled') {
			window.location.href = cfg.lobby;
			return;
		}

		if (st.status === 'waiting') {
			var left = (st.auto_in === null || st.auto_in === undefined) ? '' : ' Départ automatique dans ' + st.auto_in + ' s.';
			setInfo('En attente de joueurs (' + st.players.length + '/' + st.seats_max + ').' + left);
		} else if (st.status === 'playing') {
			if (!st.submitted && !started) {
				beginRun(st);
			} else if (st.submitted) {
				stageEl.hidden = false;
				setInfo('Résultat enregistré' + (st.my_score !== null ? ' : ' + st.my_score + ' pts' : '') + '. On attend les autres joueurs…');
			}
		}

		if (st.status === 'finished') {
			stopPolling();
		}
	}

	function poll() {
		ajax('pamg_switch_state', { match: matchId })
			.then(handleState)
			.catch(function (err) {
				if (err.fatal) { showAlert(err.message); }
			});
	}

	function startPolling() {
		if (pollTimer) { return; }
		pollTimer = setInterval(function () {
			if (running) { return; }
			poll();
		}, 2000);
	}

	function stopPolling() {
		if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
	}

	/* --------------------------- Dessin ------------------------------- */

	var PALETTE = [
		{ hex: '#00e5ff', glow: 'rgba(0,229,255,.55)', shape: 'diamond' },
		{ hex: '#ffd166', glow: 'rgba(255,209,102,.55)', shape: 'star' },
		{ hex: '#ff4d8d', glow: 'rgba(255,77,141,.55)', shape: 'circle' },
		{ hex: '#2ceaa3', glow: 'rgba(44,234,163,.55)', shape: 'tri' }
	];
	var LOGICAL_W = 440;
	var vw = 440, vh = 700, scale = 1, logicalH = 700, camY = 0;
	var particles = [], popups = [], flash = 0, flashColor = '#fff', shake = 0;
	var stars = [];
	for (var si = 0; si < 55; si++) {
		stars.push({ x: (Math.random() - 0.5) * 900, y: Math.random() * 1400 - 700, r: Math.random() * 1.8 + 0.6, a: Math.random() * 0.5 + 0.15, p: Math.random() * 0.28 + 0.08 });
	}
	var lastTs = 0;

	function resizeCanvas() {
		var dpr = Math.min(window.devicePixelRatio || 1, 2);
		vw = stageEl.clientWidth || 440;
		vh = stageEl.clientHeight || 640;
		canvas.width = Math.floor(vw * dpr);
		canvas.height = Math.floor(vh * dpr);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		scale = Math.max(0.55, Math.min(Math.min(vw / LOGICAL_W, vh / 700), 1.45));
		logicalH = vh / scale;
	}
	window.addEventListener('resize', function () { if (!stageEl.hidden) { resizeCanvas(); } });

	function burst(x, y, color, n, speed) {
		for (var i = 0; i < n; i++) {
			var a = Math.random() * Math.PI * 2, sp = speed * (0.35 + Math.random() * 0.65);
			particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 380, life: 0.5 + Math.random() * 0.4, max: 0.9, r: 1.8 + Math.random() * 2.4, c: color });
		}
	}

	function symbol(x, y, r, shape, color) {
		ctx.save();
		ctx.translate(x, y);
		ctx.fillStyle = color;
		ctx.beginPath();
		if (shape === 'diamond') {
			ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0); ctx.closePath();
		} else if (shape === 'star') {
			for (var i = 0; i < 8; i++) {
				var rad = i % 2 === 0 ? r : r * 0.42, a = (i * Math.PI) / 4 - Math.PI / 2;
				if (i === 0) { ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad); } else { ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad); }
			}
			ctx.closePath();
		} else if (shape === 'tri') {
			ctx.moveTo(0, -r); ctx.lineTo(r * 0.9, r * 0.75); ctx.lineTo(-r * 0.9, r * 0.75); ctx.closePath();
		} else {
			ctx.arc(0, 0, r * 0.65, 0, Math.PI * 2);
		}
		ctx.fill();
		ctx.restore();
	}

	function drawRing(cy, R, thick, angle) {
		ctx.save();
		ctx.translate(0, cy);
		ctx.rotate(angle);
		ctx.lineCap = 'butt';
		for (var i = 0; i < 4; i++) {
			var start = i * (Math.PI / 2) + 0.035, end = (i + 1) * (Math.PI / 2) - 0.035, col = PALETTE[i];
			ctx.lineWidth = thick;
			ctx.beginPath();
			ctx.strokeStyle = col.hex;
			ctx.shadowColor = col.glow;
			ctx.shadowBlur = 14;
			ctx.arc(0, 0, R, start, end);
			ctx.stroke();
			ctx.beginPath();
			ctx.shadowBlur = 0;
			ctx.strokeStyle = 'rgba(255,255,255,.28)';
			ctx.lineWidth = 2.5;
			ctx.arc(0, 0, R - thick * 0.28, start + 0.05, end - 0.05);
			ctx.stroke();
		}
		ctx.restore();
	}

	function drawObstacle(ob, t) {
		var tt = t * (1 / FPS), ang = ob.a0 + ob.speed * tt, i;
		if (ob.type === 'ring') { drawRing(ob.y, ob.radius, ob.thick, ang); return; }
		if (ob.type === 'doubleRing') {
			drawRing(ob.y, ob.radius, ob.thick, ang);
			drawRing(ob.y, ob.inner, ob.thick, ob.a1 + ob.speed1 * tt);
			return;
		}
		ctx.save();
		if (ob.type === 'bars') {
			var off = ob.off0 + ob.scroll * tt, first = Math.floor((-LOGICAL_W * 0.85 - off) / ob.segW) - 1;
			for (i = first; ; i++) {
				var x = off + i * ob.segW;
				if (x > LOGICAL_W * 0.85) { break; }
				var col = PALETTE[((i % 4) + 4) % 4];
				ctx.fillStyle = col.hex;
				ctx.shadowColor = col.glow;
				ctx.shadowBlur = 12;
				ctx.beginPath();
				if (ctx.roundRect) { ctx.roundRect(x + 2, ob.y - ob.height / 2, ob.segW - 4, ob.height, 8); } else { ctx.rect(x + 2, ob.y - ob.height / 2, ob.segW - 4, ob.height); }
				ctx.fill();
				ctx.shadowBlur = 0;
				ctx.fillStyle = 'rgba(255,255,255,.22)';
				ctx.fillRect(x + 8, ob.y - ob.height / 2 + 2.5, ob.segW - 16, 3);
			}
		} else if (ob.type === 'cross') {
			ctx.translate(ob.cx, ob.y);
			ctx.rotate(ang);
			ctx.lineCap = 'round';
			ctx.lineWidth = ob.thick;
			var dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
			for (i = 0; i < 4; i++) {
				ctx.beginPath();
				ctx.strokeStyle = PALETTE[i].hex;
				ctx.shadowColor = PALETTE[i].glow;
				ctx.shadowBlur = 14;
				ctx.moveTo(dirs[i][0] * 10, dirs[i][1] * 10);
				ctx.lineTo(dirs[i][0] * ob.arm, dirs[i][1] * ob.arm);
				ctx.stroke();
			}
			ctx.shadowBlur = 0;
			ctx.fillStyle = '#182144';
			ctx.beginPath();
			ctx.arc(0, 0, 10, 0, Math.PI * 2);
			ctx.fill();
		} else {
			ctx.translate(0, ob.y);
			ctx.rotate(ang);
			ctx.lineCap = 'round';
			ctx.lineWidth = ob.thick;
			var s = ob.half, m = 8;
			var edges = [[-s + m, -s, s - m, -s], [s, -s + m, s, s - m], [s - m, s, -s + m, s], [-s, s - m, -s, -s + m]];
			for (i = 0; i < 4; i++) {
				ctx.beginPath();
				ctx.strokeStyle = PALETTE[i].hex;
				ctx.shadowColor = PALETTE[i].glow;
				ctx.shadowBlur = 14;
				ctx.moveTo(edges[i][0], edges[i][1]);
				ctx.lineTo(edges[i][2], edges[i][3]);
				ctx.stroke();
			}
		}
		ctx.restore();
	}

	function drawSwitcher(y, t) {
		ctx.save();
		ctx.translate(0, y);
		ctx.rotate(t * (1 / FPS) * 3.2);
		for (var i = 0; i < 4; i++) {
			ctx.beginPath();
			ctx.moveTo(0, 0);
			ctx.arc(0, 0, 14, i * Math.PI / 2, (i + 1) * Math.PI / 2);
			ctx.closePath();
			ctx.fillStyle = PALETTE[i].hex;
			ctx.fill();
		}
		ctx.beginPath();
		ctx.arc(0, 0, 17.5, 0, Math.PI * 2);
		ctx.strokeStyle = 'rgba(255,255,255,.45)';
		ctx.lineWidth = 1.6;
		ctx.stroke();
		ctx.restore();
	}

	function drawCollectible(c, t) {
		var bob = Math.sin(t * (1 / FPS) * 4) * 4;
		ctx.save();
		ctx.translate(0, c.y + bob);
		if (c.gem) {
			ctx.shadowColor = 'rgba(255,77,141,.75)';
			ctx.shadowBlur = 18;
			ctx.fillStyle = '#ff4d8d';
			ctx.beginPath();
			ctx.moveTo(0, -15); ctx.lineTo(13, -3); ctx.lineTo(0, 15); ctx.lineTo(-13, -3);
			ctx.closePath();
			ctx.fill();
			ctx.shadowBlur = 0;
			ctx.fillStyle = 'rgba(255,255,255,.5)';
			ctx.beginPath();
			ctx.moveTo(0, -11); ctx.lineTo(7, -3); ctx.lineTo(0, 0); ctx.lineTo(-7, -3);
			ctx.closePath();
			ctx.fill();
		} else {
			ctx.shadowColor = 'rgba(255,209,102,.75)';
			ctx.shadowBlur = 16;
			ctx.fillStyle = '#ffd166';
			ctx.beginPath();
			ctx.arc(0, 0, 12, 0, Math.PI * 2);
			ctx.fill();
			ctx.shadowBlur = 0;
			ctx.strokeStyle = '#fff3c4';
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.arc(0, 0, 8, 0, Math.PI * 2);
			ctx.stroke();
			symbol(0, 0, 5.2, 'star', '#b4690e');
		}
		ctx.restore();
	}

	function drawPlayer(y, color) {
		var col = PALETTE[color];
		ctx.save();
		ctx.translate(0, y);
		ctx.shadowColor = col.glow;
		ctx.shadowBlur = 22;
		ctx.fillStyle = col.hex;
		ctx.beginPath();
		ctx.arc(0, 0, 13, 0, Math.PI * 2);
		ctx.fill();
		ctx.shadowBlur = 0;
		symbol(0, 0, 5.5, col.shape, 'rgba(8,12,26,.75)');
		ctx.fillStyle = 'rgba(255,255,255,.45)';
		ctx.beginPath();
		ctx.arc(-4, -4.5, 3.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}

	function render(dt) {
		ctx.clearRect(0, 0, vw, vh);

		var i;
		for (i = 0; i < stars.length; i++) {
			var st = stars[i];
			var sy = (((st.y - camY * st.p) % (vh + 80)) + (vh + 80)) % (vh + 80) - 40;
			ctx.fillStyle = 'rgba(210,225,255,' + st.a + ')';
			ctx.beginPath();
			ctx.arc(vw / 2 + st.x * 0.5, sy, st.r, 0, Math.PI * 2);
			ctx.fill();
		}
		if (!sim) { return; }

		ctx.save();
		var sx = shake > 0 ? (Math.random() - 0.5) * shake * 2 : 0, sh = shake > 0 ? (Math.random() - 0.5) * shake * 2 : 0;
		ctx.translate(vw / 2 + sx, sh);
		ctx.scale(scale, scale);
		ctx.translate(0, -camY);

		if (!sim.started) {
			ctx.fillStyle = 'rgba(255,255,255,.12)';
			ctx.fillRect(-54, 84, 108, 8);
		}
		var w = sim.w, t = sim.t, lo = camY - 160, hi = camY + logicalH + 160;
		for (i = 0; i < w.obs.length; i++) {
			var ob = w.obs[i];
			if (ob.y > lo && ob.y < hi) { drawObstacle(ob, t); }
		}
		for (i = 0; i < w.sws.length; i++) {
			if (!sim.used[i] && w.sws[i].y > lo && w.sws[i].y < hi) { drawSwitcher(w.sws[i].y, t); }
		}
		/* Les pièces + ne rapportent plus de points : on ne les affiche plus. */
		if (!(sim.over && sim.dead)) {
			drawPlayer(sim.started ? sim.y : sim.y + Math.sin(Date.now() / 250) * 6, sim.color);
		}
		for (i = 0; i < particles.length; i++) {
			var p = particles[i];
			ctx.globalAlpha = Math.max(0, p.life / p.max);
			ctx.fillStyle = p.c;
			ctx.beginPath();
			ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.globalAlpha = 1;
		ctx.textAlign = 'center';
		ctx.font = '800 17px system-ui, sans-serif';
		for (i = 0; i < popups.length; i++) {
			ctx.globalAlpha = Math.max(0, popups[i].life / 0.8);
			ctx.fillStyle = popups[i].c;
			ctx.fillText(popups[i].text, popups[i].x, popups[i].y);
		}
		ctx.globalAlpha = 1;
		ctx.restore();

		if (flash > 0) {
			ctx.globalAlpha = flash;
			ctx.fillStyle = flashColor;
			ctx.fillRect(0, 0, vw, vh);
			ctx.globalAlpha = 1;
		}

		// Score.
		ctx.textAlign = 'left';
		ctx.fillStyle = '#ffffff';
		ctx.font = '800 34px system-ui, sans-serif';
		ctx.fillText(String(sim.score), 16, 44);
		ctx.font = '700 12px system-ui, sans-serif';
		ctx.fillStyle = '#9aa6c8';
		ctx.fillText('POINTS', 18, 60);

		/* Rappel affiché APRÈS le 3-2-1, tant que le joueur n'a pas touché : la balle va lâcher. */
		if (armed && sim && !sim.over && !sim.started && sim.presses && sim.presses.length === 0) {
			var remain  = Math.max(0, (DROP_FRAMES - sim.t) / FPS);
			var alpha   = remain > 0.6 ? 1 : Math.max(0.3, remain / 0.6);
			var pulse   = 1 + 0.05 * Math.sin(Date.now() / 170);
			var coarse  = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
			ctx.save();
			ctx.globalAlpha = alpha;
			ctx.translate(vw / 2, vh * 0.70);
			ctx.scale(pulse, pulse);
			ctx.textAlign = 'center';
			ctx.font = '800 21px system-ui, sans-serif';
			ctx.fillStyle = '#ff4d8d';
			ctx.fillText('TOUCHE POUR SAUTER', 0, 0);
			ctx.font = '700 14px system-ui, sans-serif';
			ctx.fillStyle = '#ffffff';
			ctx.fillText('La balle tombe dans ' + remain.toFixed(1).replace('.', ',') + ' s', 0, 24);
			ctx.font = '600 12px system-ui, sans-serif';
			ctx.fillStyle = '#c8d2f0';
			ctx.fillText(coarse ? 'Touche l’écran maintenant' : 'Clique ou Espace maintenant', 0, 44);
			ctx.restore();
		}
	}

	function updateFx(dt) {
		var i;
		for (i = particles.length - 1; i >= 0; i--) {
			var p = particles[i];
			p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
			if (p.life <= 0) { particles.splice(i, 1); }
		}
		for (i = popups.length - 1; i >= 0; i--) {
			popups[i].y -= 65 * dt; popups[i].life -= dt;
			if (popups[i].life <= 0) { popups.splice(i, 1); }
		}
		if (flash > 0) { flash = Math.max(0, flash - dt * 1.6); }
		if (shake > 0) { shake = Math.max(0, shake - dt * 32); }
		if (sim) {
			var target = sim.top - logicalH * 0.58;
			if (target < camY) { camY += (target - camY) * Math.min(1, dt * 9); }
		}
	}

	function handleEvents() {
		var ev = sim.events;
		for (var i = 0; i < ev.length; i++) {
			var e = ev[i];
			if (e[0] === 'color') { burst(0, e[2], PALETTE[sim.color].hex, 14, 175); flash = 0.14; flashColor = PALETTE[sim.color].hex; }
		}
		sim.events = [];
	}

	/* --------------------------- Course ------------------------------- */

	function press() {
		if (running && sim && !sim.over) { pending = true; }
	}

	document.addEventListener('keydown', function (ev) {
		if (!running) { return; }
		if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'KeyW') {
			ev.preventDefault();
			if (!ev.repeat) { press(); }
		}
	});
	stageEl.addEventListener('pointerdown', function (ev) {
		ev.preventDefault();
		press();
	});

	function beginRun(st) {
		started = true;
		stageEl.hidden = false;
		resizeCanvas();
		sim = new Sim(makeWorld(st.seed));
		camY = sim.y - logicalH * 0.62;
		startMs = st.start_ms;
		running = true;
		pending = false;
		armed = false;
		particles = []; popups = [];
		lastTs = 0;
		requestAnimationFrame(loop);
	}

	function loop(ts) {
		if (!running) { return; }
		var dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
		lastTs = ts;
		var now = Date.now() + offset;
		var f = Math.floor(((now - startMs) * FPS) / 1000);

		if (f < 0) {
			var count = Math.ceil(-f / FPS);
			if (count !== lastCount) {
				lastCount = count;
				overlayEl.innerHTML = '<div class="ps-count"><b>' + count + '</b></div>';
				setInfo('Prépare-toi…');
			}
			overlayEl.hidden = false;
			pending = false;
		} else {
			overlayEl.hidden = true;
			lastCount = null;
			armed = true;
			/* Le 3-2-1 est fini : sans appui, la balle lâche toute seule. */
			if (sim && !sim.over && !sim.started && sim.presses.length === 0 && f >= DROP_FRAMES) {
				sim.started = true;
				sim.vy = 0;
				sim.events.push(['drop', 0, sim.y]);
			}
			if (sim && sim.presses && sim.presses.length === 0 && f < 3 * FPS) {
				setInfo('Touche l’écran, clique ou Espace pour sauter — sinon la balle tombe !');
			} else {
				setInfo('Ta balle ne passe que sur sa couleur. Cible multicolore = nouvelle couleur.');
			}
			while (!sim.over && sim.t <= f) {
				sim.step(pending);
				pending = false;
			}
			handleEvents();
		}
		updateFx(dt);
		render(dt);

		if (sim.over) {
			running = false;
			endRun();
			return;
		}
		requestAnimationFrame(loop);
	}

	function endRun() {
		if (sim.dead) {
			burst(0, sim.y, PALETTE[sim.color].hex, 28, 310);
			burst(0, sim.y, '#ffffff', 12, 220);
			shake = 12; flash = 0.35; flashColor = '#ff4d8d';
		}
		overlayEl.hidden = false;
		overlayEl.textContent = sim.dead ? '💥' : '🏁';
		setInfo('Partie finie : ' + sim.score + ' points. Envoi du résultat…');
		// Courte animation de fin pendant l'envoi.
		var until = Date.now() + 700, last = performance.now();
		(function fx(ts) {
			var dt = Math.min(0.05, (ts - last) / 1000); last = ts;
			updateFx(dt);
			render(dt);
			if (Date.now() < until && !submitted) { requestAnimationFrame(fx); }
		})(last);
		submitRun(0);
	}

	function submitRun(attempt) {
		ajax('pamg_switch_submit', { match: matchId, presses: JSON.stringify(sim.presses) })
			.then(function (st) {
				submitted = true;
				overlayEl.hidden = true;
				handleState(st);
				startPolling();
			})
			.catch(function (err) {
				if (err.fatal || attempt >= 25) {
					showAlert(err.message);
					setInfo(err.message);
					startPolling();
					return;
				}
				setInfo('Connexion instable… nouvel essai.');
				setTimeout(function () { submitRun(attempt + 1); }, 2000);
			});
	}

	/* ----------------------------- Démarrage -------------------------- */

	function boot() {
		var t0 = Date.now();
		ajax('pamg_switch_state', { match: matchId })
			.then(function (st) {
				var t1 = Date.now();
				offset = st.now_ms - (t0 + t1) / 2;
				handleState(st);
				startPolling();
			})
			.catch(function (err) {
				setInfo(err.message);
				showAlert(err.message);
			});
	}

	window.__pamgSwitchOk = true;
	boot();
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
