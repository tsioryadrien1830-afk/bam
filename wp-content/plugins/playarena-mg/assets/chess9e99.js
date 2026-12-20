/**
 * PLAYARENA MG — Échecs : lobby, table d'attente et échiquier.
 */
(function () {
	'use strict';

	// Confirmation décorée (boîte moderne) avec repli sur window.confirm.
	function ask(message, onOk) {
		if (typeof window.pamgConfirm === 'function') { window.pamgConfirm(message, onOk); return; }
		if (window.confirm(message)) { onOk(); }
	}

	var cfg = window.PAMG_CHESS;
	if (!cfg) {
		return;
	}

	var $ = function (sel, root) { return (root || document).querySelector(sel); };
	var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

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

	function showAlert(msg, root) {
		var el = $('.pc-alert', root || document) || $('#pc-alert');
		if (!el) { return; }
		el.textContent = msg;
		el.hidden = false;
		clearTimeout(el._pamgTimer);
		el._pamgTimer = setTimeout(function () { el.hidden = true; }, 6000);
	}

	/* ------------------------------------------------------------------
	 *  Lobby + salle d'attente
	 * ------------------------------------------------------------------ */

	document.addEventListener('click', function (ev) {
		var btn = ev.target.closest('[data-pc-action]');
		if (!btn || btn.disabled) { return; }
		ev.preventDefault();

		var action = btn.getAttribute('data-pc-action');
		var match = btn.getAttribute('data-match') || 0;

		var send = function () {
			btn.disabled = true;
			ajax('pamg_chess_' + action, { match: match })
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

	var waiting = document.querySelector('[data-pc-waiting]');
	if (waiting) {
		var waitId = waiting.getAttribute('data-pc-waiting');
		var waitPoll = function () {
			ajax('pamg_chess_state', { match: waitId })
				.then(function (st) {
					if (st.status === 'playing') { window.location.reload(); return; }
					if (st.status === 'cancelled' || st.status === 'finished') { window.location.href = cfg.lobby; return; }
					setTimeout(waitPoll, 2500);
				})
				.catch(function () { setTimeout(waitPoll, 4000); });
		};
		setTimeout(waitPoll, 1800);
	}

	// Liste des tables ouvertes : mise à jour automatique, sans recharger.
	var openList = document.getElementById('pc-open-list');
	if (openList) {
		var lobbyBusy = false;
		var refreshLobby = function () {
			if (lobbyBusy || document.hidden) { return; }
			lobbyBusy = true;
			ajax('pamg_chess_tables', {})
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
	 *  Échiquier
	 * ------------------------------------------------------------------ */

	var root = document.getElementById('pamg-chess');
	if (!root) { return; }

	var matchId = parseInt(root.getAttribute('data-match'), 10);
	var you = root.getAttribute('data-you');
	var boardEl = $('#pc-board');
	var statusEl = $('#pc-status');
	var clockEl = $('#pc-clock');
	var movesEl = $('#pc-moves');
	var moveCountEl = $('#pc-movecount');
	var resultEl = $('#pc-result');
	var promoEl = $('#pc-promo');
	var alertEl = $('#pc-alert');

	var state = null;
	var resultAnnounced = false;
	var game;
	try {
		game = new Chess();
	} catch (e) {
		// Le moteur d’échecs n’a pas pu se charger (cache ou réseau) :
		// on affiche un message lisible au lieu d’un plateau noir.
		if (boardEl) {
			boardEl.innerHTML = '<div class="pc-board-error">Le plateau n’a pas pu se charger.<br>Recharge la page (Ctrl + F5).</div>';
		}
		return;
	}
	var flipped = you === 'b';
	var selected = null;
	var legal = [];
	var busy = false;
	var pendingPromo = null;
	var secondsLeft = 0;
	var pollTimer = null;
	var errorCount = 0;

	// Glyphes pleins pour les deux camps : la couleur et le liseré sont gérés en CSS.
	var glyphs = {
		w: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
		b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
	};

	function findKing(color) {
		var files = 'abcdefgh';
		for (var i = 0; i < 8; i++) {
			for (var r = 1; r <= 8; r++) {
				var p = game.get(files[i] + r);
				if (p && p.type === 'k' && p.color === color) { return files[i] + r; }
			}
		}
		return null;
	}

	function drawBoard() {
		if (!boardEl) { return; }
		boardEl.innerHTML = '';

		var files = flipped ? ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'] : ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
		var ranks = flipped ? ['1', '2', '3', '4', '5', '6', '7', '8'] : ['8', '7', '6', '5', '4', '3', '2', '1'];
		var last = state && state.last_from ? { from: state.last_from, to: state.last_to } : null;
		var checkSq = game.in_check() ? findKing(game.turn()) : null;

		ranks.forEach(function (rank, ri) {
			files.forEach(function (file, fi) {
				var sq = file + rank;
				var piece = game.get(sq);
				var cell = document.createElement('div');
				cell.className = 'pc-sq ' + ((ri + fi) % 2 === 0 ? 'light' : 'dark');
				cell.setAttribute('data-square', sq);

				if (selected === sq) { cell.classList.add('selected'); }
				if (legal.indexOf(sq) !== -1) { cell.classList.add('legal'); }
				if (last && (last.from === sq || last.to === sq)) { cell.classList.add('last'); }
				if (checkSq === sq) { cell.classList.add('check'); }
				if (selected && castleTargetForRook(sq)) { cell.classList.add('castle'); }

				if (piece) {
					var span = document.createElement('span');
					span.className = 'pc-piece ' + (piece.color === 'w' ? 'white' : 'black');
					span.textContent = glyphs[piece.color][piece.type];
					cell.appendChild(span);
				}

				if (rank === (flipped ? '8' : '1')) {
					var f = document.createElement('i');
					f.className = 'pc-coord pc-file';
					f.textContent = file;
					cell.appendChild(f);
				}
				if (file === (flipped ? 'h' : 'a')) {
					var r = document.createElement('i');
					r.className = 'pc-coord pc-rank';
					r.textContent = rank;
					cell.appendChild(r);
				}

				boardEl.appendChild(cell);
			});
		});

		// Filet de sécurité : si les cases n’ont pas pu être construites,
		// afficher un message clair au lieu d’un plateau noir.
		if (!boardEl.children.length) {
			boardEl.innerHTML = '<div class="pc-board-error">Plateau indisponible. Recharge la page (Ctrl + F5).</div>';
		}
	}

	function renderMoves() {
		if (!movesEl || !state) { return; }
		var list = state.moves || [];
		// Ne touche à la liste que si les coups ont changé (sinon l'utilisateur
		// ne peut pas la faire défiler : elle revenait en bas toutes les 2,5 s).
		var sig = list.length + ':' + (list[list.length - 1] || '');
		if (movesEl._pcSig === sig) { return; }
		var wasNearBottom = (movesEl.scrollHeight - movesEl.scrollTop - movesEl.clientHeight) < 40;
		var oldTop = movesEl.scrollTop;
		var firstDraw = (movesEl._pcSig === undefined);
		movesEl._pcSig = sig;
		movesEl.innerHTML = '';
		for (var i = 0; i < list.length; i += 2) {
			var row = document.createElement('div');
			row.className = 'pc-move-row';

			var n = document.createElement('span');
			n.className = 'pc-move-num';
			n.textContent = (i / 2 + 1) + '.';

			var w = document.createElement('span');
			w.textContent = list[i] || '';

			var b = document.createElement('span');
			b.textContent = list[i + 1] || '';

			row.appendChild(n);
			row.appendChild(w);
			row.appendChild(b);
			movesEl.appendChild(row);
		}
		movesEl.scrollTop = (firstDraw || wasNearBottom) ? movesEl.scrollHeight : oldTop;
		if (moveCountEl) { moveCountEl.textContent = list.length; }
	}

	function updateDots() {
		if (!state) { return; }
		var dotW = $('#pc-dot-w');
		var dotB = $('#pc-dot-b');
		var oppColor = you === 'w' ? 'b' : 'w';
		[dotW, dotB].forEach(function (dot) {
			if (!dot) { return; }
			var color = dot.id === 'pc-dot-w' ? 'w' : 'b';
			var online = color === you ? true : !!state.opp_online;
			dot.classList.toggle('on', online);
			dot.title = online ? 'En ligne' : 'Hors ligne';
		});
	}

	function updateClock() {
		if (!clockEl) { return; }
		var s = Math.max(0, secondsLeft);
		var m = Math.floor(s / 60);
		var sec = s % 60;
		clockEl.textContent = String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
		clockEl.classList.toggle('low', s <= 30);
	}

	function updateStatus() {
		if (!statusEl || !state) { return; }
		if (state.status !== 'playing') {
			statusEl.textContent = state.reason_label || 'Partie terminée';
			statusEl.classList.remove('turn');
			return;
		}
		var txt;
		if (state.your_turn) {
			txt = game.in_check() ? 'Échec ! À toi de jouer' : 'À toi de jouer';
		} else {
			txt = game.in_check() ? 'Échec ! Tour de l’adversaire' : 'Tour de l’adversaire';
		}
		statusEl.textContent = txt;
		statusEl.classList.toggle('turn', !!state.your_turn);
	}

	function updateBalance() {
		if (!state) { return; }
		var chip = document.querySelector('.pa-chip b');
		if (chip) { chip.textContent = money(state.balance); }
	}

	function showResult() {
		if (!resultEl || !state) { return; }
		resultEl.hidden = false;

		var title;
		var text;
		var cls;

		if (state.result === '1/2-1/2') {
			title = 'Match nul';
			text = 'Les mises de ' + money(state.stake) + ' sont remboursées.';
			cls = 'draw';
		} else if (state.winner === state.you) {
			title = 'Victoire !';
			text = 'Tu reçois la cagnotte de ' + money(state.pot) + '.';
			cls = 'win';
		} else {
			title = 'Défaite';
			text = 'Tu perds ta mise de ' + money(state.stake) + '.';
			cls = 'loss';
		}

		if (!resultAnnounced) {
			resultAnnounced = true;
			if (state.result !== '1/2-1/2') {
				try {
					document.dispatchEvent(new CustomEvent('pamg:result', { detail: state.winner === state.you ? 'win' : 'lose' }));
				} catch (e) {}
			}
		}

		resultEl.className = 'pc-result ' + cls;
		resultEl.innerHTML = '';

		var card = document.createElement('div');
		card.className = 'pc-result-card';

		var ico = document.createElement('span');
		ico.className = 'pc-result-ico';
		ico.textContent = cls === 'win' ? '🏆' : (cls === 'draw' ? '🤝' : '♟️');

		var h = document.createElement('h3');
		h.textContent = title;

		var p = document.createElement('p');
		p.textContent = text;

		var reason = document.createElement('p');
		reason.className = 'pc-result-reason';
		reason.textContent = state.reason_label || '';

		var actions = document.createElement('div');
		actions.className = 'pc-result-actions';

		var back = document.createElement('a');
		back.className = 'pamg-btn pamg-btn-gold';
		back.href = cfg.lobby;
		back.textContent = 'Retour aux échecs';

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
		var prevFen = state ? state.fen : '';
		state = st;

		if (st.fen && st.fen !== prevFen) {
			try {
				game = new Chess(st.fen);
			} catch (e) {
				game = new Chess();
			}
			selected = null;
			legal = [];
		}

		secondsLeft = Number(st.seconds_left) || 0;
		if (!window.__pcShown) {
			window.__pcShown = true;
			var fr = boardEl && boardEl.parentNode;
			if (fr && fr.scrollIntoView) {
				try { fr.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) { fr.scrollIntoView(); }
			}
		}
		drawBoard();
		renderMoves();
		updateStatus();
		updateDots();
		updateClock();
		updateBalance();

		if (st.status !== 'playing') {
			stopPolling();
			showResult();
		} else if (!pollTimer) {
			startPolling();
		}
	}

	function refresh() {
		return ajax('pamg_chess_state', { match: matchId })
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

	// Roque au toucher : roi sélectionné, puis tape sur sa tour (geste courant sur
	// téléphone) au lieu de viser la case deux pas plus loin. Renvoie la case
	// d'arrivée du roi (g ou c) si ce roque est légal, sinon null.
	function castleTargetForRook(rookSq) {
		if (!selected || !rookSq) { return null; }
		var king = game.get(selected);
		var rook = game.get(rookSq);
		if (!king || king.type !== 'k' || !rook || rook.type !== 'r' || rook.color !== king.color) { return null; }
		if (rookSq.charAt(1) !== selected.charAt(1)) { return null; }
		var side = rookSq.charAt(0) === 'h' ? 'k' : (rookSq.charAt(0) === 'a' ? 'q' : '');
		if (!side) { return null; }
		var list = game.moves({ square: selected, verbose: true });
		for (var i = 0; i < list.length; i++) {
			if (list[i].flags && list[i].flags.indexOf(side) !== -1) { return list[i].to; }
		}
		return null;
	}

	function selectSquare(sq) {
		selected = sq;
		legal = game.moves({ square: sq, verbose: true }).map(function (m) { return m.to; });
		drawBoard();
	}

	function tryMove(from, to, promotion) {
		if (busy) { return; }
		busy = true;

		ajax('pamg_chess_move', { match: matchId, from: from, to: to, promotion: promotion || '' })
			.then(applyState)
			.catch(function (err) {
				showAlert(err.message);
				return refresh();
			})
			.then(function () {
				busy = false;
				selected = null;
				legal = [];
				if (state && state.status === 'playing') { drawBoard(); }
			});
	}

	boardEl.addEventListener('click', function (ev) {
		var cell = ev.target.closest('.pc-sq');
		if (!cell || !state || state.status !== 'playing' || !state.your_turn || busy) { return; }

		var sq = cell.getAttribute('data-square');
		var piece = game.get(sq);

		if (selected) {
			if (sq === selected) {
				selected = null;
				legal = [];
				drawBoard();
				return;
			}
			if (legal.indexOf(sq) !== -1) {
				var moving = game.get(selected);
				var isPromo = moving && moving.type === 'p' &&
					((moving.color === 'w' && sq.charAt(1) === '8') || (moving.color === 'b' && sq.charAt(1) === '1'));

				if (isPromo) {
					pendingPromo = { from: selected, to: sq };
					if (promoEl) { promoEl.hidden = false; }
					return;
				}

				var from = selected;
				selected = null;
				legal = [];
				tryMove(from, sq, '');
				return;
			}
			var castleTo = castleTargetForRook(sq);
			if (castleTo) {
				var kingFrom = selected;
				selected = null;
				legal = [];
				tryMove(kingFrom, castleTo, '');
				return;
			}
			if (piece && piece.color === state.you) {
				selectSquare(sq);
				return;
			}
			selected = null;
			legal = [];
			drawBoard();
			return;
		}

		if (piece && piece.color === state.you) {
			selectSquare(sq);
		}
	});

	if (promoEl) {
		promoEl.addEventListener('click', function (ev) {
			var btn = ev.target.closest('[data-promo]');
			if (btn && pendingPromo) {
				var p = pendingPromo;
				pendingPromo = null;
				promoEl.hidden = true;
				selected = null;
				legal = [];
				tryMove(p.from, p.to, btn.getAttribute('data-promo'));
				return;
			}
			if (ev.target === promoEl) {
				pendingPromo = null;
				promoEl.hidden = true;
			}
		});
	}

	var resignBtn = $('#pc-resign');
	if (resignBtn) {
		resignBtn.addEventListener('click', function () {
			ask(cfg.strings.resign, function () {
				resignBtn.disabled = true;
				ajax('pamg_chess_resign', { match: matchId })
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
			secondsLeft = Math.max(0, secondsLeft - 1);
			updateClock();
		}
	}, 1000);

	drawBoard();
	updateClock();
	refresh();
})();
