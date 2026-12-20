/**
 * PLAYARENA MG — Rami 13 : lobby, salle d'attente, table de jeu.
 */
(function () {
	'use strict';

	// Confirmation décorée (boîte moderne) avec repli sur window.confirm.
	function ask(message, onOk) {
		if (typeof window.pamgConfirm === 'function') { window.pamgConfirm(message, onOk); return; }
		if (window.confirm(message)) { onOk(); }
	}

	var cfg = window.PAMG_RAMI;
	if (!cfg) {
		return;
	}

	var $ = function (sel, root) { return (root || document).querySelector(sel); };

	function money(n) {
		return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' Ar';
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
					throw new Error((json && json.data && json.data.message) || cfg.strings.error);
				}
				return json.data;
			});
	}

	function showAlert(msg) {
		var el = $('#pr-alert');
		if (!el) { return; }
		el.textContent = msg;
		el.hidden = false;
		clearTimeout(el._t);
		el._t = setTimeout(function () { el.hidden = true; }, 6000);
	}

	/* ------------------------------------------------------------------
	 *  Cartes
	 * ------------------------------------------------------------------ */

	var SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' };
	var NAMES = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };

	function cardInfo(id) {
		if (id.charAt(0) === 'X') {
			return { joker: true, suit: '', rank: 0, label: 'Joker', red: false };
		}
		var suit = id.charAt(0);
		var rank = parseInt(id.slice(1), 10);
		return {
			joker: false,
			suit: suit,
			rank: rank,
			label: (NAMES[rank] || String(rank)),
			red: suit === 'H' || suit === 'D'
		};
	}

	function cardEl(id, small) {
		var info = cardInfo(id);
		var el = document.createElement('div');
		el.className = 'pr-card' + (small ? ' small' : '') + (info.red ? ' red' : '') + (info.joker ? ' joker' : '');
		el.setAttribute('data-card', id);

		if (info.joker) {
			el.innerHTML = '<span class="pr-joker">🃏</span><em>Joker</em>';
			return el;
		}

		var corner = document.createElement('span');
		corner.className = 'pr-corner';
		corner.textContent = info.label;

		var suit = document.createElement('span');
		suit.className = 'pr-suit';
		suit.textContent = SUITS[info.suit];

		var big = document.createElement('span');
		big.className = 'pr-big';
		big.textContent = SUITS[info.suit];

		el.appendChild(corner);
		el.appendChild(big);
		el.appendChild(suit);
		return el;
	}

	function sortHand(ids) {
		return ids.slice().sort(function (a, b) {
			var ia = cardInfo(a), ib = cardInfo(b);
			if (ia.joker !== ib.joker) { return ia.joker ? 1 : -1; }
			if (ia.suit !== ib.suit) { return ia.suit < ib.suit ? -1 : 1; }
			return ia.rank - ib.rank;
		});
	}

	/* ------------------------------------------------------------------
	 *  Lobby
	 * ------------------------------------------------------------------ */

	document.addEventListener('click', function (ev) {
		var btn = ev.target.closest('[data-pr-action]');
		if (!btn || btn.disabled) { return; }
		ev.preventDefault();

		var action = btn.getAttribute('data-pr-action');
		var match = btn.getAttribute('data-match') || 0;
		var seats = btn.getAttribute('data-seats') || 2;

		var send = function () {
			btn.disabled = true;
			var payload = { match: match };
			if (action === 'create') { payload.seats = seats; }

			ajax('pamg_rami_' + action, payload)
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
		if (action === 'resign') { ask(cfg.strings.resign, send); return; }
		send();
	});

	var waiting = document.querySelector('[data-pr-waiting]');
	if (waiting) {
		var waitId = waiting.getAttribute('data-pr-waiting');
		var waitPoll = function () {
			ajax('pamg_rami_state', { match: waitId })
				.then(function (st) {
					if (st.status === 'playing') { window.location.reload(); return; }
					if (st.status === 'cancelled' || st.status === 'finished') { window.location.href = cfg.lobby; return; }
					setTimeout(waitPoll, 3000);
				})
				.catch(function () { setTimeout(waitPoll, 5000); });
		};
		setTimeout(waitPoll, 2000);
	}

	// Liste des tables ouvertes : mise à jour automatique, sans recharger.
	var openList = document.getElementById('pr-open-list');
	if (openList) {
		var lobbyBusy = false;
		var refreshLobby = function () {
			if (lobbyBusy || document.hidden) { return; }
			lobbyBusy = true;
			ajax('pamg_rami_tables', {})
				.then(function (data) {
					var html = (data && data.html) ? data.html : '';
					if (html && html !== openList.innerHTML) { openList.innerHTML = html; }
				})
				.catch(function () {})
				.then(function () { lobbyBusy = false; });
		};
		setInterval(refreshLobby, 4000);
		document.addEventListener('visibilitychange', function () {
			if (!document.hidden) { refreshLobby(); }
		});
	}

	/* ------------------------------------------------------------------
	 *  Table
	 * ------------------------------------------------------------------ */

	var root = document.getElementById('pamg-rami');
	if (!root) { return; }

	var matchId = parseInt(root.getAttribute('data-match'), 10);
	var state = null;
	var resultAnnounced = false;
	var selected = [];
	var busy = false;
	var seconds = 0;
	var pollTimer = null;
	var errorCount = 0;
	var suppressClick = 0;

	// Ordre choisi par le joueur (glisser-déposer), conservé sur cet appareil.
	var orderKey = 'pamg_rami_order_' + matchId;
	var handOrder = [];
	try {
		handOrder = JSON.parse(localStorage.getItem(orderKey) || '[]');
	} catch (e) {
		handOrder = [];
	}
	if (!Array.isArray(handOrder)) { handOrder = []; }

	function persistOrder() {
		handOrder = Array.prototype.map.call(handEl.querySelectorAll('.pr-card'), function (el) {
			return el.getAttribute('data-card');
		});
		try { localStorage.setItem(orderKey, JSON.stringify(handOrder)); } catch (e) {}
	}

	function orderedHand(ids) {
		if (!handOrder.length) { return ids; }
		var rank = {};
		handOrder.forEach(function (id, i) { rank[id] = i; });
		var known = ids.filter(function (id) { return Object.prototype.hasOwnProperty.call(rank, id); });
		var fresh = ids.filter(function (id) { return !Object.prototype.hasOwnProperty.call(rank, id); });
		known.sort(function (a, b) { return rank[a] - rank[b]; });
		return known.concat(fresh);
	}

	var handEl = $('#pr-hand');
	var discardEl = $('#pr-discard-card');
	var stockEl = $('#pr-stock');
	var stockCountEl = $('#pr-stock-count');
	var statusEl = $('#pr-status');
	var opponentsEl = $('#pr-opponents');
	var meldsEl = $('#pr-melds');
	var clockEl = $('#pr-clock');
	var logEl = $('#pr-log');
	var resultEl = $('#pr-result');
	var meldBtn = $('#pr-btn-meld');
	var discardBtn = $('#pr-btn-discard');
	var undoBtn = $('#pr-btn-undo');

	var handSig = '';

	function renderHand(force) {
		if (!state) { handEl.innerHTML = ''; handSig = ''; return; }
		// Ne jamais reconstruire la main pendant un glisser-déposer :
		// sinon la carte lâchée revient à sa place au rafraîchissement.
		if (!force && drag && drag.active) { return; }
		var ids = orderedHand(sortHand(state.hand || []));
		var sig = ids.join(',') + '|' + selected.join(',');
		if (!force && sig === handSig) { return; }
		handSig = sig;

		handEl.innerHTML = '';

		ids.forEach(function (id) {
			var el = cardEl(id, false);
			if (selected.indexOf(id) !== -1) { el.classList.add('selected'); }
			el.addEventListener('click', function () {
				if (Date.now() < suppressClick) { return; }
				toggleCard(id);
			});
			handEl.appendChild(el);
		});
	}

	// Glisser-déposer des cartes pour les ranger (souris et tactile).
	var drag = null;

	handEl.addEventListener('pointerdown', function (ev) {
		if (!state || state.status !== 'playing') { return; }
		var card = ev.target.closest('.pr-card');
		if (!card) { return; }
		drag = { el: card, x: ev.clientX, y: ev.clientY, active: false, id: card.getAttribute('data-card') };
	});

	window.addEventListener('pointermove', function (ev) {
		if (!drag) { return; }
		var dx = ev.clientX - drag.x;
		var dy = ev.clientY - drag.y;
		if (!drag.active) {
			// On ne démarre que sur un mouvement horizontal (le scroll vertical reste libre).
			if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy)) { return; }
			drag.active = true;
			drag.el.classList.add('dragging');
			try { drag.el.setPointerCapture(ev.pointerId); } catch (e) {}
		}
		ev.preventDefault();
		var under = document.elementFromPoint(ev.clientX, ev.clientY);
		var target = under ? under.closest('.pr-card') : null;
		if (target && target !== drag.el && target.parentNode === handEl) {
			var r = target.getBoundingClientRect();
			handEl.insertBefore(drag.el, ev.clientX < r.left + r.width / 2 ? target : target.nextSibling);
		}
		drag.x = ev.clientX;
		drag.y = ev.clientY;
	}, { passive: false });

	function endDrag(ev) {
		if (!drag) { return; }
		if (drag.active) {
			drag.el.classList.remove('dragging');
			persistOrder();
			suppressClick = Date.now() + 350;
		}
		if (ev && ev.pointerId !== undefined && drag.el.hasPointerCapture && drag.el.hasPointerCapture(ev.pointerId)) {
			try { drag.el.releasePointerCapture(ev.pointerId); } catch (e) {}
		}
		drag = null;
	}

	window.addEventListener('pointerup', endDrag);
	window.addEventListener('pointercancel', endDrag);

	function toggleCard(id) {
		if (!state || state.status !== 'playing' || !state.your_turn) { return; }
		var i = selected.indexOf(id);
		if (i === -1) {
			selected.push(id);
		} else {
			selected.splice(i, 1);
		}
		renderHand();
		updateButtons();
	}

	function renderDiscard() {
		discardEl.innerHTML = '';
		if (!state || !state.discard || !state.discard.length) { return; }
		discardEl.appendChild(cardEl(state.discard[state.discard.length - 1], false));
	}

	function renderOpponents() {
		opponentsEl.innerHTML = '';
		if (!state) { return; }

		(state.players || []).forEach(function (p) {
			if (p.id === state.you) { return; }
			var box = document.createElement('div');
			box.className = 'pr-opp' + (p.out ? ' out' : '') + (state.turn === p.id ? ' turn' : '');

			var head = document.createElement('div');
			head.className = 'pr-opp-head';
			head.innerHTML = '<b>' + escapeHtml(p.name) + '</b>' +
				'<span class="pr-dot' + (p.online ? ' on' : '') + '"></span>';

			var count = document.createElement('div');
			count.className = 'pr-opp-count';
			count.textContent = p.out ? 'Abandon' : (p.count + ' cartes');

			box.appendChild(head);
			box.appendChild(count);

			var melds = document.createElement('div');
			melds.className = 'pr-opp-melds';
			(p.melds || []).forEach(function (group) {
				var row = document.createElement('div');
				row.className = 'pr-meld-row';
				group.forEach(function (id) { row.appendChild(cardEl(id, true)); });
				melds.appendChild(row);
			});
			box.appendChild(melds);

			opponentsEl.appendChild(box);
		});
	}

	function renderMelds() {
		meldsEl.innerHTML = '';
		if (!state) { return; }

		var head = document.createElement('div');
		head.className = 'pr-melds-head';
		head.innerHTML = '<span>Tes combinaisons</span><span>' +
			(state.opened ? 'Ouvert' : (state.min_open > 0 ? ('Ouverture : ' + (state.pending || 0) + ' / ' + state.min_open + ' pts') : ('Points posés : ' + (state.pending || 0)))) +
			'</span>';
		meldsEl.appendChild(head);

		var wrap = document.createElement('div');
		wrap.className = 'pr-melds-list';

		(state.pending_groups || []).forEach(function (group) {
			var row = document.createElement('div');
			row.className = 'pr-meld-row pending';
			group.forEach(function (id) { row.appendChild(cardEl(id, true)); });
			wrap.appendChild(row);
		});

		(state.melds || []).forEach(function (group) {
			var row = document.createElement('div');
			row.className = 'pr-meld-row';
			group.forEach(function (id) { row.appendChild(cardEl(id, true)); });
			wrap.appendChild(row);
		});

		if (!(state.melds || []).length && !(state.pending_groups || []).length) {
			var empty = document.createElement('span');
			empty.className = 'pamg-muted';
			empty.textContent = 'Aucune combinaison posée.';
			wrap.appendChild(empty);
		}

		meldsEl.appendChild(wrap);
	}

	function updateButtons() {
		if (!state) { return; }
		var myTurn = state.status === 'playing' && state.your_turn;
		var canAct = myTurn && state.phase === 'play';
		var canMeld = canAct && selected.length >= 3 && selected.length <= 4;
		var canDiscard = canAct && selected.length === 1;

		if (meldBtn) { meldBtn.disabled = busy || !canMeld; }
		if (discardBtn) { discardBtn.disabled = busy || !canDiscard; }
	}

	function updateStatus() {
		if (!state) { return; }
		if (state.status !== 'playing') {
			statusEl.textContent = 'Partie terminée';
			statusEl.classList.remove('turn');
			return;
		}
		var text;
		if (state.your_turn) {
			text = state.phase === 'draw' ? 'À toi : pioche une carte' : 'À toi : pose ou jette';
		} else {
			text = 'Tour de ' + nameOf(state.turn);
		}
		statusEl.textContent = text;
		statusEl.classList.toggle('turn', !!state.your_turn);
	}

	function nameOf(id) {
		var found = 'l’adversaire';
		(state.players || []).forEach(function (p) {
			if (p.id === id) { found = p.name; }
		});
		return found;
	}

	function updateClock() {
		if (!clockEl) { return; }
		var s = Math.max(0, seconds);
		clockEl.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
		clockEl.classList.toggle('low', s <= 15);
	}

	function updateLog() {
		if (!logEl || !state) { return; }
		logEl.innerHTML = '';
		(state.log || []).slice().reverse().forEach(function (line) {
			var p = document.createElement('div');
			p.textContent = line;
			logEl.appendChild(p);
		});
	}

	function updateBalance() {
		if (!state) { return; }
		var chip = document.querySelector('.pa-chip b');
		if (chip) { chip.textContent = money(state.balance); }
	}

	function render() {
		if (!state) { return; }
		renderHand();
		renderDiscard();
		renderOpponents();
		renderMelds();
		updateStatus();
		updateClock();
		updateLog();
		updateButtons();
		updateBalance();

		if (stockCountEl) { stockCountEl.textContent = state.stock || 0; }
		if (undoBtn) { undoBtn.hidden = !(state.pending_groups && state.pending_groups.length); }

		if (state.status !== 'playing') {
			stopPolling();
			showResult();
		} else if (!pollTimer) {
			startPolling();
		}
	}

	function showResult() {
		if (!resultEl || !state) { return; }
		resultEl.hidden = false;

		var win = state.winner === state.you;
		var cls = win ? 'win' : 'loss';

		if (!resultAnnounced) {
			resultAnnounced = true;
			try {
				document.dispatchEvent(new CustomEvent('pamg:result', { detail: win ? 'win' : 'lose' }));
			} catch (e) {}
		}

		resultEl.className = 'pr-result ' + cls;
		resultEl.innerHTML = '';

		var card = document.createElement('div');
		card.className = 'pr-result-card';

		var ico = document.createElement('span');
		ico.className = 'pr-result-ico';
		ico.textContent = win ? '🏆' : '🃏';

		var h = document.createElement('h3');
		h.textContent = win ? 'Victoire !' : 'Défaite';

		var p = document.createElement('p');
		if (win) {
			p.textContent = 'Tu reçois la cagnotte de ' + money(state.pot) + '.';
		} else {
			p.textContent = 'Tu perds ta mise de ' + money(state.stake) + '.';
		}

		var reason = document.createElement('p');
		reason.className = 'pr-result-reason';
		reason.textContent = state.reason === 'timeout' ? 'Temps écoulé' : (state.reason === 'abandon' ? 'Abandon' : 'Main vide');

		var actions = document.createElement('div');
		actions.className = 'pr-result-actions';
		var back = document.createElement('a');
		back.className = 'pamg-btn pamg-btn-gold';
		back.href = cfg.lobby;
		back.textContent = 'Retour au Rami';
		actions.appendChild(back);

		card.appendChild(ico);
		card.appendChild(h);
		card.appendChild(p);
		card.appendChild(reason);
		card.appendChild(actions);
		resultEl.appendChild(card);
	}

	function applyState(st) {
		errorCount = 0;
		state = st;
		seconds = Number(st.seconds) || 0;
		selected = selected.filter(function (id) { return (st.hand || []).indexOf(id) !== -1; });
		render();
	}

	function refresh() {
		return ajax('pamg_rami_state', { match: matchId })
			.then(applyState)
			.catch(function (err) {
				errorCount++;
				if (errorCount === 3) { showAlert(err.message || cfg.strings.offline); }
			});
	}

	function startPolling() {
		if (pollTimer) { return; }
		pollTimer = setInterval(refresh, 2500);
	}

	function stopPolling() {
		if (pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	function act(action, data) {
		if (busy) { return; }
		busy = true;
		updateButtons();
		ajax(action, data)
			.then(function (st) {
				selected = [];
				applyState(st);
			})
			.catch(function (err) {
				showAlert(err.message);
				return refresh();
			})
			.then(function () {
				busy = false;
				updateButtons();
			});
	}

	if (meldBtn) {
		meldBtn.addEventListener('click', function () {
			if (!state || selected.length < 3) { return; }
			act('pamg_rami_meld', { match: matchId, cards: JSON.stringify(selected) });
		});
	}

	if (discardBtn) {
		discardBtn.addEventListener('click', function () {
			if (!state || selected.length !== 1) { return; }
			act('pamg_rami_discard', { match: matchId, card: selected[0] });
		});
	}

	if (stockEl) {
		stockEl.addEventListener('click', function () {
			if (!state || !state.your_turn || state.phase !== 'draw') { return; }
			act('pamg_rami_draw', { match: matchId, source: 'stock' });
		});
	}

	var discardPile = $('#pr-discard');
	if (discardPile) {
		discardPile.addEventListener('click', function () {
			if (!state || !state.your_turn || state.phase !== 'draw') { return; }
			if (!state.discard || !state.discard.length) { return; }
			act('pamg_rami_draw', { match: matchId, source: 'discard' });
		});
	}

	if (undoBtn) {
		undoBtn.addEventListener('click', function () {
			if (!state || !(state.pending_groups || []).length) { return; }
			act('pamg_rami_undo', { match: matchId });
		});
	}

	var resignBtn = $('#pr-btn-resign');
	if (resignBtn) {
		resignBtn.addEventListener('click', function () {
			ask(cfg.strings.resign, function () {
				resignBtn.disabled = true;
				ajax('pamg_rami_resign', { match: matchId })
					.then(applyState)
					.catch(function (err) {
						resignBtn.disabled = false;
						showAlert(err.message);
					});
			});
		});
	}

	setInterval(function () {
		if (state && state.status === 'playing') {
			seconds = Math.max(0, seconds - 1);
			updateClock();
		}
	}, 1000);

	function escapeHtml(s) {
		return String(s).replace(/[&<>"']/g, function (c) {
			return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
		});
	}

	refresh();
})();
