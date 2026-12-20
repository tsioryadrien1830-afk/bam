/* PLAYARENA MG — interactions publiques */
(function () {
	'use strict';

	// Fenêtre de confirmation moderne (remplace la boîte blanche du navigateur).
	window.pamgConfirm = function (message, onOk, opts) {
		opts = opts || {};
		var old = document.querySelector('.pamg-modal');
		if (old) { old.parentNode.removeChild(old); }

		var wrap = document.createElement('div');
		wrap.className = 'pamg-modal';
		wrap.setAttribute('role', 'dialog');
		wrap.setAttribute('aria-modal', 'true');

		var card = document.createElement('div');
		card.className = 'pamg-modal-card';

		var mark = document.createElement('div');
		mark.className = 'pamg-modal-mark';
		mark.textContent = opts.icon || '!';

		var title = document.createElement('h3');
		title.className = 'pamg-modal-title';
		title.textContent = opts.title || 'Confirmation';

		var text = document.createElement('p');
		text.className = 'pamg-modal-text';
		text.textContent = message;

		var row = document.createElement('div');
		row.className = 'pamg-modal-actions';

		var no = document.createElement('button');
		no.type = 'button';
		no.className = 'pamg-btn pamg-btn-ghost';
		no.textContent = opts.cancel || 'Annuler';

		var yes = document.createElement('button');
		yes.type = 'button';
		yes.className = 'pamg-btn pamg-btn-gold';
		yes.textContent = opts.ok || 'OK';

		var close = function () {
			document.removeEventListener('keydown', onKey);
			if (wrap.parentNode) { wrap.parentNode.removeChild(wrap); }
		};
		var onKey = function (e) {
			if (e.key === 'Escape') { close(); }
		};

		no.addEventListener('click', close);
		yes.addEventListener('click', function () { close(); if (typeof onOk === 'function') { onOk(); } });
		wrap.addEventListener('click', function (e) { if (e.target === wrap) { close(); } });
		document.addEventListener('keydown', onKey);

		row.appendChild(no);
		row.appendChild(yes);
		card.appendChild(mark);
		card.appendChild(title);
		card.appendChild(text);
		card.appendChild(row);
		wrap.appendChild(card);
		document.body.appendChild(wrap);
	};

	// Copier le numéro Airtel Money.
	document.addEventListener('click', function (e) {
		var btn = e.target.closest('[data-pamg-copy]');
		if (!btn) {
			return;
		}
		var value = btn.getAttribute('data-pamg-copy') || '';
		var done = function () {
			var old = btn.textContent;
			btn.textContent = '✅ Numéro copié';
			setTimeout(function () {
				btn.textContent = old;
			}, 2200);
		};
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(value).then(done).catch(function () {
				window.prompt('Copie ce numéro :', value);
			});
		} else {
			window.prompt('Copie ce numéro :', value);
		}
	});

	// Confirmation avant une action sensible (ex. bascule admin).
	document.addEventListener('click', function (e) {
		var link = e.target.closest('[data-pamg-confirm]');
		if (!link) {
			return;
		}
		e.preventDefault();
		window.pamgConfirm(link.getAttribute('data-pamg-confirm'), function () {
			window.location.href = link.href;
		}, { title: 'Espace gestion', icon: '🔑', ok: 'Ouvrir' });
	});

	// Formatage doux des numéros (033 10 708 97).
	document.querySelectorAll('[data-pamg-phone]').forEach(function (input) {
		input.addEventListener('input', function () {
			var digits = input.value.replace(/\D/g, '').slice(0, 10);
			var out = digits;
			if (digits.length > 2) {
				out = digits.slice(0, 3) + ' ' + digits.slice(3, 5);
			}
			if (digits.length > 5) {
				out += ' ' + digits.slice(5, 8);
			}
			if (digits.length > 8) {
				out += ' ' + digits.slice(8, 10);
			}
			input.value = out;
		});
	});

	// Code à 6 chiffres : ne garder que les chiffres.
	document.querySelectorAll('.pamg-code').forEach(function (input) {
		input.addEventListener('input', function () {
			input.value = input.value.replace(/\D/g, '').slice(0, 6);
		});
	});
	// Dépôt : référence obligatoire côté serveur, mais sans attribut « required » :
	// le message rouge s'affiche juste sous le champ (pas de bulle du navigateur).
	document.querySelectorAll('form[data-pamg-deposit]').forEach(function (form) {
		var ref = form.querySelector('input[name="reference"]');
		var err = form.querySelector('.pamg-field-error');
		if (!ref || !err) {
			return;
		}
		ref.addEventListener('input', function () {
			if (ref.value.trim() !== '') {
				err.hidden = true;
				ref.classList.remove('pamg-invalid');
			}
		});
		form.addEventListener('submit', function (e) {
			if (ref.value.trim() === '') {
				e.preventDefault();
				e.stopImmediatePropagation();
				err.hidden = false;
				ref.classList.add('pamg-invalid');
				ref.focus();
			}
		});
	});

	// Code à 6 chiffres : indicateur ✓ / ✗ pendant la saisie (le contrôle réel reste côté serveur).
	document.querySelectorAll('form[data-pamg-confirm-form]').forEach(function (form) {
		var input = form.querySelector('.pamg-code');
		var state = form.querySelector('.pamg-code-state');
		if (!input || !state) {
			return;
		}
		var paint = function () {
			var n = input.value.length;
			input.classList.remove('pamg-invalid');
			state.classList.remove('bad', 'good');
			if (n === 0) {
				state.textContent = '';
			} else if (n === 6) {
				state.textContent = '✓ 6 chiffres';
				state.classList.add('good');
			} else {
				state.textContent = '✗ ' + n + '/6 chiffres';
				state.classList.add('bad');
			}
		};
		input.addEventListener('input', paint);
		form.addEventListener('submit', function (e) {
			if (input.value.length !== 6) {
				e.preventDefault();
				e.stopImmediatePropagation();
				state.textContent = '✗ Le code doit contenir 6 chiffres.';
				state.classList.add('bad');
				input.classList.add('pamg-invalid');
				input.focus();
			}
		});
	});

	// Bouton réactif : « Envoi… » dès que le formulaire part, et protection contre le double clic.
	document.querySelectorAll('form[data-pamg-busy]').forEach(function (form) {
		var btn = form.querySelector('button[type="submit"]');
		if (!btn) {
			return;
		}
		var label = btn.textContent;
		var reset = function () {
			form.removeAttribute('data-pamg-sending');
			btn.disabled = false;
			btn.classList.remove('is-busy');
			btn.textContent = label;
		};
		form.addEventListener('submit', function (e) {
			if (e.defaultPrevented) {
				return;
			}
			if (form.hasAttribute('data-pamg-sending')) {
				e.preventDefault();
				return;
			}
			form.setAttribute('data-pamg-sending', '1');
			// On désactive après l'envoi : un bouton désactivé trop tôt n'est pas soumis.
			setTimeout(function () {
				btn.classList.add('is-busy');
				btn.textContent = form.getAttribute('data-pamg-busy') || 'Envoi…';
				btn.disabled = true;
			}, 0);
		});
		// Retour arrière (cache du navigateur) : on rend le bouton à nouveau cliquable.
		window.addEventListener('pageshow', function (e) {
			if (e.persisted) {
				reset();
			}
		});
	});
	/* Centrer le jeu à l'écran dès que la partie commence, pour le voir tout de suite. */
	(function () {
		var sels = ['#ps-stage', '#pc-board', '#pd-board', '.pr-center', '.pa-sal-frame'];
		function gameEl() {
			for (var i = 0; i < sels.length; i++) {
				var el = document.querySelector(sels[i]);
				if (el && !el.hidden && el.getClientRects().length) { return el; }
			}
			return null;
		}
		function center() {
			var el = gameEl();
			if (!el) { return; }
			var r = el.getBoundingClientRect();
			var vh = window.innerHeight || document.documentElement.clientHeight;
			if (r.height > vh - 16) { return; }            // déjà plein écran (Vitsika)
			if (r.top >= 0 && r.bottom <= vh) { return; }  // déjà visible en entier
			try { el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' }); }
			catch (e) { el.scrollIntoView(); }
		}
		var wasVisible = false;
		function check() {
			var el = gameEl();
			var vis = !!el;
			if (vis && !wasVisible) { wasVisible = true; setTimeout(center, 60); }
			else if (!vis) { wasVisible = false; }
		}
		window.addEventListener('load', function () { setTimeout(check, 250); });
		if (window.MutationObserver) {
			new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'data-status', 'class', 'style'] });
		}
		setTimeout(check, 600);
	})();
})();
