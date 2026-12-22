/*!
 * Prism — an Apple-style LuCI theme for everyday users
 * UI runtime: appearance, navigation, charts and the dashboard.
 *
 * This file has no LuCI dependency. LuCI-specific glue (menu tree,
 * ubus calls) lives in luci-static/resources/menu-prism.js; the
 * preview pages feed it mock data instead.
 *
 * Licensed under the Apache License 2.0.
 */
(function (window, document) {
	'use strict';

	const C = window.Carbon = window.Carbon || {};

	/* Remember the entry before firmware homepages rewrite browser history. */
	C.initialPath = window.location ? window.location.pathname : '';

	/* directory this script was loaded from (…/luci-static/prism/). The theme
	   template appends ?v=<package version>, the single version source. */
	const SRC = (document.currentScript && document.currentScript.src) || '';
	const BASE = SRC.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
	C.version = (/[?&]v=([0-9A-Za-z._-]+)/.exec(SRC) || [])[1] || C.version || 'dev';

	/* Fold the theme version into L.env.resource_version the moment
	 * LuCI assigns window.L. This file loads in the theme header,
	 * before luci.js creates L; the base header then assigns
	 * `L = new LuCI(...)`, the view template asks ui to instantiate
	 * the view, and only afterwards does the theme footer run.
	 * Mutating resource_version in the footer (r14) raced the async
	 * ui load: on a warm cache instantiateView could request the
	 * view module with the LuCI-only cache key before the footer
	 * script was even parsed, so browsers kept running the stale
	 * view JS (capsule would not switch back) after upgrading.
	 * Intercepting the assignment makes every later require — view
	 * modules included — carry the theme version, deterministically.
	 * LuCI's own ui/rpc/form requires fire inside the constructor,
	 * before the assignment, and keep the plain LuCI key. */
	(function bustRequireCache() {
		const bust = (L) => {
			try {
				if (L && L.env && typeof L.env.resource_version === 'string' &&
				    L.env.resource_version.indexOf(C.version) < 0)
					L.env.resource_version =
						(L.env.resource_version ? L.env.resource_version + '-' : '') + C.version;
			} catch (e) { /* cache busting must never break the page */ }
			return L;
		};
		if (window.L) { bust(window.L); return; }
		let current;
		try {
			Object.defineProperty(window, 'L', {
				configurable: true,
				enumerable: true,
				get() { return current; },
				set(v) { current = bust(v); }
			});
		} catch (e) { /* footer fallback still applies */ }
	})();

	/* Merged-page capsule fallback switcher. Root cause of the
	 * cannot-switch-back saga (r11-r17): the merged view loaded the
	 * settings via L.require('view.system.prism-update'), and LuCI
	 * auto-instantiates view.* modules over #view — so opening the
	 * settings destroyed the dashboard pane, and switching back had
	 * nothing to show. The settings now live in the plain resource
	 * module prism.settings, which never touches #view. This
	 * header-loaded fallback stays as belt and braces (it is always
	 * the current release via ?v=<theme version>, even if a browser
	 * serves a stale cached view JS): pointerdown (capture,
	 * coordinate hit-tested, so an overlay/inert/click suppressor
	 * cannot eat it) and click (capture, keyboard) apply the pane
	 * state in place without stopping propagation — the view handler
	 * still runs for the settings lazy-load and the slide animation —
	 * and a 400 ms watchdog reconciles panes with the active
	 * segment/hash. No reload: switching is in place again. */
	(function capsuleFallback() {
		function applyPane(key, animateEnter) {
			/* language switch in flight: swap panes silently, no entrance */
			if (document.documentElement.classList.contains('cb-lang-switching'))
				animateEnter = false;
			const dash = document.getElementById('prism-dashboard');
			const settings = document.getElementById('prism-merged-settings');
			if (!dash || !settings) return false;
			const incoming = key === 'settings' ? settings : dash;
			const switching = incoming.hidden ||
				incoming.style.getPropertyValue('display') === 'none';
			[ [ dash, 'dashboard' ], [ settings, 'settings' ] ].forEach(([ pane, k ]) => {
				const on = k === key;
				pane.hidden = !on;
				if (on) pane.style.removeProperty('display');
				else pane.style.setProperty('display', 'none', 'important');
				if (!on) {
					pane.classList.remove('cb-merged-pane-enter');
					delete pane.dataset.cbEntered;
					clearTimeout(pane._cbEnterTimer);
				}
				else if (animateEnter && switching) {
					/* Start the Fade Slide Up HERE, on pointerdown,
					 * in the same task that unhides the pane. This
					 * fallback swaps panes on press, but the view
					 * only added the entrance class on click — so
					 * the incoming pane first painted at its final
					 * position, then dropped 38px to the animation's
					 * first keyframe and rose: the downward hitch
					 * before every capsule switch. cbEntered tells
					 * the view this showing already animated, so
					 * its click handler must not restart it (a long
					 * press outlives the class, hence a flag that
					 * only clears when the pane hides again). */
					pane.classList.add('cb-merged-pane-enter');
					pane.dataset.cbEntered = '1';
					clearTimeout(pane._cbEnterTimer);
					pane._cbEnterTimer = setTimeout(() =>
						pane.classList.remove('cb-merged-pane-enter'), 1050);
				}
			});
			if (animateEnter && switching) window.scrollTo(0, 0);
			document.querySelectorAll('.cb-merged-seg').forEach((seg) => {
				let activeBtn = null;
				seg.querySelectorAll('.cb-merged-seg-btn[data-pane]').forEach((b) => {
					const on = b.getAttribute('data-pane') === key;
					b.classList.toggle('cb-merged-seg-btn-active', on);
					b.setAttribute('aria-selected', on ? 'true' : 'false');
					if (on) activeBtn = b;
				});
				const thumb = seg.querySelector('.cb-merged-seg-thumb');
				if (thumb && activeBtn && activeBtn.offsetWidth) {
					const segRect = seg.getBoundingClientRect();
					const btnRect = activeBtn.getBoundingClientRect();
					thumb.style.width = btnRect.width + 'px';
					thumb.style.transform = 'translateX(' +
						(btnRect.left - segRect.left - seg.clientLeft) + 'px)';
				}
			});
			return true;
		}
		function switchTo(key) {
			/* in place: apply the pane state and the hash; the view
			 * handler (not stopped) lazy-loads settings / animates */
			if (!applyPane(key, true)) return;
			try {
				history.replaceState(null, '',
					location.pathname + location.search + '#' + key);
			} catch (err) { /* hash is a nicety, never break the switch */ }
		}
		function segBtnAt(x, y) {
			let found = null;
			document.querySelectorAll('.cb-merged-seg-btn[data-pane]').forEach((b) => {
				const r = b.getBoundingClientRect();
				if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
					found = b;
			});
			return found;
		}
		function onPress(e) {
			let btn = e.target && e.target.closest &&
				e.target.closest('.cb-merged-seg-btn[data-pane]');
			if (!btn && typeof e.clientX === 'number')
				btn = segBtnAt(e.clientX, e.clientY);
			if (btn)
				switchTo(btn.getAttribute('data-pane') === 'settings'
					? 'settings' : 'dashboard');
		}
		document.addEventListener('pointerdown', onPress, true);
		document.addEventListener('click', onPress, true);
		window.addEventListener('hashchange', () => {
			const h = String(location.hash || '').replace(/^#/, '');
			if (h === 'dashboard' || h === 'settings') applyPane(h, true);
		});
		/* watchdog: panes must always match the active segment/hash */
		if (typeof window.setInterval === 'function') window.setInterval(() => {
			const dash = document.getElementById('prism-dashboard');
			const settings = document.getElementById('prism-merged-settings');
			if (!dash || !settings) return;
			const hash = String(location.hash || '').replace(/^#/, '');
			const active = document.querySelector(
				'.cb-merged-seg-btn-active[data-pane]');
			const want = (hash === 'dashboard' || hash === 'settings')
				? hash
				: (active ? active.getAttribute('data-pane') : null);
			if (!want) return;
			const dashOn = !dash.hidden &&
				dash.style.getPropertyValue('display') !== 'none';
			const settingsOn = !settings.hidden &&
				settings.style.getPropertyValue('display') !== 'none';
			if ((want === 'dashboard') !== dashOn ||
			    (want === 'settings') !== settingsOn)
				applyPane(want);
		}, 400);
	})();

	/* Device subtitle: real model, else architecture. DMI placeholders
	   ("Default string Default string", "To be filled by O.E.M.", …)
	   count as no model. The template passes its resolved label via
	   opts.deviceLabel (it can read /proc/cpuinfo for the CPU line);
	   this is the fallback for preview/tests. */
	const MODEL_PLACEHOLDER = /^(default string|unknown|not specified|not available|to be filled by o\.e\.m\.|system product name|none|n\/a)(\s+(default string|unknown|not specified|not available|to be filled by o\.e\.m\.|system product name|none|n\/a))*$/i;
	C.deviceLabel = function (board) {
		board = board || {};
		const model = String(board.model || '').trim();
		if (model && !MODEL_PLACEHOLDER.test(model)) return model;
		const arch = String((board.release && board.release.target) || board.system || board.board_name || '').trim();
		return MODEL_PLACEHOLDER.test(arch) ? '' : arch;
	};

	/* ------------------------------------------------------------------
	 * Storage (never throws)
	 * ------------------------------------------------------------------ */
	const store = C.store = {
		get(key, def) {
			try { const v = window.localStorage.getItem(key); return v == null ? def : v; }
			catch (e) { return def; }
		},
		set(key, val) {
			try { window.localStorage.setItem(key, val); } catch (e) { /* ignore */ }
		}
	};
	const sessionStore = {
		get(key, def) {
			try { const v = window.sessionStorage.getItem(key); return v == null ? def : v; }
			catch (e) { return def; }
		},
		set(key, val) {
			try { window.sessionStorage.setItem(key, val); } catch (e) { /* ignore */ }
		}
	};

	/* A language switch is not a page change: only the language
	 * capsule thumb may move, and the words swap in place with no
	 * reload at all (see applyLanguageInPlace). The session marker
	 * only covers the rare catalogue-failure fallback reload:
	 * captured as soon as this header script runs, it hard-
	 * suppresses every page/pane/nav entrance for the first
	 * moments of that reloaded page. The same suppression is
	 * applied in go() at click time, stopping an entrance that is
	 * still running while the thumb slides. */
	const langSwitchReload = sessionStore.get('prism.langSwitch', '') === '1';
	let langSwitchTimer = null;
	const suppressPageEnter = (holdMs) => {
		document.documentElement.classList.add('cb-lang-switching');
		document.querySelectorAll('.cb-page-enter, .cb-merged-pane-enter, .cb-nav-enter')
			.forEach((el) => el.classList.remove(
				'cb-page-enter', 'cb-merged-pane-enter', 'cb-nav-enter'));
		clearTimeout(langSwitchTimer);
		if (holdMs) {
			langSwitchTimer = setTimeout(() =>
				document.documentElement.classList.remove('cb-lang-switching'), holdMs);
		}
	};
	if (langSwitchReload) suppressPageEnter(1600);

	/* ------------------------------------------------------------------
	 * i18n — theme strings come from po/<lang>/prism.po, compiled into
	 * i18n/<lang>.js (C.I18N) by scripts/gen-i18n.py and loaded before this
	 * file. Strings without a bundled translation fall back to LuCI's own
	 * catalogues (window._), then English. N_() only marks table strings
	 * for extraction.
	 * ------------------------------------------------------------------ */
	const langAttr = (document.documentElement.getAttribute('lang') || navigator.language || 'en').replace(/_/g, '-');
	/* LuCI language code → catalogue code (same table as the theme header and
	   scripts/gen-i18n.py) */
	const LANG_ALIAS = C.LANG_ALIAS = { 'zh-hans': 'zh-cn', 'zh-sg': 'zh-cn', 'zh-hant': 'zh-tw', 'zh-hk': 'zh-tw', 'zh-mo': 'zh-tw' };
	const LOCALE_ALIAS = { 'zh-cn': 'zh-CN', 'zh-tw': 'zh-TW' };
	C.locale = LOCALE_ALIAS[LANG_ALIAS[langAttr.toLowerCase()] || langAttr.toLowerCase()] || langAttr;
	try { new Intl.NumberFormat(C.locale); } catch (e) { C.locale = 'en-US'; }
	C.lang = C.locale.split('-')[0].toLowerCase();
	const N_ = (s) => s;
	C.t = function (s) {
		const dict = C.I18N || {};
		let out = Object.prototype.hasOwnProperty.call(dict, s) && dict[s] ? dict[s] : null;
		if (out == null && C.lang !== 'en' && typeof window._ === 'function') {
			try { out = window._(s); } catch (e) { out = null; }
		}
		if (typeof out !== 'string' || !out) out = s;
		const args = Array.prototype.slice.call(arguments, 1);
		let i = 0;
		/* one pass, literal values: arguments may contain "%s" or "$&" */
		return args.length ? out.replace(/%[sd]/g, (m) => (i < args.length ? String(args[i++]) : m)) : out;
	};
	const t = C.t;

	/* Menu node display title, recomputed from the English source
	 * title every render: LuCI's _() resolves it through the live
	 * TR table, so re-rendering the nav after an in-place language
	 * switch yields the new language. Translating the already
	 * rendered text instead is impossible for LuCI strings — its
	 * catalogue keys are hashes, with no way back to the source. */
	function menuDisplayTitle(node) {
		if (!node) return '';
		if (typeof node === 'string') return node;
		const source = node.sourceTitle || node.title || '';
		let out = source;
		if (typeof window._ === 'function') {
			try { out = window._(source) || source; } catch (e) { out = source; }
		}
		return t(out);
	}
	C.menuDisplayTitle = menuDisplayTitle;

	/* ------------------------------------------------------------------
	 * Helpers
	 * ------------------------------------------------------------------ */
	const esc = C.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
		({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

	const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
	/* Scroll only `container` (never the document or outer ancestors) so `item`
	   is visible — avoids WebKit's scrollIntoView() bubbling past fixed panels. */
	function scrollIntoContainer(container, item) {
		if (!container || !item) return;
		if (typeof container.getBoundingClientRect !== 'function' || typeof item.getBoundingClientRect !== 'function')
			return;
		if (!(container.scrollHeight > container.clientHeight)) return;
		const cRect = container.getBoundingClientRect();
		const iRect = item.getBoundingClientRect();
		const viewHeight = container.clientHeight || cRect.height;
		if (!viewHeight || !iRect.height) return;
		const top = cRect.top + (container.clientTop || 0);
		const bottom = top + viewHeight;
		let delta = 0;
		if (iRect.top < top)
			delta = iRect.top - top;
		else if (iRect.bottom > bottom)
			delta = Math.min(iRect.bottom - bottom, iRect.top - top);
		if (delta) {
			const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
			container.scrollTop = clamp((container.scrollTop || 0) + delta, 0, maxScroll);
		}
	}
	const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
	const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	const canWaapi = () => typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
	const splitTokens = (val) => {
		if (Array.isArray(val)) return val.map((x) => String(x || '').trim()).filter(Boolean);
		const s = String(val == null ? '' : val).trim();
		if (!s || s === 'none') return [];
		return s.split(/\s+/).filter(Boolean);
	};

	function h(tag, attrs, children) {
		const el = document.createElement(tag);
		if (attrs) {
			for (const k in attrs) {
				const v = attrs[k];
				if (v == null || v === false) continue;
				if (k === 'class') el.className = v;
				else if (k === 'html') el.innerHTML = v;
				else if (k === 'text') el.textContent = v;
				else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
				else el.setAttribute(k, v === true ? '' : v);
			}
		}
		append(el, children);
		return el;
	}
	function append(el, children) {
		if (children == null) return;
		if (!Array.isArray(children)) children = [children];
		children.forEach((c) => {
			if (c == null || c === false) return;
			el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
		});
	}
	C.h = h;

	/* ------------------------------------------------------------------
	 * Formatting
	 * ------------------------------------------------------------------ */
	const fmt = C.fmt = {
		bytes(n, perSec) {
			if (n == null || isNaN(n)) return ['—', ''];
			const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
			let i = 0;
			n = Math.max(0, +n);
			while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
			const s = (i === 0 || n >= 100) ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '');
			return [s, units[i] + (perSec ? '/s' : '')];
		},
		/* "used / total UNIT", both expressed in the total's unit: "149 / 428 MB", "0.99 / 177 MB" */
		pair(a, b) {
			const y = fmt.bytes(b);
			const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
			const v = Math.max(0, +a || 0) / Math.pow(1024, Math.max(0, units.indexOf(y[1])));
			const s = v >= 100 || v === 0 ? String(Math.round(v)) : v >= 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(2).replace(/\.?0+$/, '');
			return s + ' / ' + y[0] + ' ' + y[1];
		},
		bytesStr(n, perSec) {
			const r = fmt.bytes(n, perSec);
			return r[1] ? r[0] + ' ' + r[1] : r[0];
		},
		num(n) {
			if (n == null || isNaN(n)) return '—';
			try { return Number(n).toLocaleString(C.locale); }
			catch (e) { return String(n); }
		},
		duration(sec) {
			if (sec == null || isNaN(sec)) return '—';
			sec = Math.max(0, Math.floor(sec));
			const d = Math.floor(sec / 86400), hr = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
			if (d) return t('%dd %dh', d, hr);
			if (hr) return t('%dh %dm', hr, m);
			return m ? t('%d min', m) : t('<1 min');
		},
		since(sec) {
			const dt = new Date(Date.now() - sec * 1000);
			try {
				return dt.toLocaleString(C.locale,
					{ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
			}
			catch (e) { return dt.toISOString().slice(5, 16).replace('T', ' '); }
		},
		sensorName(name) {
			const raw = String(name || '').trim();
			if (!raw) return '';
			const cleaned = raw.replace(/[-_ ]?thermal$/i, '').replace(/[-_]+/g, ' ').trim();
			if (!cleaned) return '';
			let m;
			if (/^(?:coretemp|k10temp|zenpower|x86[ ]?pkg[ ]?temp)$/i.test(cleaned)) return t('CPU');
			if ((m = cleaned.match(/^cpu(?:[ ]?(\d+))?$/i))) return m[1] ? t('CPU') + ' ' + m[1] : t('CPU');
			if ((m = cleaned.match(/^ath\d+k(?:[ ]?hwmon)?(?:[ ]?(\d+))?$/i))) return m[1] ? t('Wi-Fi') + ' ' + m[1] : t('Wi-Fi');
			if ((m = cleaned.match(/^mt7\d{2,3}[a-z]?(?:[ ]?phy(\d+))?$/i))) return m[1] != null ? t('Wi-Fi') + ' ' + m[1] : t('Wi-Fi');
			if (/^iwlwifi(?:[ ]?\d+)?$/i.test(cleaned)) return t('Wi-Fi');
			if ((m = cleaned.match(/^(?:ubi32|nss(?:[ ]?(?:top|core))?)(?:[ ]?(\d+))?$/i))) return m[1] ? 'NPU ' + m[1] : 'NPU';
			if ((m = cleaned.match(/^gephy(?:[ ]?(\d+))?$/i))) return m[1] ? t('GbE PHY') + ' ' + m[1] : t('GbE PHY');
			if ((m = cleaned.match(/^acpitz(?:[ ]?(\d+))?$/i))) return m[1] ? 'ACPI ' + m[1] : 'ACPI';
			if ((m = cleaned.match(/^nvme(?:[ ]?(\d+))?$/i))) return m[1] ? 'NVMe ' + m[1] : 'NVMe';
			const acronyms = {
				cpu: t('CPU'), soc: 'SoC', gpu: 'GPU', npu: 'NPU', ddr: 'DDR',
				nvme: 'NVMe', phy: 'PHY', pmic: 'PMIC', pcie: 'PCIe', usb: 'USB',
				wifi: t('Wi-Fi'), wan: 'WAN', lan: 'LAN', sfp: 'SFP', pon: 'PON',
				acpi: 'ACPI', nss: 'NSS'
			};
			return cleaned.split(/\s+/).map((tok) => {
				const a = tok.match(/^([a-z]+)(\d*)$/i);
				if (a && Object.prototype.hasOwnProperty.call(acronyms, a[1].toLowerCase())) {
					const mapped = acronyms[a[1].toLowerCase()];
					return a[2] ? mapped + ' ' + a[2] : mapped;
				}
				return /^[a-z]+$/.test(tok) ? tok[0].toUpperCase() + tok.slice(1) : tok;
			}).join(' ');
		},
		sensors(list) {
			const norm = (s) => String(s || '').toLowerCase().replace(/[\s_-]+/g, '');
			const items = (Array.isArray(list) ? list : []).map((x) => {
				const raw = String(x && x.name || '').trim();
				const cleaned = raw.replace(/[-_ ]?thermal$/i, '').replace(/[-_]+/g, ' ').trim();
				const base = fmt.sensorName(raw);
				return { raw, cleaned, base, value: x ? x.value : 0 };
			});
			const counts = Object.create(null);
			items.forEach((it) => { if (it.base) counts[it.base] = (counts[it.base] || 0) + 1; });
			return items.map((it) => {
				const sameAsCleaned = !!(it.base && norm(it.base) === norm(it.cleaned));
				const tag = it.cleaned.replace(/[ ]?hwmon$/i, '').trim() || it.cleaned;
				const label = it.base && counts[it.base] > 1 && !sameAsCleaned && tag
					? it.base + ' (' + tag + ')'
					: it.base;
				const tipName = it.raw && it.base && !sameAsCleaned
					? it.base + ' (' + it.raw + ')'
					: (label || t('Temperature'));
				const temp = (it.value / 1000).toFixed(1) + ' °C';
				return { label, temp, tip: tipName + ': ' + temp, value: it.value };
			});
		}
	};

	/* ------------------------------------------------------------------
	 * Icons (24×24, stroke = currentColor)
	 * ------------------------------------------------------------------ */
	const ICONS = {
		prism: '<path d="M12 3.5l7.4 4.25v8.5L12 20.5l-7.4-4.25v-8.5z"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/>',
		gauge: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l3.5-4.5"/><circle cx="12" cy="16" r="1.3" fill="currentColor" stroke="none"/>',
		globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.5 3.5 5.3 3.5 8.5s-1.1 6-3.5 8.5c-2.4-2.5-3.5-5.3-3.5-8.5s1.1-6 3.5-8.5z"/>',
		sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
		grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
		lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/>',
		disk: '<rect x="3.5" y="6" width="17" height="12" rx="2.5"/><path d="M3.5 13h17"/><circle cx="16.5" cy="15.5" r=".9" fill="currentColor" stroke="none"/>',
		chart: '<path d="M5 20V12M10 20V5M15 20v-9M20 20V8"/>',
		logout: '<path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
		wifi: '<path d="M3 9.5a13 13 0 0 1 18 0M6 13a8.5 8.5 0 0 1 12 0M9 16.4a4.2 4.2 0 0 1 6 0"/><circle cx="12" cy="19.4" r="1.1" fill="currentColor" stroke="none"/>',
		box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
		key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16.5 6.5l2.2 2.2M14.3 8.7l2 2"/>',
		download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4.5 16v2A2 2 0 0 0 6.5 20h11a2 2 0 0 0 2-2v-2"/>',
		power: '<path d="M12 3.5v8"/><path d="M7 6.4a7.5 7.5 0 1 0 10 0"/>',
		square: '<rect x="6" y="6" width="12" height="12" rx="3"/>',
		sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4"/>',
		moon: '<path d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z"/>',
		auto: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
		laptop: '<rect x="4.5" y="5" width="15" height="10.5" rx="1.6"/><path d="M2.5 19h19"/>',
		link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
		pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
		clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
		chevron: '<path d="M9 6l6 6-6 6"/>',
		chevdown: '<path d="M6 9l6 6 6-6"/>',
		chevup: '<path d="M6 15l6-6 6 6"/>',
		plus: '<path d="M12 5v14M5 12h14"/>',
		close: '<path d="M6 6l12 12M18 6L6 18"/>',
		check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
		shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.1 8.2-7.5 9.5-4.4-1.3-7.5-4.9-7.5-9.5V6z"/>',
		phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>',
		tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 20h8"/>',
		tablet: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M11 18h2"/>',
		pc: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="1.8"/><path d="M9 20h6M12 16v4"/>',
		gamepad: '<path d="M7.5 8h9a4.5 4.5 0 0 1 4.3 5.8l-1 3.3a2.3 2.3 0 0 1-4 .7L14.5 16h-5l-1.3 1.8a2.3 2.3 0 0 1-4-.7l-1-3.3A4.5 4.5 0 0 1 7.5 8z"/><path d="M8 11v3M6.5 12.5h3"/><circle cx="16" cy="11.5" r=".8" fill="currentColor" stroke="none"/><circle cx="17.5" cy="13.5" r=".8" fill="currentColor" stroke="none"/>',
		speaker: '<rect x="6" y="3" width="12" height="18" rx="3"/><circle cx="12" cy="14" r="3"/><circle cx="12" cy="7.5" r=".9" fill="currentColor" stroke="none"/>',
		printer: '<path d="M7 9V4h10v5"/><rect x="3.5" y="9" width="17" height="7.5" rx="2"/><path d="M7 14h10v6H7z"/>',
		camera: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 10.5l5-3v9l-5-3"/>',
		nas: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M5 9.5h14M5 15h14"/><circle cx="15.5" cy="6.5" r=".8" fill="currentColor" stroke="none"/><circle cx="15.5" cy="12.2" r=".8" fill="currentColor" stroke="none"/>',
		iot: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"/>'
	};
	const icon = C.icon = (name) =>
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
		(ICONS[name] || ICONS.square) + '</svg>';

	/* Prism cat logo (default; a custom logo overrides it in the template). */
	const logo = C.logo = () => '<img src="' + BASE + 'logo.svg" alt="">';

	const COLORS = {
		blue: 'var(--cb-blue)', green: 'var(--cb-green)', orange: 'var(--cb-orange)', red: 'var(--cb-red)',
		purple: 'var(--cb-purple)', teal: 'var(--cb-teal)', indigo: 'var(--cb-indigo)', pink: 'var(--cb-pink)',
		gray: 'var(--cb-gray)', yellow: 'var(--cb-yellow)'
	};

	/* Extra line icons used by the sidebar (24×24, stroke = currentColor) */
	Object.assign(ICONS, {
		github: '<path fill="currentColor" stroke="none" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>',
		route: '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8"/>',
		doc: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4M9 12h6M9 15.5h6"/>',
		cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3"/>',
		gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.5 7.5 0 0 0-2.6-1.5L14 2.6h-4l-.5 2.5A7.5 7.5 0 0 0 6.9 6.6l-2.3-1-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-1a7.5 7.5 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.5 7.5 0 0 0 2.6-1.5l2.3 1 2-3.4z"/>',
		user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
		rocket: '<path d="M14 4c3.5 0 6 2.5 6 6-1.5 2-4 4.5-7 6.5L7.5 11C9.5 8 12 5.5 14 4z"/><path d="M7.5 11L4 11.5 6.5 9M13 16.5l-.5 3.5 2.5-2.5"/><circle cx="14.5" cy="9.5" r="1.4"/><path d="M6 17l-2 3"/>',
		bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
		terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15H17"/>',
		folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
		server: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>',
		ports: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10v4M10.3 10v4M13.6 10v4M17 10v4"/>',
		search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
		refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.4"/><path d="M20 4.5v4.9h-4.9"/>',
		list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.8" cy="6.5" r="1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="17.5" r="1" fill="currentColor" stroke="none"/>',
		tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8z"/><circle cx="8" cy="9" r="1.3"/>',
		filter: '<path d="M4 5h16l-6 7.5V19l-4-2v-4.5z"/>',
		users: '<circle cx="9" cy="8.5" r="3.3"/><path d="M3 19.5a6 6 0 0 1 12 0"/><path d="M15.5 5.6a3.3 3.3 0 0 1 0 5.8M17.5 14a6 6 0 0 1 3.5 5.5"/>',
		dot: '<circle cx="12" cy="12" r="3"/>',
		puzzle: '<path d="M10 4.5a2 2 0 0 1 4 0V6h3.5A1.5 1.5 0 0 1 19 7.5V11h-1.5a2 2 0 0 0 0 4H19v3.5a1.5 1.5 0 0 1-1.5 1.5H14v-1.5a2 2 0 0 0-4 0V20H6.5A1.5 1.5 0 0 1 5 18.5V15h1.5a2 2 0 0 0 0-4H5V7.5A1.5 1.5 0 0 1 6.5 6H10z"/>',
		palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.1 0 1.7-.8 1.7-1.6 0-.5-.2-.9-.5-1.2-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8h2.1a3.9 3.9 0 0 0 3.9-3.9C20.5 6.8 16.7 3.5 12 3.5z"/><circle cx="7.6" cy="11.2" r="1.15" fill="currentColor" stroke="none"/><circle cx="10.2" cy="7.4" r="1.15" fill="currentColor" stroke="none"/><circle cx="14.6" cy="7.4" r="1.15" fill="currentColor" stroke="none"/>',
		layers: '<path d="M12 4l8.5 4.3L12 12.6 3.5 8.3z"/><path d="M3.5 12.2L12 16.5l8.5-4.3"/><path d="M3.5 16L12 20.3l8.5-4.3"/>',
		fiber: '<path d="M3 19.5c3 0 4.2-2.2 5.2-4.3S10.6 11 13.5 11H15"/><rect x="15" y="8.5" width="4" height="5" rx="1.2"/><path d="M19 11h2.5M19.8 7.2l1.6-1.6M19.8 14.8l1.6 1.6"/>',
		send: '<path d="M20.5 3.5L10.2 13.8"/><path d="M20.5 3.5l-6.3 17-4-6.7-6.7-4z"/>',
		cloud: '<path d="M7.2 18.5h9.8a4 4 0 0 0 .7-7.9 5.6 5.6 0 0 0-10.8-1.2A4.6 4.6 0 0 0 7.2 18.5z"/>',
		zap: '<path d="M13.2 3L5 13.5h6.2L10.5 21l8.5-10.5h-6.2z"/>',
		play: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M10.2 9.4v5.2l4.4-2.6z"/>',
		upload: '<path d="M12 15.5V4.5M7.5 9L12 4.5 16.5 9"/><path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/>',
		thermo: '<path d="M10 14.3V5.5a2 2 0 0 1 4 0v8.8a4 4 0 1 1-4 0z"/><path d="M12 10v6.5"/>',
		bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
		eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
		chevleft: '<path d="M14.5 6l-6 6 6 6"/>',
		/* whale carrying a stack of containers (Docker) */
		docker: '<path d="M2.6 12.4h16.7c.5-1.3 1.6-2 2.9-1.8-.1 1.2-.9 2-2.1 2.3-1.3 4-4.9 6.6-9.4 6.6-4.4 0-7.2-2.8-8.1-7.1z"/>' +
			'<g fill="currentColor" stroke="none"><rect x="4.6" y="9" width="2.7" height="2.4" rx=".4"/><rect x="7.9" y="9" width="2.7" height="2.4" rx=".4"/>' +
			'<rect x="11.2" y="9" width="2.7" height="2.4" rx=".4"/><rect x="7.9" y="5.9" width="2.7" height="2.4" rx=".4"/>' +
			'<rect x="11.2" y="5.9" width="2.7" height="2.4" rx=".4"/><rect x="11.2" y="2.8" width="2.7" height="2.4" rx=".4"/><circle cx="7.4" cy="15.4" r=".9"/></g>',
		nodes: '<circle cx="12" cy="5.5" r="2.3"/><circle cx="5.5" cy="18" r="2.3"/><circle cx="18.5" cy="18" r="2.3"/><path d="M10.9 7.6l-4.3 8.3M13.1 7.6l4.3 8.3M7.8 18h8.4"/>',
		sparkle: '<path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z"/><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
		grip: '<g fill="currentColor" stroke="none"><circle cx="9" cy="6.5" r="1.4"/><circle cx="15" cy="6.5" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="17.5" r="1.4"/><circle cx="15" cy="17.5" r="1.4"/></g>'
	});

	/* Top-level LuCI menu categories → line icon */
	const CATEGORY_ICON = {
		status: 'gauge', system: 'gear', services: 'grid', network: 'globe', vpn: 'lock',
		nas: 'disk', statistics: 'chart', control: 'shield', docker: 'docker', store: 'box', logout: 'logout'
	};

	/* Second-level pages → icon (exact node name first, then keyword match).
	   Covers stock LuCI plus the plugins most often found on OpenWrt / ImmortalWrt. */
	const PAGE_ICON = {
		/* status */
		overview: 'gauge', routes: 'route', routesj: 'route', syslog: 'doc', dmesg: 'doc', logs: 'doc',
		processes: 'cpu', realtime: 'pulse', iptables: 'shield', nftables: 'shield', channel_analysis: 'wifi',
		wireguard: 'lock', nlbw: 'chart', statistics: 'chart', netdata: 'chart', 'temperature': 'thermo',
		/* system */
		system: 'gear', admin: 'user', 'package-manager': 'box', opkg: 'box', startup: 'rocket',
		'prism-update': 'prism', 'prism-dashboard': 'prism',
		crontab: 'clock', mounts: 'disk', leds: 'bulb', flash: 'download', reboot: 'power', plugins: 'puzzle',
		ttyd: 'terminal', commands: 'terminal', filetransfer: 'upload', fileassistant: 'folder',
		autoreboot: 'clock', 'argon-config': 'palette', 'design-config': 'palette', 'kucat-config': 'palette',
		'alpha-config': 'palette', 'material-config': 'palette',
		/* network */
		network: 'ports', wireless: 'wifi', dhcp: 'list', dns: 'server', hosts: 'tag', diagnostics: 'search',
		firewall: 'shield', switch: 'ports', 'switch-vlan': 'layers', vlan: 'layers', pon: 'fiber',
		gpon: 'fiber', xpon: 'fiber', sqm: 'sliders', qos: 'sliders', eqos: 'sliders', mwan3: 'route',
		turboacc: 'zap', flowoffload: 'zap', flowcone: 'zap',
		/* services */
		fastnet: 'gauge', ddns: 'refresh', upnp: 'link', wol: 'power', samba4: 'folder', samba: 'folder', ksmbd: 'folder',
		nfs: 'folder', vsftpd: 'folder', adblock: 'shield', adguardhome: 'shield', smartdns: 'server',
		mosdns: 'server', 'https-dns-proxy': 'server', acme: 'lock', users: 'users', openvpn: 'lock',
		zerotier: 'lock', tailscale: 'lock', frpc: 'cloud', frps: 'cloud', nps: 'cloud', cloudflared: 'cloud',
		openclash: 'send', passwall: 'send', passwall2: 'send', homeproxy: 'send', nikki: 'send',
		dae: 'send', daed: 'send', 'daed-next': 'send', daeuniverse: 'send',
		'ssr-plus': 'send', shadowsocksr: 'send', vssr: 'send', bypass: 'send', honk: 'send', aria2: 'download',
		transmission: 'download', qbittorrent: 'download', minidlna: 'play', jellyfin: 'play',
		rtp2httpd: 'fiber', rtp2httpx: 'fiber', udpxy: 'fiber', iptv: 'fiber',
		watchcat: 'eye', diskman: 'disk', 'hd-idle': 'disk', dockerman: 'docker', docker: 'docker',
		vlmcsd: 'key', ua2f: 'shield', accesscontrol: 'filter', timecontrol: 'clock', p910nd: 'printer',
		usb_printer: 'printer', alist: 'folder', 'ddns-go': 'refresh', wechatpush: 'bell', serverchan: 'bell',
		pushbot: 'bell', irqbalance: 'cpu'
	};
	const PAGE_KEYWORDS = [
		[/plugin|addon|extension/, 'puzzle'], [/theme|argon|design|kucat|skin/, 'palette'],
		[/vlan/, 'layers'], [/(^|[-_])[xge]?pon($|[-_])|optical|fiber/, 'fiber'], [/route|routing|mwan/, 'route'],
		[/clash|passwall|ssr|v2ray|xray|trojan|shadow|bypass|proxy|mihomo|sing-?box/, 'send'],
		[/frp|nps|ngrok|cloud/, 'cloud'], [/accel|turbo|offload|speed/, 'zap'],
		[/dlna|media|jellyfin|emby|music|video/, 'play'], [/^rtp|iptv|udpxy|multicast/, 'fiber'], [/aria|transmission|qbit|torrent/, 'download'],
		[/upload|transfer/, 'upload'], [/temp|thermal/, 'thermo'], [/print/, 'printer'], [/qos|sqm|shap/, 'sliders'],
		[/watch/, 'eye'], [/log/, 'doc'], [/wifi|wlan|wireless/, 'wifi'],
		[/vpn|wireguard|tunnel|ipsec|pptp|l2tp|zerotier|tailscale/, 'lock'], [/push|notif|chan|bot/, 'bell'], [/dns/, 'server'],
		[/firewall|guard|block|filter/, 'shield'], [/stat|graph|monitor|bandwidth/, 'chart'],
		[/disk|storage|mount/, 'disk'], [/nas|share|smb|nfs|ftp|file/, 'folder'], [/docker/, 'docker'], [/container/, 'box'],
		[/time|cron|schedule/, 'clock'], [/user|account|admin/, 'user'], [/terminal|shell|ssh/, 'terminal'],
		[/update|upgrade|flash|backup/, 'download']
	];
	/* Pages whose generic names only mean something inside their category
	   (Docker → config / images / networks / volumes / events …). Checked
	   before PAGE_ICON; add a category here rather than special cases below. */
	const CATEGORY_PAGE_ICON = {
		docker: {
			config: 'sliders', overview: 'gauge', containers: 'box', images: 'layers',
			networks: 'nodes', volumes: 'disk', events: 'pulse'
		}
	};
	const pageIcon = (name, category) => {
		const own = CATEGORY_PAGE_ICON[category];
		if (own && own[name]) return own[name];
		if (PAGE_ICON[name]) return PAGE_ICON[name];
		for (const k of PAGE_KEYWORDS) if (k[0].test(name)) return k[1];
		return 'prism';
	};
	C.pageIcon = pageIcon;

	/* Simple mode: hand-picked LuCI pages (first existing path wins) */
	C.SIMPLE_MENU = [
		{ group: N_('Common'), items: [
			{ title: N_('Overview'), icon: 'gauge', paths: ['status/overview'] },
			{ title: N_('Internet & Network'), icon: 'globe', paths: ['network/network'] },
			{ title: N_('Wi-Fi'), icon: 'wifi', paths: ['network/wireless'] }
		] },
		{ group: N_('System'), items: [
			{ title: N_('Software'), icon: 'box', paths: ['system/package-manager', 'system/opkg'] },
			{ title: 'Prism', icon: 'prism', paths: ['status/prism-dashboard'] },
			{ title: N_('Password'), icon: 'key', paths: ['system/admin'] },
			{ title: N_('Backup & Upgrade'), icon: 'download', paths: ['system/flash'] },
			{ title: N_('Reboot'), icon: 'power', paths: ['system/reboot'] }
		] }
	];

	/* ------------------------------------------------------------------
	 * Customizable Simple menu model (pure helpers; UCI-backed on router,
	 * localStorage fallback in static preview)
	 * ------------------------------------------------------------------ */
	const MENU_GROUPS = ['common', 'system'];
	const MENU_MAX_ITEMS = 32;
	const MENU_MAX_BYTES = 1024;
	const MENU_PATH_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,63})?$/;
	const SIMPLE_BUILTIN_BY_PATH = Object.create(null);
	C.SIMPLE_MENU.forEach((grp, idx) => {
		const groupKey = MENU_GROUPS[idx] || 'system';
		grp.items.forEach((it) => {
			const meta = { group: groupKey, title: it.title, icon: it.icon, paths: it.paths };
			it.paths.forEach((p) => { SIMPLE_BUILTIN_BY_PATH[p] = meta; });
		});
	});

	function isValidMenuPath(p) {
		return typeof p === 'string' &&
			p !== 'none' && p !== 'logout' && p.indexOf('logout/') !== 0 &&
			p.indexOf('..') < 0 && MENU_PATH_RE.test(p);
	}
	function defaultSimpleMenu(known, root) {
		const prefix = root ? root + '/' : '';
		const out = { common: [], system: [] };
		C.SIMPLE_MENU.forEach((grp, idx) => {
			const key = MENU_GROUPS[idx] || 'system';
			grp.items.forEach((it) => {
				if (known) {
					for (const p of it.paths) {
						if (known[prefix + p]) { out[key].push(p); break; }
					}
				}
				else {
					out[key].push(it.paths[0]);
				}
			});
		});
		return out;
	}
	function resolveSimplePath(rel, known, root) {
		if (!known || !isValidMenuPath(rel)) return null;
		const prefix = root ? root + '/' : '';
		const builtin = SIMPLE_BUILTIN_BY_PATH[rel] || null;
		if (known[prefix + rel])
			return { rel: rel, path: prefix + rel, node: known[prefix + rel], builtin: builtin };
		if (builtin) {
			for (const alt of builtin.paths) {
				if (known[prefix + alt])
					return { rel: alt, path: prefix + alt, node: known[prefix + alt], builtin: builtin };
			}
		}
		return null;
	}
	const cloneSimpleMenu = (c) => ({
		common: (c && Array.isArray(c.common)) ? c.common.slice() : [],
		system: (c && Array.isArray(c.system)) ? c.system.slice() : []
	});
	function parseSimpleMenuObject(raw) {
		const seen = Object.create(null);
		const out = { common: [], system: [] };
		let total = 0;
		MENU_GROUPS.forEach((g) => {
			let bytes = 0;
			splitTokens(raw[g]).forEach((tok) => {
				if (total >= MENU_MAX_ITEMS) return;
				if (!isValidMenuPath(tok) || seen[tok]) return;
				const nextBytes = (bytes ? bytes + 1 : 0) + tok.length;
				if (nextBytes > MENU_MAX_BYTES) return;
				seen[tok] = true;
				out[g].push(tok);
				bytes = nextBytes;
				total++;
			});
		});
		return total > 0 ? out : null;
	}
	function normalizeSimpleMenu(raw, fallback) {
		const parsed = raw && typeof raw === 'object' ? parseSimpleMenuObject(raw) : null;
		return parsed || cloneSimpleMenu(fallback || defaultSimpleMenu());
	}
	function serializeSimpleMenu(cfg) {
		const c = normalizeSimpleMenu(cfg);
		return {
			common: c.common.length ? c.common.join(' ') : 'none',
			system: c.system.length ? c.system.join(' ') : 'none'
		};
	}
	function encodeSimpleMenuAttr(cfg) {
		const s = serializeSimpleMenu(cfg);
		return 'common=' + s.common + ';system=' + s.system;
	}
	function parseSimpleMenuAttr(str) {
		const s = String(str || '').trim();
		if (!s) return null;
		const obj = {};
		let any = false;
		s.split(';').forEach((part) => {
			const i = part.indexOf('=');
			if (i <= 0) return;
			const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
			if (k === 'common' || k === 'system') { obj[k] = v; any = true; }
		});
		return any ? parseSimpleMenuObject(obj) : null;
	}
	const countSimpleMenu = (cfg) => ((cfg && cfg.common && cfg.common.length) || 0) + ((cfg && cfg.system && cfg.system.length) || 0);
	const isDefaultSimpleMenu = (cfg, known, root) => encodeSimpleMenuAttr(cfg) === encodeSimpleMenuAttr(defaultSimpleMenu(known, root));

	C.simpleMenu = {
		GROUPS: MENU_GROUPS,
		MAX_ITEMS: MENU_MAX_ITEMS,
		MAX_BYTES: MENU_MAX_BYTES,
		isValidPath: isValidMenuPath,
		builtinFor: (rel) => SIMPLE_BUILTIN_BY_PATH[rel] || null,
		defaultConfig: defaultSimpleMenu,
		resolvePath: resolveSimplePath,
		clone: cloneSimpleMenu,
		normalize: normalizeSimpleMenu,
		serialize: serializeSimpleMenu,
		encodeAttr: encodeSimpleMenuAttr,
		parseAttr: parseSimpleMenuAttr,
		count: countSimpleMenu,
		isDefault: isDefaultSimpleMenu
	};

	/* ------------------------------------------------------------------
	 * Appearance (auto / light / dark) — applied immediately on load
	 * ------------------------------------------------------------------ */
	const rootEl = document.documentElement;
	const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

	/* One router-side appearance value (UCI prism.appearance.mode)
	   shared by the toolbar capsule after login and the login page
	   on every device. The header injects it as
	   data-carbon-appearance (authenticated pages read UCI, the
	   login page reads the mirrored state file). The toolbar
	   capsule persists through the backend hook menu-prism passes
	   to initShell. The login page cannot write UCI before login,
	   so its capsule flips the current visit and stashes the
	   choice in prism.login.pendingAppearance; initShell applies
	   it through the same backend hook after login. Old
	   per-browser localStorage keys are dropped so a stale value
	   cannot shadow the router setting. */
	try {
		window.localStorage.removeItem('carbon.appearance');
		window.localStorage.removeItem('carbon.login.appearance');
	} catch (e) { /* ignore */ }
	let appearanceMode = rootEl.getAttribute('data-carbon-appearance');
	if (appearanceMode !== 'light' && appearanceMode !== 'dark')
		appearanceMode = 'auto';
	let appearanceAnimTimer = null;
	C.appearance = {
		get() { return appearanceMode; },
		set(v) {
			appearanceMode = (v === 'light' || v === 'dark') ? v : 'auto';
			C.appearance.apply();
			/* Persist to UCI (+ login-page mirror) when the LuCI
			   glue provided the backend hook; preview pages and
			   read-only sessions just keep the session value. */
			if (typeof C.appearance.save === 'function') {
				try {
					const r = C.appearance.save(appearanceMode);
					if (r && r.catch) {
						/* Surface the failure instead of silently keeping
						   a session-only value the login page never sees. */
						return r.then(() => true, (err) => {
							showNavStatus((err && err.code === 'denied')
								? t('Permission denied. Log out and log in again once after updating Prism, then retry.')
								: t('Failed to save appearance.'));
							return false;
						});
					}
					return r;
				} catch (e) {
					showNavStatus(t('Failed to save appearance.'));
					return Promise.resolve(false);
				}
			}
		},
		apply() {
			const v = C.appearance.get();
			const dark = v === 'dark' || (v === 'auto' && !!(mq && mq.matches));
			const next = dark ? 'true' : 'false';
			const prev = rootEl.getAttribute('data-darkmode');
			/* Day/night cross-fade: only when the resolved mode
			   actually flips after first paint (prev is null on
			   load). The class must land and reflow before the
			   attribute flips, or the new transition never runs.
			   View Transitions would do this natively but needs a
			   secure context the http LAN page does not have. */
			const animate = prev !== null && prev !== next &&
				!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
			/* data-appearance is the state marker (no CSS keys off
			   it), so it lands synchronously; only the colours
			   (data-darkmode) wait for the transition callback,
			   which View Transitions runs a frame later. */
			rootEl.setAttribute('data-appearance', v);
			const flip = () => {
				rootEl.setAttribute('data-darkmode', next);
				const meta = document.querySelector('meta[name="theme-color"]');
				if (meta) meta.setAttribute('content', dark ? '#000000' : '#f2f2f7');
			};
			/* Touch devices take the CSS fade even where View
			   Transitions exist: the snapshot cross-fade ghosts
			   the sticky toolbar on iOS (old bar fading over the
			   new one, page text showing through), while the CSS
			   path masks the bar solid for the fade (02-base). */
			const coarse = !!(window.matchMedia &&
				window.matchMedia('(pointer: coarse)').matches);
			if (animate && document.startViewTransition && !coarse) {
				document.startViewTransition(flip);
			} else if (animate) {
				rootEl.classList.add('cb-appearance-animating');
				void rootEl.offsetWidth;
				flip();
				clearTimeout(appearanceAnimTimer);
				appearanceAnimTimer = setTimeout(() =>
					rootEl.classList.remove('cb-appearance-animating'), 560);
			} else {
				flip();
			}
		}
	};
	C.appearance.apply();

	/* Login page: same shared value, applied as html.dark before
	   first paint (data-login="1" marks the login page). Its
	   capsule flips this visit immediately and records the choice
	   as pending; initShell persists it to UCI after login, so
	   the pick then holds on every device. */
	const isLoginPage = rootEl.getAttribute('data-login') === '1';
	let loginAppearanceMode = appearanceMode;
	C.loginAppearance = {
		get() { return loginAppearanceMode; },
		set(v) {
			loginAppearanceMode = (v === 'light' || v === 'dark') ? v : 'auto';
			store.set('carbon.login.pendingAppearance', loginAppearanceMode);
			C.loginAppearance.apply();
		},
		apply() {
			if (!isLoginPage) return;
			const v = C.loginAppearance.get();
			const dark = v === 'dark' || (v === 'auto' && !!(mq && mq.matches));
			rootEl.classList.toggle('dark', dark);
			const meta = document.querySelector('meta[name="theme-color"]');
			if (meta) meta.setAttribute('content', dark ? '#070b18' : '#dbe6ff');
		}
	};
	C.loginAppearance.apply();

	if (mq) {
		const onChange = () => { C.appearance.apply(); C.loginAppearance.apply(); };
		if (mq.addEventListener) mq.addEventListener('change', onChange);
		else if (mq.addListener) mq.addListener(onChange);
	}

	/* Navigation is always the full (pro) menu; the simple/pro
	 * switch was removed, so a stored 'simple' is ignored. */
	C.mode = {
		get() { return 'pro'; },
		set() { /* pro only */ }
	};

	/* Content width (standard / full) — SSR sets data-content-width="full" on <html> */
	C.contentWidth = {
		get() { return rootEl.getAttribute('data-content-width') === 'full' ? 'full' : 'standard'; },
		set(v) {
			if (v === 'full') rootEl.setAttribute('data-content-width', 'full');
			else rootEl.removeAttribute('data-content-width');
		}
	};

	/* Collapsed sidebar (icon rail) — class on <html> so it applies before first paint */
	let sideAnimTimer = 0;
	/* Keep the page where it is across the morph: the main column
	 * changes width, so modules above the viewport can change height
	 * (wrapped rows, stacked grids) and the visible content would
	 * land somewhere else — differently in each state, so toggling
	 * back and forth never returned to the same place. Anchor on
	 * the first card under the toolbar and compensate scrollY frame
	 * by frame until the morph and the deferred dashboard repaint /
	 * topology redraw have settled. Any real scroll intent from the
	 * user cancels the hold immediately. */
	let sideAnchorCleanup = null;
	const keepSideAnchor = () => {
		if (sideAnchorCleanup) sideAnchorCleanup();
		if (window.scrollY <= 0) return;
		const toolbar = document.querySelector('.cb-toolbar');
		const anchorLine = (toolbar ? toolbar.getBoundingClientRect().bottom : 0) + 4;
		let anchor = null;
		const cards = document.querySelectorAll('.cb-main .pd-card, .cb-main .cb-card');
		for (let i = 0; i < cards.length; i++) {
			const r = cards[i].getBoundingClientRect();
			/* the card actually sitting under the toolbar, not the
			 * tail of the one above it */
			if (r.top <= anchorLine + 24 && r.bottom > anchorLine + 24) { anchor = cards[i]; break; }
			if (!anchor && r.bottom > anchorLine && r.top < window.innerHeight) anchor = cards[i];
		}
		if (!anchor) {
			const main = document.querySelector('.cb-main');
			if (main && document.elementFromPoint) {
				const mr = main.getBoundingClientRect();
				let el = document.elementFromPoint(
					Math.min(window.innerWidth - 8, mr.left + Math.min(240, mr.width / 2)),
					Math.min(window.innerHeight - 8, anchorLine + 24));
				while (el && el !== main && el.parentElement &&
					el.parentElement !== main &&
					el.parentElement.id !== 'view' &&
					el.parentElement.id !== 'maincontent')
					el = el.parentElement;
				if (el && el !== main && !(el.classList && el.classList.contains('cb-toolbar')))
					anchor = el;
			}
		}
		if (!anchor) return;
		const anchorTop = anchor.getBoundingClientRect().top;
		let raf = 0, done = false;
		const cleanup = () => {
			if (done) return;
			done = true;
			if (raf) cancelAnimationFrame(raf);
			window.removeEventListener('wheel', cleanup);
			window.removeEventListener('touchmove', cleanup);
			window.removeEventListener('pointerdown', cleanup);
			window.removeEventListener('keydown', onKey);
			if (sideAnchorCleanup === cleanup) sideAnchorCleanup = null;
		};
		const onKey = (e) => {
			if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].indexOf(e.key) >= 0)
				cleanup();
		};
		sideAnchorCleanup = cleanup;
		const until = Date.now() + 900;
		const step = () => {
			if (done) return;
			if (anchor.isConnected) {
				const delta = anchor.getBoundingClientRect().top - anchorTop;
				if (Math.abs(delta) > 0.5) window.scrollBy(0, delta);
			}
			if (Date.now() < until) raf = requestAnimationFrame(step);
			else cleanup();
		};
		window.addEventListener('wheel', cleanup, { passive: true });
		window.addEventListener('touchmove', cleanup, { passive: true });
		window.addEventListener('pointerdown', cleanup, { passive: true });
		window.addEventListener('keydown', onKey);
		raf = requestAnimationFrame(step);
	};
	C.sidebar = {
		collapsed() { return rootEl.classList.contains('cb-collapsed'); },
		set(on) {
			/* flag the 360ms morph so CSS can drop backdrop blur (the
			 * per-frame re-blur of every glass card is what made the
			 * collapse stutter) and pause decorative loops */
			const changed = rootEl.classList.contains('cb-collapsed') !== !!on;
			const desktop = !window.matchMedia || window.matchMedia('(min-width: 1024px)').matches;
			const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
			if (changed && desktop) keepSideAnchor();
			if (changed && desktop && !reduced) {
				rootEl.classList.add('cb-side-animating');
				if (sideAnimTimer) clearTimeout(sideAnimTimer);
				/* blur returns as the 360ms morph lands, not 70ms
				   later — a delayed return read as a separate
				   brightness flash after the motion stopped */
				sideAnimTimer = setTimeout(() => rootEl.classList.remove('cb-side-animating'), 375);
			}
			rootEl.classList.toggle('cb-collapsed', !!on);
			store.set('carbon.collapsed', on ? '1' : '0');
			/* the brand card is the toggle: expanded it collapses the
			 * sidebar, collapsed (avatar only) it expands it again */
			const brand = document.getElementById('cb-brand');
			if (brand) {
				brand.setAttribute('aria-label', on ? t('Expand sidebar') : t('Collapse sidebar'));
				brand.setAttribute('aria-expanded', on ? 'false' : 'true');
				brand.title = (on ? t('Expand sidebar') : t('Collapse sidebar')) + ' (Ctrl+\\)';
			}
			hideFlyout(true);
		},
		toggle() { C.sidebar.set(!C.sidebar.collapsed()); }
	};
	rootEl.classList.toggle('cb-collapsed', store.get('carbon.collapsed', '0') === '1');

	const railActive = () => C.sidebar.collapsed() && !(window.matchMedia && window.matchMedia('(max-width: 1023px)').matches);

	/* ------------------------------------------------------------------
	 * Segmented control
	 * ------------------------------------------------------------------ */
	/* Radio group: arrow keys move between options (and select them unless
	   `manual`, used where selecting is expensive, e.g. a page reload). */
	function segmented(options, value, onChange, label, manual) {
		const seg = h('div', { class: 'cb-seg', role: 'radiogroup', 'aria-label': label || null });
		const buttons = [];
		const select = (idx, fire) => {
			seg.classList.toggle('cb-seg-none', idx < 0);
			if (idx >= 0) seg.style.setProperty('--i', idx);
			buttons.forEach((b, i) => {
				b.setAttribute('aria-checked', i === idx ? 'true' : 'false');
				b.tabIndex = (idx < 0 ? i === 0 : i === idx) ? 0 : -1;
			});
			if (fire && idx >= 0) onChange(options[idx].value);
		};
		seg.addEventListener('keydown', (e) => {
			const cur = buttons.indexOf(document.activeElement);
			if (cur < 0) return;
			const n = buttons.length;
			const next = { ArrowRight: cur + 1, ArrowDown: cur + 1, ArrowLeft: cur - 1, ArrowUp: cur - 1, Home: 0, End: n - 1 }[e.key];
			if (next == null) return;
			e.preventDefault();
			const idx = (next + n) % n;
			buttons[idx].focus();
			if (manual) buttons.forEach((b, i) => { b.tabIndex = i === idx ? 0 : -1; });
			else select(idx, true);
		});
		seg.style.setProperty('--n', options.length);
		options.forEach((o, i) => {
			const b = h('button', {
				type: 'button', class: 'cb-seg-btn', role: 'radio', title: o.title || null,
				'aria-label': o.title || null, html: o.html || null, text: o.html ? null : o.label
			});
			b.addEventListener('click', () => select(i, true));
			buttons.push(b);
			seg.appendChild(b);
		});
		seg._select = (v) => {
			const idx = options.findIndex((o) => o.value === v);
			select(v == null ? -1 : (idx >= 0 ? idx : (options.length ? 0 : -1)), false);
		};
		seg._selectExact = (v) => select(options.findIndex((o) => o.value === v), false);
		seg._select(value);
		return seg;
	}
	C.segmented = segmented;

	/* ------------------------------------------------------------------
	 * Listbox: a select in Prism's glass style (instead of a native <select>)
	 *
	 * listbox({ options: [{ value, label, group }], value, label, className, matchWidth, onChange(value) })
	 *   → { el, open({ anchor, beside }), toggle(…), close(), set(value), setOptions(options, value) }
	 * Consecutive options with the same `group` get a heading above them (like <optgroup>).
	 * Select-only combobox pattern: the trigger is a button; ↑/↓/Enter/Space
	 * open the list, ↑/↓/Home/End/typing move, Enter/Space pick, Esc/Tab close.
	 * The list lives on <body> (position: fixed) so no container clips it; it
	 * opens below its anchor, above when there is no room, or `beside` a rail.
	 * ------------------------------------------------------------------ */
	function listbox(opts) {
		const id = uid();
		let value = opts.value, list = null, opener = null, active = -1, typed = '', typedAt = 0;
		const text = h('span', { class: 'cb-lb-text' });
		const el = h('button', {
			type: 'button', class: 'cb-lb' + (opts.className ? ' ' + opts.className : ''),
			'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': opts.label || null
		}, [text, h('span', { class: 'cb-lb-chev', html: icon('chevdown') })]);
		const index = (v) => opts.options.findIndex((o) => o.value === v);
		const sync = () => {
			const o = opts.options[index(value)] || opts.options[0];
			text.textContent = o ? o.label : '';
			el.title = (opts.label ? opts.label + ' · ' : '') + text.textContent;
		};
		const items = () => list ? Array.from(list.querySelectorAll('[role="option"]')) : [];
		const highlight = (i) => {
			const all = items();
			if (!all.length) return;
			active = clamp(i, 0, all.length - 1);
			all.forEach((li, k) => li.classList.toggle('active', k === active));
			list.setAttribute('aria-activedescendant', all[active].id);
			scrollIntoContainer(list, all[active]);
		};
		const place = (anchor, beside) => {
			const r = anchor.getBoundingClientRect(), gap = 6, pad = 8;
			if (!beside && opts.matchWidth) {
				const w = Math.min(r.width, window.innerWidth - pad * 2) + 'px';
				list.style.width = w;
				list.style.minWidth = w;
				list.style.maxWidth = w;
			}
			else {
				list.style.minWidth = beside ? '' : r.width + 'px';
			}
			const lh = list.offsetHeight, lw = list.offsetWidth;
			let left, top;
			if (beside) {
				const side = document.getElementById('cb-sidebar');
				left = (side ? side.getBoundingClientRect().right : r.right) + 10;
				top = r.bottom - lh;
			}
			else {
				left = r.left;
				top = r.bottom + gap + lh <= window.innerHeight - pad ? r.bottom + gap : r.top - gap - lh;
			}
			list.style.left = clamp(left, pad, Math.max(pad, window.innerWidth - lw - pad)) + 'px';
			list.style.top = clamp(top, pad, Math.max(pad, window.innerHeight - lh - pad)) + 'px';
		};
		const choose = (i) => {
			const o = opts.options[i];
			close(true);
			if (!o || o.value === value) return;
			value = o.value;
			sync();
			if (typeof opts.onChange === 'function') opts.onChange(value);
		};
		const inside = (node) => !!node && ((list && list.contains(node)) || el.contains(node) || (opener && opener.contains(node)));
		const outside = (e) => { if (!inside(e.target)) close(false); };
		/* page scroll or resize closes the list; scrolling inside it does not,
		   nor does a scroll that leaves the trigger in place (scroll anchoring
		   when a card above refreshes, a late event from the opening tap) */
		let anchorAt = null;
		const anchorMoved = () => {
			const r = opener ? opener.getBoundingClientRect() : null;
			return !r || !anchorAt || Math.abs(r.top - anchorAt.top) > 1 || Math.abs(r.left - anchorAt.left) > 1;
		};
		const dismiss = (e) => {
			if (e && e.type === 'scroll' && list && (list.contains(e.target) || !anchorMoved())) return;
			close(false);
		};

		function open(o) {
			o = o || {};
			if (list || el.disabled) return;
			opener = o.anchor || el;
			list = h('ul', { class: 'cb-lb-list', id: id, role: 'listbox', tabindex: '-1', 'aria-label': opts.label || null });
			let group = null;
			opts.options.forEach((opt, i) => {
				if (opt.group && opt.group !== group) list.appendChild(h('li', { class: 'cb-lb-group', role: 'presentation', text: opt.group }));
				group = opt.group || null;
				const li = h('li', { id: id + '-' + i, role: 'option', 'aria-selected': opt.value === value ? 'true' : 'false', title: opt.label }, [
					h('span', { class: 'cb-lb-check', html: icon('check') }), h('span', { text: opt.label })
				]);
				li.addEventListener('pointermove', () => { if (active !== i) highlight(i); });
				li.addEventListener('click', () => choose(i));
				list.appendChild(li);
			});
			list.addEventListener('keydown', onListKey);
			list.addEventListener('focusout', (e) => { if (!inside(e.relatedTarget)) close(false); });
			document.body.appendChild(list);
			place(o.anchor || el, !!o.beside);
			anchorAt = opener.getBoundingClientRect();
			list.classList.add('show');
			el.setAttribute('aria-expanded', 'true');
			highlight(o.last ? opts.options.length - 1 : Math.max(0, index(value)));
			list.focus({ preventScroll: true });
			document.addEventListener('pointerdown', outside, true);
			window.addEventListener('resize', dismiss);
			window.addEventListener('scroll', dismiss, true);
		}
		function close(restoreFocus) {
			if (!list) return;
			document.removeEventListener('pointerdown', outside, true);
			window.removeEventListener('resize', dismiss);
			window.removeEventListener('scroll', dismiss, true);
			const old = list;
			list = null;
			active = -1;
			old.remove();
			el.setAttribute('aria-expanded', 'false');
			/* back to whatever opened the list (the trigger, or e.g. a rail button) */
			const back = opener && opener.offsetParent !== null ? opener : el;
			opener = null;
			if (restoreFocus && back.offsetParent !== null) back.focus({ preventScroll: true });
		}
		function toggle(o) { if (list) close(true); else open(o); }
		function onListKey(e) {
			const n = opts.options.length;
			const move = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: n - 1, PageDown: active + 5, PageUp: active - 5 }[e.key];
			if (move != null) { e.preventDefault(); highlight(move); }
			else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
			else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
			else if (e.key === 'Tab') close(false);
			else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
				/* type-ahead: jump to the next label starting with what was typed */
				const now = Date.now();
				typed = (now - typedAt > 700 ? '' : typed) + e.key.toLowerCase();
				typedAt = now;
				/* a new first letter searches after the current option, more letters refine it */
				const start = typed.length > 1 ? active : active + 1;
				for (let k = 0; k < n; k++) {
					const i = (start + k) % n;
					if (opts.options[i].label.toLowerCase().startsWith(typed)) { highlight(i); break; }
				}
			}
		}
		el.addEventListener('click', () => toggle());
		el.addEventListener('keydown', (e) => {
			if (['ArrowDown', 'ArrowUp', 'Enter', ' '].indexOf(e.key) < 0) return;
			e.preventDefault();
			open({ last: e.key === 'ArrowUp' });
		});
		sync();
		return {
			el: el, open: open, toggle: toggle, close: close,
			set(v) { value = v; sync(); },
			setOptions(options, v) {
				close(false);
				opts.options = options;
				if (v !== undefined) value = v;
				sync();
			}
		};
	}
	C.listbox = listbox;

	/* ------------------------------------------------------------------
	 * Flyout (collapsed rail): label or sub-menu next to a hovered icon
	 * ------------------------------------------------------------------ */
	let fly = null, flyTimer = null, flyOwner = null;
	const flyOpenFor = (owner) => !!(fly && fly.classList.contains('show') && flyOwner === owner);

	/* Fade Slide Up for expanding sub-menus: the class is added only
	 * on the expand/open gesture (never for groups already open at
	 * page load) and removed once the stagger lands, so the items'
	 * hover lift is never overridden by a retained animation. */
	const navEnterTimers = new WeakMap();
	function playNavEnter(el) {
		if (!el || document.documentElement.classList.contains('cb-lang-switching')) return;
		clearTimeout(navEnterTimers.get(el));
		el.classList.remove('cb-nav-enter');
		void el.offsetWidth;
		el.classList.add('cb-nav-enter');
		navEnterTimers.set(el, setTimeout(() => el.classList.remove('cb-nav-enter'), 1450));
	}

	function hideFlyout(now) {
		clearTimeout(flyTimer);
		const go = () => { if (fly) fly.classList.remove('show'); flyOwner = null; };
		if (now) go(); else flyTimer = setTimeout(go, 160);
	}

	function showFlyout(owner, title, items, focusFirst) {
		if (!railActive()) return;
		const wasShown = flyOpenFor(owner);
		clearTimeout(flyTimer);
		if (!fly) {
			fly = h('div', { class: 'cb-fly' });
			fly.addEventListener('mouseenter', () => clearTimeout(flyTimer));
			fly.addEventListener('mouseleave', () => hideFlyout());
			fly.addEventListener('focusin', () => clearTimeout(flyTimer));
			fly.addEventListener('focusout', (e) => { if (!fly.contains(e.relatedTarget)) hideFlyout(); });
			fly.addEventListener('keydown', (e) => {
				const links = Array.from(fly.querySelectorAll('a'));
				const cur = links.indexOf(document.activeElement);
				if (e.key === 'Escape') {
					const owner = flyOwner;
					hideFlyout(true);
					if (owner) owner.focus();
				}
				else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && links.length) {
					e.preventDefault();
					links[(cur + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length].focus();
				}
			});
			document.body.appendChild(fly);
		}
		if (flyOwner !== owner) {
			fly.innerHTML = '';
			fly.classList.toggle('cb-fly-tip', !items);
			if (items) fly.setAttribute('role', 'menu');
			else fly.removeAttribute('role');
			fly.appendChild(h('div', { class: 'cb-fly-title', text: title }));
			(items || []).forEach((it) => {
				fly.appendChild(h('a', { class: 'cb-nav-item' + (it.active ? ' active' : ''), href: it.url, role: 'menuitem' }, [
					h('span', { class: 'cb-sub-ico', html: icon(it.icon) }),
					h('span', { class: 'cb-nav-label', text: it.title })
				]));
			});
			flyOwner = owner;
		}
		const r = owner.getBoundingClientRect();
		const side = document.getElementById('cb-sidebar');
		const left = (side ? side.getBoundingClientRect().right : r.right) + 10;
		fly.style.left = left + 'px';
		fly.style.top = '0px';
		fly.classList.add('show');
		const fh = fly.offsetHeight;
		const top = items ? r.top - 6 : r.top + r.height / 2 - fh / 2;
		fly.style.top = Math.max(8, Math.min(top, window.innerHeight - fh - 8)) + 'px';
		if (items && !wasShown) playNavEnter(fly);
		if (focusFirst && items) {
			const first = fly.querySelector('a.active') || fly.querySelector('a');
			if (first) first.focus();
		}
	}

	/* Mouse: hover. Touch / pen: a tap toggles the sub-menu (see the group
	   head). Keyboard: focus previews it, Enter or → moves into it. */
	const focusVisible = (el) => { try { return el.matches(':focus-visible'); } catch (e) { return true; } };
	function bindFlyout(el, title, items) {
		el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') showFlyout(el, title, items); });
		el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hideFlyout(); });
		el.addEventListener('focus', () => { if (focusVisible(el)) showFlyout(el, title, items); });
		el.addEventListener('blur', () => hideFlyout());
		if (items) el.addEventListener('keydown', (e) => {
			if (e.key === 'ArrowRight' && railActive()) { e.preventDefault(); showFlyout(el, title, items, true); }
		});
	}
	let lastPointer = 'mouse';

	/* Keep the active route / form tab visible without moving focus or the page.
	 * LuCI inserts form tabs asynchronously and can reveal nested tab groups. */
	const tabRoots = new WeakSet();
	C.initTabs = function (root) {
		if (!root || tabRoots.has(root)) return;
		tabRoots.add(root);
		const rows = new Map();
		let pending = false;
		const schedule = () => {
			if (pending) return;
			pending = true;
			requestAnimationFrame(sync);
		};
		const resize = window.ResizeObserver ? new ResizeObserver(schedule) : null;
		function sync() {
			pending = false;
			for (const row of rows.keys()) {
				if (!root.contains(row)) {
					if (resize) resize.unobserve(row);
					rows.delete(row);
				}
			}
			root.querySelectorAll('.tabs, .cbi-tabmenu').forEach((row) => {
				const previous = rows.get(row);
				if (!previous && resize) resize.observe(row);
				const active = Array.from(row.children).find((li) => li.classList.contains('active') || li.classList.contains('cbi-tab'));
				const width = row.clientWidth, contentWidth = row.scrollWidth;
				rows.set(row, { active, width, contentWidth });
				// Do not snap back when the user browses other tabs or a status poll
				// changes unrelated content. Only selection or layout changes count.
				if (!active || !width || contentWidth <= width + 1 ||
					(previous && previous.active === active && previous.width === width && previous.contentWidth === contentWidth)) return;
				const bounds = row.getBoundingClientRect(), item = active.getBoundingClientRect();
				if (!item.width) return;
				const left = bounds.left + row.clientLeft, right = left + width;
				if (item.left < left || item.right > right)
					row.scrollLeft += item.left - left - Math.max(0, (width - item.width) / 2);
			});
		}
		new MutationObserver(schedule).observe(root, {
			childList: true, subtree: true, attributes: true,
			attributeFilter: ['class', 'style', 'hidden', 'data-tab-active']
		});
		window.addEventListener('resize', schedule, { passive: true });
		if (document.fonts) document.fonts.ready.then(schedule);
		schedule();
	};

	/* LuCI's legacy realtime plots cache their pixel width at initialization.
	 * Fit their existing coordinates to the current viewport without changing
	 * samples, polling or the time window. Only curves and time-grid positions
	 * scale horizontally; text and stroke widths retain their original size. */
	const realtimeRoots = new WeakSet();
	C.initRealtimeCharts = function (root) {
		if (!root || realtimeRoots.has(root) ||
			!/(?:^|-)status-realtime(?:-|$)/.test(document.body.getAttribute('data-page') || '')) return;
		realtimeRoots.add(root);
		const graphs = new Set();
		let pending = false;
		const schedule = () => {
			if (pending) return;
			pending = true;
			requestAnimationFrame(sync);
		};
		const resize = window.ResizeObserver ? new ResizeObserver(schedule) : null;
		function sync() {
			pending = false;
			for (const svg of graphs) {
				if (!root.contains(svg)) {
					if (resize) resize.unobserve(svg);
					graphs.delete(svg);
				}
			}
			root.querySelectorAll('#view svg').forEach((svg) => {
				// Leave modern responsive SVGs and unrelated plugin charts alone.
				if (svg.hasAttribute('viewBox') || svg.getAttribute('width') !== '100%' ||
					!svg.querySelector('#label_25') || !svg.querySelector('#label_50') || !svg.querySelector('#label_75')) return;
				if (!graphs.has(svg)) {
					graphs.add(svg);
					if (resize) resize.observe(svg);
				}
				const lines = Array.from(svg.children).filter((el) => el.localName === 'polyline');
				const drawn = lines.find((el) => el.points.numberOfItems > 1);
				if (!drawn || !svg.clientWidth) return;
				// LuCI closes each filled curve at (cached width, baseline).
				const width = drawn.points.getItem(drawn.points.numberOfItems - 1).x;
				if (!(width > 0)) return;
				const scale = svg.clientWidth / width;
				for (const el of svg.children) {
					const vertical = el.localName === 'line' &&
						el.getAttribute('x1') === el.getAttribute('x2');
					if (el.localName === 'polyline' || vertical) {
						el.setAttribute('transform', 'scale(' + scale + ' 1)');
						el.setAttribute('vector-effect', 'non-scaling-stroke');
					}
					else if (el.localName === 'text' && !el.id && el.x.baseVal.numberOfItems) {
						const x = el.x.baseVal.getItem(0).value;
						el.setAttribute('transform', 'translate(' + (x * (scale - 1)) + ' 0)');
					}
				}
			});
		}
		const watch = new MutationObserver((records) => {
			schedule();
			/* Without ResizeObserver the only sidebar signal is the class
			 * flip at animation start, when the plot width is still the old
			 * one; transitionend is not guaranteed (reduced motion, load).
			 * Re-sync once the 360ms sidebar morph has landed. */
			if (!resize && records.some((r) => r.target === rootEl))
				setTimeout(schedule, 400);
		});
		watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['points'] });
		window.addEventListener('resize', schedule, { passive: true });
		if (!resize) {
			// Older browsers: cover sidebar transitions and reduced-motion changes.
			watch.observe(rootEl, { attributes: true, attributeFilter: ['class'] });
			window.addEventListener('transitionend', schedule);
		}
		schedule();
	};

	/* ------------------------------------------------------------------
	 * Language switch (rendered once the installed catalogues are known)
	 * ------------------------------------------------------------------ */
	const normLang = (c) => String(c || '').toLowerCase().replace(/_/g, '-');
	C.matchLanguage = function (options, current) {
		const cur = normLang(current), base = cur.split('-')[0];
		const want = LANG_ALIAS[cur] || cur;
		return options.find((o) => normLang(o.code) === want) ||
			options.find((o) => normLang(o.code).split('-')[0] === base) || options[0];
	};

	/* Seamless in-place language switch. Reloading the whole page
	 * to swap language made every module blank out and refill
	 * (weather "Loading…", tiles "No data") — the refresh the user
	 * sees. Instead: persist luci.main.lang as before, fetch the
	 * target catalogues while the flag thumb slides (the bundled
	 * Prism i18n/<code>.js plus LuCI's own admin/translations/<code>,
	 * which exposes window.TR), then swap every word in place.
	 * Carbon.I18N and window.TR are mutated in place so later
	 * renders — the 2 s dashboard poll, LuCI view polls calling
	 * _() — come out in the new language without a reload, and a
	 * MutationObserver translates late insertions built from
	 * strings captured before the switch (sidebar flyouts, cached
	 * dashboard fragments). Scroll position and live data are
	 * untouched. Only if the LuCI catalogue cannot be fetched or
	 * parsed do we fall back to the old marked reload, so the
	 * page still ends up in the persisted language. */
	let liveLang = normLang(document.documentElement.getAttribute('lang') || 'en');
	let livePrismDict = C.I18N || {};
	let liveLuciDict = null;
	let liveLangMap = null;
	let applyingLang = false;
	let langObserver = null;
	let langQueue = false;
	const captureLuciDict = () => {
		if (!liveLuciDict)
			liveLuciDict = (window.TR && typeof window.TR === 'object') ? window.TR : {};
		return liveLuciDict;
	};
	/* Catalogues are JS object literals, not JSON: LuCI streams
	 * window.TR={"hash":"…",…,}; with a trailing comma, and the
	 * release minifier strips the quotes off identifier keys in
	 * the bundled Prism catalogues (Weather:"天气与环境").
	 * JSON.parse rejects both. The minified form is what the
	 * router actually serves, so parsing it as JSON failed on
	 * device while unminified sources parsed fine locally —
	 * and because the Prism fetch swallowed the failure, the
	 * switch back to Chinese applied only the LuCI catalogue:
	 * sidebar and breadcrumb turned Chinese, everything else
	 * stayed English. Rewrite the literal to JSON with a
	 * string-aware scan (quote bare keys, normalise string
	 * escapes, drop trailing commas) instead of evaluating it. */
	const catalogueToJson = (src) => {
		let out = '', i = 0;
		while (i < src.length) {
			const ch = src[i];
			if (ch === '"' || ch === "'") {
				let j = i + 1, val = '';
				while (j < src.length && src[j] !== ch) {
					if (src[j] === '\\' && j + 1 < src.length) {
						const e = src[j + 1];
						if (e === 'u') {
							val += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16));
							j += 6;
						}
						else if (e === 'x') {
							val += String.fromCharCode(parseInt(src.slice(j + 2, j + 4), 16));
							j += 4;
						}
						else {
							const esc = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
							val += Object.prototype.hasOwnProperty.call(esc, e) ? esc[e] : e;
							j += 2;
						}
					}
					else { val += src[j]; j++; }
				}
				out += JSON.stringify(val);
				i = j + 1;
				continue;
			}
			if (/[A-Za-z_$]/.test(ch)) {
				let j = i;
				while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++;
				const word = src.slice(i, j);
				let k = j;
				while (k < src.length && /\s/.test(src[k])) k++;
				out += src[k] === ':' ? JSON.stringify(word) : word;
				i = j;
				continue;
			}
			if (ch === ',') {
				let k = i + 1;
				while (k < src.length && /\s/.test(src[k])) k++;
				if (src[k] === '}' || src[k] === ']') { i++; continue; }
			}
			out += ch;
			i++;
		}
		return out;
	};
	const parseCatalogue = (text) => {
		/* bundled catalogues assign the table (…I18N = {…}, window.TR
		 * = {…}); the first brace in the file may be an empty-object
		 * fallback, so anchor on the assignment when there is one */
		const assign = /=\s*\{/.exec(String(text || ''));
		const start = assign ? assign.index + assign[0].length - 1
			: String(text || '').indexOf('{');
		const end = String(text || '').lastIndexOf('}');
		const fail = () => {
			const err = new Error('catalogue parse failed');
			err.catalogueParse = true;
			return err;
		};
		if (start < 0 || end <= start) throw fail();
		let dict;
		try {
			dict = JSON.parse(catalogueToJson(String(text).slice(start, end + 1)));
		} catch (e) { throw fail(); }
		if (!dict || typeof dict !== 'object' || Array.isArray(dict))
			throw fail();
		return dict;
	};
	const fetchCatalogue = (url) => {
		if (typeof window.fetch !== 'function')
			return Promise.reject(new Error('fetch unavailable'));
		return window.fetch(url, { credentials: 'same-origin' }).then((r) => {
			if (!r.ok) throw new Error('catalogue HTTP ' + r.status);
			return r.text();
		}).then(parseCatalogue);
	};
	const loadLanguageCatalogues = (code) => {
		const norm = normLang(code);
		const base = norm.split('-')[0];
		if (base === 'en')
			return Promise.resolve({ prism: {}, luci: {} });
		const prismCodes = [];
		[ LANG_ALIAS[norm] || norm, base ].forEach((c) => {
			if (/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(c) && prismCodes.indexOf(c) < 0)
				prismCodes.push(c);
		});
		/* A catalogue that exists but does not parse (or parses
		 * empty) must fail the whole switch so the marked-reload
		 * fallback runs — swallowing it applied only the LuCI
		 * catalogue and left the page half in the old language.
		 * Only a missing file (language with no bundled Prism
		 * catalogue) falls through to the next code / empty. */
		const loadPrism = (i) => i >= prismCodes.length
			? Promise.resolve({})
			: fetchCatalogue(BASE + 'i18n/' + prismCodes[i] + '.js?v=' +
				encodeURIComponent(C.version)).then((dict) => {
					if (!Object.keys(dict).length) {
						const err = new Error('empty Prism catalogue');
						err.catalogueParse = true;
						throw err;
					}
					return dict;
				}).catch((err) => {
					if (err && err.catalogueParse) throw err;
					return loadPrism(i + 1);
				});
		/* UCI stores zh_Hans, but the dispatcher (and the
		 * catalogue files it loads) spell it zh-Hans — the
		 * header requests translations/<dispatcher.lang> in
		 * that hyphenated form, so mirror it here */
		const luciCode = String(code).replace(/_/g, '-');
		let luciUrl = null;
		if (window.L && typeof window.L.url === 'function') {
			try { luciUrl = window.L.url('admin', 'translations', luciCode); } catch (e) { /* derive below */ }
		}
		if (!luciUrl)
			luciUrl = window.location.pathname.replace(/\/admin(?:\/.*)?$/,
				'/admin/translations/' + encodeURIComponent(luciCode));
		return Promise.all([ loadPrism(0), fetchCatalogue(luciUrl) ])
			.then(([ prism, luci ]) => {
				if (!Object.keys(luci).length)
					throw new Error('empty LuCI catalogue');
				return { prism: prism, luci: luci };
			});
	};
	const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	function buildLanguageMap(srcPrism, srcLuci, dstPrism, dstLuci) {
		const exact = new Map();
		const patterns = [];
		const phrases = [];
		const add = (src, dst, keyIsSource) => {
			const keys = new Set(Object.keys(src || {}).concat(Object.keys(dst || {})));
			keys.forEach((key) => {
				/* Prism keys are the English source strings, so a
				 * missing entry means "the key itself". LuCI keys
				 * are hashes of the source ("25285c6f" -> 状态):
				 * falling back to the key printed raw hashes all
				 * over the sidebar when switching to English
				 * (whose LuCI catalogue is empty). For LuCI only
				 * map entries present on both sides; menu titles
				 * are re-rendered from their source strings. */
				const s = (src && typeof src[key] === 'string' && src[key]) ? src[key]
					: (keyIsSource ? key : null);
				const t = (dst && typeof dst[key] === 'string' && dst[key]) ? dst[key]
					: (keyIsSource ? key : null);
				if (!s || !t || s === t) return;
				if (/%[sd]/.test(s)) {
					const parts = s.split(/%[sd]/);
					const probe = parts.map((p) => p.trim())
						.sort((a, b) => b.length - a.length)[0] || '';
					/* a one-character literal ("%d级") would swallow
					 * any composite ending in that character; the
					 * fuller pattern ("%s %d 级") covers the real
					 * string, so weak patterns stay out */
					if (parts.length === 2 && probe.length < 2)
						return;
					patterns.push({
						re: new RegExp('^' + parts.map(escapeRegExp).join('(.+?)') + '$'),
						target: t,
						probe: probe
					});
					return;
				}
				if (!exact.has(s)) {
					exact.set(s, t);
					if (s.length >= 2) phrases.push([ s, t ]);
				}
			});
		};
		add(srcPrism, dstPrism, true);
		add(srcLuci, dstLuci, false);
		phrases.sort((a, b) => b[0].length - a[0].length);
		patterns.sort((a, b) => b.probe.length - a.probe.length);
		const kept = phrases.slice(0, 1600);
		/* bucket by first character so the single-pass phrase
		 * scan only tries phrases that can match at a position;
		 * guards are targets that start with their source
		 * ("PPPoE" -> "PPPoE 拨号", "WAN IP" -> "WAN IPv4") */
		const byFirst = new Map(), guardsByFirst = new Map();
		kept.forEach(([ s, t ]) => {
			if (!byFirst.has(s[0])) byFirst.set(s[0], []);
			byFirst.get(s[0]).push([ s, t ]);
			if (t.length > s.length && t.startsWith(s)) {
				if (!guardsByFirst.has(t[0])) guardsByFirst.set(t[0], []);
				guardsByFirst.get(t[0]).push(t);
			}
		});
		guardsByFirst.forEach((list) => list.sort((a, b) => b.length - a.length));
		return { exact: exact, patterns: patterns, phrases: kept,
			byFirst: byFirst, guardsByFirst: guardsByFirst };
	}
	/* Single left-to-right pass: at each position the longest
	 * matching phrase wins and the emitted translation is never
	 * rescanned. The old loop ran every phrase over the output
	 * of the previous ones, so a target containing its source
	 * ("PPPoE" -> "PPPoE 拨号") matched again inside its own
	 * translation and stacked a suffix on every switch
	 * ("PPPoE 拨号 拨号", "WAN IPv4v4v4…"). The scan is also
	 * idempotent — text already in the target language passes
	 * through unchanged — because the MutationObserver feeds
	 * it fresh poll renders that are already translated. */
	const phrasePass = (map, text) => {
		let out = '', i = 0;
		while (i < text.length) {
			const before = i > 0 ? text.charAt(i - 1) : '';
			/* already-translated guard: "PPPoE 拨号" must not
			 * match the "PPPoE" phrase inside itself again */
			const guards = map.guardsByFirst.get(text[i]);
			let guarded = null;
			if (guards) {
				for (const t of guards) {
					if (text.startsWith(t, i) &&
						!(/[A-Za-z0-9]/.test(t[0]) && /[A-Za-z0-9]/.test(before))) {
						guarded = t;
						break;
					}
				}
			}
			if (guarded) {
				out += guarded;
				i += guarded.length;
				continue;
			}
			const candidates = map.byFirst.get(text[i]);
			let hit = null;
			if (candidates) {
				for (const [ s, t ] of candidates) {
					if (!text.startsWith(s, i)) continue;
					/* ASCII phrases need word boundaries so
					 * "Auto" never eats the head of
					 * "Automatic"; CJK phrases match anywhere */
					const boundary = /^[A-Za-z0-9]/.test(s) || /[A-Za-z0-9]$/.test(s);
					const after = text.charAt(i + s.length);
					if (boundary && (/[A-Za-z0-9]/.test(before) ||
						/[A-Za-z0-9]/.test(after)))
						continue;
					hit = [ s, t ];
					break;
				}
			}
			if (hit) {
				out += hit[1];
				i += hit[0].length;
			}
			else {
				out += text[i];
				i++;
			}
		}
		return out;
	};
	function translateLangString(map, text) {
		if (!map || !text) return text;
		const trimmed = text.trim();
		if (!trimmed) return text;
		/* an exact hit is the complete translation — running
		 * the phrase pass over it re-matched sources inside
		 * their own targets ("PPPoE" -> "PPPoE 拨号" ->
		 * "PPPoE 拨号 拨号") */
		let out = map.exact.get(trimmed);
		if (out == null) {
			for (const p of map.patterns) {
				if (p.probe && trimmed.indexOf(p.probe) < 0) continue;
				const m = p.re.exec(trimmed);
				if (!m) continue;
				let i = 1;
				out = p.target.replace(/%[sd]/g, () => (i < m.length ? m[i++] : ''));
				break;
			}
			if (trimmed.length <= 240) {
				/* phrase pass also runs over pattern results:
				 * captured arguments can themselves be words
				 * ("东南风 3 级" -> "东南风 · force 3" ->
				 * "SE · force 3") */
				const phrased = phrasePass(map, out == null ? trimmed : out);
				if (out == null && phrased === trimmed) return text;
				out = phrased;
			}
		}
		if (out == null) return text;
		const at = text.indexOf(trimmed);
		return text.slice(0, at) + out + text.slice(at + trimmed.length);
	}
	function translateLangSubtree(map, root) {
		if (!map || !root) return;
		const wasApplying = applyingLang;
		applyingLang = true;
		try {
			const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
				acceptNode: (n) => {
					const p = n.parentElement;
					if (!p || p.closest('script,style,noscript,textarea,code,pre,.cb-lang-flag,.cb-lang-mini,[data-no-translate]'))
						return NodeFilter.FILTER_REJECT;
					return NodeFilter.FILTER_ACCEPT;
				}
			});
			const nodes = [];
			let n;
			while ((n = walker.nextNode())) nodes.push(n);
			nodes.forEach((node) => {
				const v = translateLangString(map, node.nodeValue);
				if (v !== node.nodeValue) node.nodeValue = v;
			});
			const els = [];
			if (root.nodeType === 1 && root.matches('[title],[aria-label],[placeholder]'))
				els.push(root);
			if (root.querySelectorAll)
				root.querySelectorAll('[title],[aria-label],[placeholder]')
					.forEach((el) => els.push(el));
			els.forEach((el) => {
				[ 'title', 'aria-label', 'placeholder' ].forEach((a) => {
					const v = el.getAttribute(a);
					if (!v) return;
					const t = translateLangString(map, v);
					if (t !== v) el.setAttribute(a, t);
				});
			});
		} finally {
			applyingLang = wasApplying;
		}
	}
	function watchLanguageDom() {
		if (langObserver || !window.MutationObserver || !document.body) return;
		langObserver = new MutationObserver((records) => {
			if (applyingLang || !liveLangMap || langQueue) return;
			const added = [];
			records.forEach((r) => r.addedNodes.forEach((node) => {
				if (node.nodeType === 1) added.push(node);
			}));
			if (!added.length) return;
			langQueue = true;
			requestAnimationFrame(() => {
				langQueue = false;
				if (!liveLangMap) return;
				added.forEach((node) => {
					if (node.isConnected) translateLangSubtree(liveLangMap, node);
				});
			});
		});
		langObserver.observe(document.body, { childList: true, subtree: true });
	}
	const mutateDict = (dict, next) => {
		Object.keys(dict).forEach((k) => { delete dict[k]; });
		Object.keys(next || {}).forEach((k) => { dict[k] = next[k]; });
		return dict;
	};
	function applyLanguageInPlace(code, cats) {
		const map = buildLanguageMap(livePrismDict, captureLuciDict(),
			cats.prism, cats.luci);
		const scrollX = window.scrollX, scrollY = window.scrollY;
		/* mutate in place: Carbon.t reads C.I18N per call and LuCI's
		 * _() reads the TR table, so both follow the new language
		 * for every later render without a reload */
		if (!C.I18N || typeof C.I18N !== 'object') C.I18N = {};
		livePrismDict = mutateDict(C.I18N, cats.prism);
		if (!window.TR || typeof window.TR !== 'object') window.TR = {};
		liveLuciDict = mutateDict(window.TR, cats.luci);
		liveLang = normLang(code);
		liveLangMap = map;
		const localeCode = LOCALE_ALIAS[LANG_ALIAS[liveLang] || liveLang] || liveLang;
		C.locale = localeCode;
		try { new Intl.NumberFormat(C.locale); } catch (e) { C.locale = 'en-US'; }
		C.lang = liveLang.split('-')[0];
		document.documentElement.setAttribute('lang', code);
		if (document.body) {
			document.body.className = document.body.className
				.replace(/\blang_[A-Za-z0-9_-]+\b/, 'lang_' + code);
		}
		if (document.body) translateLangSubtree(map, document.body);
		document.title = document.title.split(' · ')
			.map((part) => translateLangString(map, part)).join(' · ');
		/* capsule labels: short in English only, detailed full
		 * names in Chinese — generic translation would turn
		 * Prism 仪表盘 into the full Prism Dashboard */
		const segLabels = document.querySelectorAll('.cb-merged-seg-label');
		if (segLabels.length >= 2) {
			if (C.lang === 'en') {
				segLabels[0].textContent = 'Dashboard';
				segLabels[1].textContent = 'Settings';
			}
			else {
				segLabels[0].textContent = t('Prism Dashboard');
				segLabels[1].textContent = t('Prism Theme Settings');
			}
		}
		const seg = document.querySelector('.cb-merged-seg');
		if (seg)
			seg.setAttribute('aria-label',
				t('Prism Dashboard') + ' / ' + t('Prism Theme Settings'));
		/* sidebar + breadcrumb titles come from LuCI source
		 * strings, which the text map cannot reach (hash keys):
		 * re-render them against the mutated TR table instead.
		 * Open groups and nav scroll are restored by renderNav. */
		if (C._navModel && typeof C.renderNav === 'function')
			C.renderNav(C._navModel);
		if (C._titleParts && typeof C.setTitle === 'function')
			C.setTitle(C._titleParts);
		/* LuCI's poll indicator label is a LuCI string the text
		 * map cannot reach, and LuCI only rewrites it on a state
		 * change, so set it in both directions against the
		 * mutated TR table — otherwise the green capsule keeps
		 * "Refreshing" after switching back to Chinese */
		const pollInd = document.querySelector('[data-indicator="poll-status"]');
		if (pollInd) {
			const pollLabel = pollInd.getAttribute('data-style') === 'active'
				? 'Refreshing' : 'Auto Refresh';
			let pollText = pollLabel;
			if (C.lang !== 'en' && typeof window._ === 'function') {
				try { pollText = window._(pollLabel) || pollLabel; }
				catch (e) { pollText = pollLabel; }
			}
			pollInd.textContent = pollText;
			/* icon-only circle: the label lives on as the
			 * tooltip / accessible name, in the new language */
			pollInd.title = pollText;
			pollInd.setAttribute('aria-label', pollText);
		}
		watchLanguageDom();
		/* label widths just changed: let thumbs re-measure in the
		 * same frame instead of keeping the old language's width */
		window.dispatchEvent(new Event('resize'));
		if (window.scrollX !== scrollX || window.scrollY !== scrollY)
			window.scrollTo(scrollX, scrollY);
		try {
			document.dispatchEvent(new CustomEvent('prism:languagechange',
				{ detail: { lang: code } }));
		} catch (e) { /* listeners are a nicety */ }
	}

	function renderLanguage(wrap, L10N, info) {
		const options = info.options;
		let active = C.matchLanguage(options, L10N.current);
		let currentValue = options.length === 2 ? active.code : info.selected;
		let reset = () => {};
		const go = (v, slideMs) => {
			if (v === currentValue || wrap.classList.contains('busy')) return;
			wrap.classList.add('busy');
			/* Seamless, no refresh: stop any page entrance still
			 * running, let only the flag thumb finish its .38s
			 * slide while the target catalogues load in parallel,
			 * then swap every word in place — no reload, no blank
			 * modules refilling, no page animation. */
			suppressPageEnter();
			const effective = v === 'auto'
				? C.matchLanguage(options, navigator.language || 'en').code
				: v;
			const reduced = window.matchMedia &&
				window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			const slide = (!reduced && slideMs)
				? new Promise((resolve) => setTimeout(resolve, slideMs))
				: Promise.resolve();
			let persisted = false;
			const persist = Promise.resolve().then(() => L10N.set(v))
				.then(() => { persisted = true; });
			Promise.all([ persist, slide, loadLanguageCatalogues(effective) ])
				.then((results) => {
					applyLanguageInPlace(effective, results[2]);
					active = options.find((o) => o.code === effective) || active;
					currentValue = options.length === 2 ? active.code : v;
					const miniBtn = wrap.querySelector('.cb-lang-mini');
					if (miniBtn) {
						miniBtn.textContent = active.short ||
							active.code.slice(0, 2).toUpperCase();
						miniBtn.title = t('Language') + ' · ' + active.label +
							(options.length === 2 ? ' · ' + t('click to switch') : '');
						miniBtn.setAttribute('aria-label', miniBtn.title);
					}
					wrap.title = t('Language');
					requestAnimationFrame(() => requestAnimationFrame(() => {
						document.documentElement.classList.remove('cb-lang-switching');
						wrap.classList.remove('busy');
					}));
				}).catch(async (err) => {
					/* the catalogue fetch can fail before the UCI
					 * write lands; wait for it to settle so the
					 * fallback decision sees the real outcome —
					 * otherwise a saved language was abandoned
					 * in the old language with no reload */
					if (!persisted) {
						try { await persist; } catch (e) { /* reported below */ }
					}
					if (persisted) {
						/* the language is already saved; only the
						 * in-place catalogue load failed, so fall
						 * back to the marked reload (entrance
						 * suppressed) rather than leaving the page
						 * in the old language */
						sessionStore.set('prism.langSwitch', '1');
						window.location.reload();
						return;
					}
					sessionStore.set('prism.langSwitch', '');
					document.documentElement.classList.remove('cb-lang-switching');
					reset();
					wrap.classList.remove('busy');
					wrap.classList.add('err');
					wrap.title = (err && err.message) || String(err);
					setTimeout(() => wrap.classList.remove('err'), 1600);
					if (window.console) console.warn('[prism] language switch failed:', err);
				});
		};
		const mini = h('button', { type: 'button', class: 'cb-mini cb-lang-mini', text: active.short || active.code.slice(0, 2).toUpperCase() });
		mini.title = t('Language') + ' · ' + active.label;

		if (options.length === 2) {
			/* login-page flag capsule: sliding thumb, round flag + name */
			const FLAGS = {
				zh: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#DE2910"/><polygon fill="#FFDE00" points="9.2,6.4 10.4,10.1 14.3,10.1 11.1,12.4 12.3,16.1 9.2,13.8 6.1,16.1 7.3,12.4 4.1,10.1 8.0,10.1"/><polygon fill="#FFDE00" points="16.5,4.2 17.0,5.6 18.4,5.6 17.3,6.4 17.7,7.8 16.5,7.0 15.3,7.8 15.7,6.4 14.6,5.6 16.0,5.6"/><polygon fill="#FFDE00" points="19.4,7.5 19.9,8.9 21.3,8.9 20.2,9.7 20.6,11.1 19.4,10.3 18.2,11.1 18.6,9.7 17.5,8.9 18.9,8.9"/><polygon fill="#FFDE00" points="19.4,12.2 19.9,13.6 21.3,13.6 20.2,14.4 20.6,15.8 19.4,15.0 18.2,15.8 18.6,14.4 17.5,13.6 18.9,13.6"/><polygon fill="#FFDE00" points="16.5,15.5 17.0,16.9 18.4,16.9 17.3,17.7 17.7,19.1 16.5,18.3 15.3,19.1 15.7,17.7 14.6,16.9 16.0,16.9"/></svg>',
				en: '<svg viewBox="0 0 32 32" aria-hidden="true"><defs><clipPath id="cb-lang-us-flag"><circle cx="16" cy="16" r="16"/></clipPath></defs><g clip-path="url(#cb-lang-us-flag)"><rect width="32" height="32" fill="#FFFFFF"/><rect y="0" width="32" height="2.46" fill="#B22234"/><rect y="4.92" width="32" height="2.46" fill="#B22234"/><rect y="9.85" width="32" height="2.46" fill="#B22234"/><rect y="14.77" width="32" height="2.46" fill="#B22234"/><rect y="19.69" width="32" height="2.46" fill="#B22234"/><rect y="24.62" width="32" height="2.46" fill="#B22234"/><rect y="29.54" width="32" height="2.46" fill="#B22234"/><rect width="16.5" height="17.23" fill="#3C3B6E"/><g fill="#FFFFFF"><circle cx="4.2" cy="4.2" r="0.9"/><circle cx="8.2" cy="4.2" r="0.9"/><circle cx="12.2" cy="4.2" r="0.9"/><circle cx="6.2" cy="7.2" r="0.9"/><circle cx="10.2" cy="7.2" r="0.9"/><circle cx="4.2" cy="10.2" r="0.9"/><circle cx="8.2" cy="10.2" r="0.9"/><circle cx="12.2" cy="10.2" r="0.9"/><circle cx="6.2" cy="13.2" r="0.9"/><circle cx="10.2" cy="13.2" r="0.9"/></g></g></svg>'
			};
			const label = (o) => (o.short === '中' ? '中文' : o.label);
			/* flag capsule order is fixed: 中文 first, English second,
			   whatever order the catalogue list arrived in */
			const ordered = options.slice().sort((a, b) =>
				(normLang(a.code).split('-')[0] === 'zh' ? 0 : 1) -
				(normLang(b.code).split('-')[0] === 'zh' ? 0 : 1));
			const capsule = h('div', { class: 'cb-lang-flag', role: 'radiogroup', 'aria-label': t('Language') });
			capsule.appendChild(h('span', { class: 'cb-lang-flag-thumb', 'aria-hidden': 'true' }));
			const btns = ordered.map((o, i) => {
				const on = o.code === active.code;
				const flag = FLAGS[normLang(o.code).split('-')[0]];
				const btn = h('button', {
					type: 'button', class: 'cb-lang-flag-btn' + (on ? ' active' : ''),
					role: 'radio', 'aria-checked': on ? 'true' : 'false',
					tabindex: on ? '0' : '-1', title: o.label
				});
				if (flag) btn.appendChild(h('span', { class: 'cb-lang-flag-ico', html: flag }));
				btn.appendChild(h('span', { text: label(o) }));
				btn.addEventListener('click', () => { select(i); go(o.code, 400); });
				btn.addEventListener('keydown', (e) => {
					if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
					e.preventDefault();
					const j = (i + (e.key === 'ArrowRight' ? 1 : ordered.length - 1)) % ordered.length;
					select(j);
					btns[j].focus();
					go(ordered[j].code, 400);
				});
				capsule.appendChild(btn);
				return btn;
			});
			const select = (i) => {
				capsule.dataset.index = String(i);
				btns.forEach((b, j) => {
					b.classList.toggle('active', j === i);
					b.setAttribute('aria-checked', j === i ? 'true' : 'false');
					b.tabIndex = j === i ? 0 : -1;
				});
			};
			select(ordered.indexOf(active));
			reset = () => select(ordered.indexOf(active));
			mini.title += ' · ' + t('click to switch');
			/* phone widths hide the capsule, so this mini button is
			 * the only language control there. Its target must be
			 * resolved at click time from the live current value:
			 * capturing "the other language" once at render meant
			 * zh→en worked, then every later tap re-requested
			 * English (a no-op in go()) and Chinese was unreachable
			 * until a reload — the iOS switch-back bug. */
			mini.addEventListener('click', () => {
				const target = ordered.find((o) => o.code !== currentValue);
				if (!target) return;
				select(ordered.indexOf(target));
				go(target.code);
			});
			wrap.appendChild(capsule);
		}
		else {
			const list = listbox({
				options: [{ value: 'auto', label: t('Auto') }].concat(options.map((o) => ({ value: o.code, label: o.label }))),
				value: info.selected, label: t('Language'), className: 'cb-lang-list', onChange: go
			});
			reset = () => list.set(currentValue);
			/* the mini button (phone widths) opens the list below it */
			mini.setAttribute('aria-haspopup', 'listbox');
			mini.addEventListener('click', () => list.toggle({ anchor: mini, beside: railActive() }));
			wrap.classList.add('cb-lang-many');
			wrap.appendChild(list.el);
		}
		mini.setAttribute('aria-label', mini.title);
		wrap.appendChild(mini);
	}

	/* ------------------------------------------------------------------
	 * Shell: drawer, collapse, appearance switch
	 * ------------------------------------------------------------------ */
	/* Fade Slide Up on every LuCI page: play once when the view
	 * content actually lands. LuCI views render asynchronously into
	 * #view (a lone .spinning placeholder first), so animating the
	 * empty container on parse would finish before the content
	 * arrives; legacy server-rendered pages have no #view and play
	 * on the content area directly. The observer disconnects after
	 * the first meaningful content, so polling pages never replay. */
	let pageEnterDone = false;
	C.initPageEnter = function (root) {
		if (pageEnterDone || !root) return;
		pageEnterDone = true;
		/* The catalogue-failure fallback reload must not replay the
		 * page entrance: the marker was captured at script load (and
		 * cb-lang-switching is already suppressing every entrance
		 * class), so simply skip it once here. The normal switch
		 * never reloads and never reaches this. */
		if (langSwitchReload || sessionStore.get('prism.langSwitch', '') === '1') {
			sessionStore.set('prism.langSwitch', '');
			return;
		}
		const play = (target) => {
			target.classList.add('cb-page-enter');
			setTimeout(() => target.classList.remove('cb-page-enter'), 1050);
		};
		const meaningful = (el) => Array.from(el.children).some((ch) =>
			!ch.classList.contains('spinning') && ch.id !== 'tabmenu');
		const view = root.querySelector('#view');
		if (!view) { play(root); return; }
		if (meaningful(view)) { play(view); return; }
		if (!window.MutationObserver) return;
		const watch = new MutationObserver(() => {
			if (!meaningful(view)) return;
			watch.disconnect();
			play(view);
		});
		watch.observe(view, { childList: true });
		setTimeout(() => watch.disconnect(), 10000);
	};

	C.initShell = function (opts) {
		opts = opts || {};
		if (typeof opts.saveAppearance === 'function')
			C.appearance.save = opts.saveAppearance;
		/* A choice made on the login page (which cannot write UCI
		   before login) is persisted now that the backend hook is
		   available; the pending key clears only once it lands. */
		const pendingAppearance = store.get('carbon.login.pendingAppearance', '');
		if (pendingAppearance === 'auto' || pendingAppearance === 'light' || pendingAppearance === 'dark') {
			const clearPending = () => {
				try { window.localStorage.removeItem('carbon.login.pendingAppearance'); } catch (e) { /* ignore */ }
			};
			if (typeof C.appearance.save === 'function') {
				const r = C.appearance.set(pendingAppearance);
				if (r && r.then) r.then((ok) => { if (ok !== false) clearPending(); });
				else clearPending();
			}
		}
		C.initPageEnter(document.getElementById('maincontent'));
		C.initTabs(document.getElementById('maincontent'));
		C.initRealtimeCharts(document.getElementById('maincontent'));
		C.initLeaseAvatars(document.getElementById('maincontent'));
		const body = document.body;
		const burger = document.getElementById('cb-burger');
		const scrim = document.getElementById('cb-scrim');
		const main = document.querySelector('.cb-main');
		const sidebar = document.getElementById('cb-sidebar');
		const drawerMode = () => !!(window.matchMedia && window.matchMedia('(max-width: 1023px)').matches);
		/* mobile drawer: the page behind is inert while it is open; focus moves in and back */
		/* the off-canvas drawer must not be reachable with Tab while it is closed */
		const syncSidebar = () => {
			if (!sidebar) return;
			if (drawerMode() && !body.classList.contains('cb-nav-open')) sidebar.setAttribute('inert', '');
			else sidebar.removeAttribute('inert');
		};
		const setDrawer = (on, restoreFocus) => {
			const was = body.classList.contains('cb-nav-open');
			on = !!on && drawerMode();
			body.classList.toggle('cb-nav-open', on);
			syncSidebar();
			if (burger) burger.setAttribute('aria-expanded', on ? 'true' : 'false');
			if (main) { if (on) main.setAttribute('inert', ''); else main.removeAttribute('inert'); }
			if (on && !was && sidebar) {
				const first = sidebar.querySelector('.cb-nav a.active') || sidebar.querySelector('.cb-nav a, .cb-nav button');
				if (first) first.focus({ preventScroll: true });
			}
			if (!on && was && restoreFocus && burger) burger.focus();
		};
		const close = () => setDrawer(false, sidebar && sidebar.contains(document.activeElement));
		C._closeNavDrawer = () => setDrawer(false, false);

		if (burger) {
			burger.setAttribute('aria-label', t('Menu'));
			burger.setAttribute('aria-controls', 'cb-sidebar');
			burger.setAttribute('aria-expanded', 'false');
			burger.addEventListener('click', () => setDrawer(!body.classList.contains('cb-nav-open')));
		}
		if (scrim) scrim.addEventListener('click', close);
		window.addEventListener('resize', () => {
			if (!drawerMode() && body.classList.contains('cb-nav-open')) setDrawer(false);
			else syncSidebar();
		});
		syncSidebar();
		document.addEventListener('pointerdown', (e) => {
			lastPointer = e.pointerType || 'mouse';
			if (fly && fly.classList.contains('show') && !fly.contains(e.target) && !(flyOwner && flyOwner.contains(e.target)))
				hideFlyout(true);
		}, true);
		document.addEventListener('keydown', (e) => {
			if (e.key === 'Escape') { if (body.classList.contains('cb-nav-open')) close(); hideFlyout(true); }
			/* Ctrl/Cmd + \ toggles the rail */
			if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); C.sidebar.toggle(); }
		});

		const onScroll = () => body.classList.toggle('cb-scrolled', window.scrollY > 4);
		window.addEventListener('scroll', onScroll, { passive: true });
		onScroll();

		/* theme switch — toolbar, top-right */
		const APPEARANCES = ['auto', 'light', 'dark'];
		const APPEARANCE_ICON = { auto: 'auto', light: 'sun', dark: 'moon' };
		const APPEARANCE_LABEL = { auto: N_('Auto'), light: N_('Light'), dark: N_('Dark') };
		const appearanceLabel = (v) => t(APPEARANCE_LABEL[v]);
		const themeHost = document.getElementById('cb-appearance');
		if (themeHost) {
			themeHost.innerHTML = '';
			themeHost.title = t('Appearance');
			themeHost.appendChild(segmented(
				APPEARANCES.map((v) => ({ value: v, title: appearanceLabel(v), html: icon(APPEARANCE_ICON[v]) })),
				C.appearance.get(), (v) => C.appearance.set(v), t('Appearance')));
		}

		const toolbar = document.querySelector('.cb-toolbar');
		if (toolbar && !toolbar.querySelector('.cb-github')) {
			toolbar.appendChild(h('a', {
				class: 'cb-github', href: 'https://github.com/xzjun/luci-theme-prism',
				target: '_blank', rel: 'noopener noreferrer',
				title: t('GitHub (opens in a new tab)'), 'aria-label': t('GitHub (opens in a new tab)'),
				html: icon('github')
			}));
		}

		/* no reboot/log-out in the top-right: both sit in one row
		 * at the sidebar bottom */

		/* brand card toggles the sidebar — no separate arrow button.
		 * Desktop: collapse to the icon rail / expand back (clicking
		 * the avatar while collapsed). Drawer widths: the card sits
		 * inside the open drawer, so clicking it closes the drawer. */
		const brand = document.getElementById('cb-brand');
		if (brand && !brand._cbBrandBound) {
			brand._cbBrandBound = true;
			brand.setAttribute('aria-controls', 'cb-sidebar');
			const syncBrand = () => {
				const on = C.sidebar.collapsed();
				brand.setAttribute('aria-label', on ? t('Expand sidebar') : t('Collapse sidebar'));
				brand.setAttribute('aria-expanded', on ? 'false' : 'true');
				brand.title = (on ? t('Expand sidebar') : t('Collapse sidebar')) + ' (Ctrl+\\)';
			};
			syncBrand();
			brand.addEventListener('click', () => {
				if (drawerMode()) close();
				else { C.sidebar.toggle(); syncBrand(); }
			});
		}

		/* language switch — toolbar, top-right beside appearance.
		   opts.language = {
		     current: '<html lang>',
		     load() → Promise<{ options: [{ code, label, short }], selected: code|'auto' }>,
		     set(code) → Promise
		   }
		   Two catalogues → flag capsule; more → a listbox. */
		if (toolbar && opts.language && typeof opts.language.load === 'function' &&
				!toolbar.querySelector('.cb-lang')) {
			const L10N = opts.language;
			const wrap = h('div', { class: 'cb-lang', title: t('Language') });
			toolbar.appendChild(wrap);
			Promise.resolve().then(() => L10N.load()).then((info) => {
				if (!info || !info.options || info.options.length < 2) { wrap.remove(); return; }
				renderLanguage(wrap, L10N, info);
			}).catch((err) => {
				wrap.remove();
				if (window.console) console.warn('[prism] languages unavailable:', err);
			});
		}
		const foot = document.getElementById('cb-sidebar-foot');
		if (foot) {
			foot.innerHTML = '';
			/* reboot + log out: one row at the sidebar bottom */
			if ((opts.rebootUrl || opts.logoutUrl) && !foot.querySelector('.cb-foot-actions')) {
				const actions = h('div', { class: 'cb-foot-actions' });
				if (opts.rebootUrl)
					actions.appendChild(h('a', {
						class: 'cb-foot-action cb-foot-reboot', href: opts.rebootUrl,
						title: t('Reboot'), 'aria-label': t('Reboot'),
						html: icon('power') + '<span>' + esc(t('Reboot')) + '</span>'
					}));
				if (opts.logoutUrl)
					actions.appendChild(h('a', {
						class: 'cb-foot-action cb-foot-logout', href: opts.logoutUrl,
						title: t('Log out'), 'aria-label': t('Log out'),
						html: icon('logout') + '<span>' + esc(t('Log out')) + '</span>'
					}));
				foot.appendChild(actions);
			}
		}

		window.addEventListener('resize', () => hideFlyout(true));
		const nav = document.getElementById('topmenu');
		if (nav) nav.addEventListener('scroll', () => hideFlyout(true), { passive: true });
	};

	/* ------------------------------------------------------------------
	 * Sidebar navigation
	 *
	 * model = {
	 *   root: 'admin',
	 *   categories: [{ name, title, path, url, children: [{ name, title, path, url }] }],
	 *   activePath: ['admin', 'network', 'wireless'],
	 *   url(path) → href
	 * }
	 * ------------------------------------------------------------------ */
	let simpleMenuDrawer = null;
	let simpleMenuNavSaving = false;
	let navToastTimer = null;

	function buildKnownMap(model) {
		const known = Object.create(null);
		(model.categories || []).forEach((c) => {
			const cIcon = CATEGORY_ICON[c.name] || pageIcon(c.name);
			known[c.path] = Object.assign({ icon: cIcon, catTitle: '' }, c);
			(c.children || []).forEach((ch) => {
				known[ch.path] = Object.assign({ icon: pageIcon(ch.name, c.name), catTitle: menuDisplayTitle(c) }, ch);
			});
		});
		return known;
	}

	function savedSimpleMenu(model, known) {
		const hasUci = typeof model.saveSimpleMenu === 'function';
		const rawAttr = hasUci ? C._simpleMenuAttr : store.get('carbon.simpleMenu', '');
		return C.simpleMenu.parseAttr(rawAttr) || C.simpleMenu.defaultConfig(known, model.root);
	}

	async function persistSimpleMenu(model, known, nextCfg) {
		const M = C.simpleMenu;
		const defCfg = M.defaultConfig(known, model.root);
		const clean = M.normalize(nextCfg, defCfg);
		const isDef = M.isDefault(clean, known, model.root);
		const hasUciSave = typeof model.saveSimpleMenu === 'function';
		if (hasUciSave) {
			if (isDef && typeof model.resetSimpleMenu === 'function') {
				await model.resetSimpleMenu();
				C._simpleMenuAttr = '';
				if (model.simpleMenuAttr !== undefined) model.simpleMenuAttr = '';
			}
			else {
				await model.saveSimpleMenu(clean);
				C._simpleMenuAttr = M.encodeAttr(clean);
				if (model.simpleMenuAttr !== undefined) model.simpleMenuAttr = C._simpleMenuAttr;
			}
		}
		else {
			if (isDef) {
				try { window.localStorage.removeItem('carbon.simpleMenu'); } catch (e) { /* ignore */ }
			}
			else {
				store.set('carbon.simpleMenu', M.encodeAttr(clean));
			}
		}
		try { document.dispatchEvent(new CustomEvent('carbon:simple-menu-change', { detail: { custom: !isDef } })); } catch (e) { /* ignore */ }
		return { clean: clean, isDefault: isDef };
	}

	function simpleMenuErrorText(err) {
		return (err && err.code === 'denied')
			? t('Permission denied. Log out and log in again once after updating Prism, then retry.')
			: (err && err.code === 'invalid_simple_menu' ? t('Invalid simple menu configuration.') : t('Failed to save menu.'));
	}

	function showNavStatus(msg) {
		const nav = document.getElementById('topmenu');
		if (!nav) return;
		let note = nav.querySelector('.cb-nav-status');
		if (!note) {
			note = h('div', { class: 'cb-nav-status', role: 'status', 'aria-live': 'polite' });
			const edit = nav.querySelector('.cb-nav-customize');
			if (edit && edit.parentNode === nav) nav.insertBefore(note, edit);
			else nav.appendChild(note);
		}
		note.textContent = msg;
		clearTimeout(navToastTimer);
		navToastTimer = setTimeout(() => { if (note.parentNode) note.remove(); }, 4500);
	}

	/* ------------------------------------------------------------------
	 * Physical pointer drag-to-reorder engine (shared by the customizer
	 * drawer and Simple sidebar long-press reorder)
	 * ------------------------------------------------------------------ */
	/* a dropped drag whose ghost settle animation is still playing;
	 * starting a new drag fast-forwards it so ghosts never stack */
	let settleFlush = null;
	function startSortableDrag(opts) {
		if (settleFlush) settleFlush();
		const item = opts.item;
		const itemRect = item.getBoundingClientRect();
		const grabOffsetY = (opts.grabY != null ? opts.grabY : opts.startY) - itemRect.top;
		const grabOffsetX = (opts.grabX != null ? opts.grabX : opts.startX) - itemRect.left;
		const scrollEl = opts.scrollEl;
		const containers = opts.getContainers();
		const initContainer = containers.find((c) => c.el.contains(item));
		if (!initContainer) return null;

		const initSiblings = Array.from(initContainer.el.children).filter((el) => el.matches(initContainer.itemSel));
		const startGroup = initContainer.group;
		const startIndex = initSiblings.indexOf(item);
		if (startIndex < 0) return null;

		let curGroup = startGroup;
		let curIndex = startIndex;
		let curX = opts.startX;
		let curY = opts.startY;
		let changed = false;
		let ended = false;
		let rafId = 0;

		const ghost = item.cloneNode(true);
		/* the ghost is a visual clone only: strip identity attributes so
		 * it never duplicates the real row for selectors/queries while
		 * the settle animation is still playing */
		[ghost, ...ghost.querySelectorAll('[id]')].forEach((el) => el.removeAttribute('id'));
		['data-row-key', 'data-rel', 'data-sec-key', 'data-menu-rel', 'data-panel-key'].forEach((attr) => ghost.removeAttribute(attr));
		ghost.setAttribute('aria-hidden', 'true');
		ghost.classList.remove('cb-nav-pressing');
		ghost.classList.add('cb-drag-ghost');
		if (opts.ghostClass) ghost.classList.add(opts.ghostClass);
		ghost.style.left = itemRect.left + 'px';
		ghost.style.top = itemRect.top + 'px';
		ghost.style.width = itemRect.width + 'px';
		ghost.style.height = itemRect.height + 'px';

		item.classList.add('cb-drag-slot');
		document.body.classList.add('cb-dragging');
		document.body.appendChild(ghost);
		if (typeof opts.onStart === 'function') opts.onStart();

		/* lift-in: scale/shadow ramp over ~180ms instead of popping in
		 * at full size; shadow rides a CSS transition on the ghost */
		const liftStart = (window.performance && performance.now) ? performance.now() : Date.now();
		const liftScale = () => {
			if (reducedMotion()) return 1;
			const now = (window.performance && performance.now) ? performance.now() : Date.now();
			const t = Math.min(1, (now - liftStart) / 180);
			const eased = 1 - Math.pow(1 - t, 3);
			return 1 + 0.03 * eased;
		};
		const paintGhost = () => {
			const dx = (curX - grabOffsetX - itemRect.left) * 0.14;
			const dy = curY - grabOffsetY - itemRect.top;
			ghost.style.transform = 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(' + liftScale().toFixed(3) + ')';
		};
		paintGhost();
		requestAnimationFrame(() => {
			ghost.classList.add('cb-drag-ghost-lifted');
			/* keep painting through the lift ramp even if the pointer rests */
			const ramp = () => {
				if (ended || liftScale() >= 1.03) return;
				paintGhost();
				requestAnimationFrame(ramp);
			};
			requestAnimationFrame(ramp);
		});

		const getAllSiblings = () => {
			const list = [];
			containers.forEach((c) => {
				Array.from(c.el.children).forEach((el) => {
					if (el !== item && el.matches(c.itemSel)) list.push(el);
				});
			});
			return list;
		};

		const pickContainer = (centerY) => {
			let best = null, bestDist = Infinity;
			containers.forEach((c) => {
				const r = c.el.getBoundingClientRect();
				if (centerY >= r.top && centerY <= r.bottom) { best = c; bestDist = 0; return; }
				const d = centerY < r.top ? (r.top - centerY) : (centerY - r.bottom);
				if (d < bestDist) { bestDist = d; best = c; }
			});
			return best;
		};

		function updateSlot() {
			const centerY = curY - grabOffsetY + itemRect.height / 2;
			const target = pickContainer(centerY);
			if (!target) return;
			if (target.group !== curGroup && typeof opts.canDropInGroup === 'function' && !opts.canDropInGroup(target.group))
				return;

			const siblings = Array.from(target.el.children).filter((el) => el !== item && el.matches(target.itemSel));
			let beforeEl = null;
			for (const sib of siblings) {
				const r = sib.getBoundingClientRect();
				if (centerY < r.top + r.height / 2) { beforeEl = sib; break; }
			}
			const nextIndex = beforeEl ? siblings.indexOf(beforeEl) : siblings.length;
			if (target.group === curGroup && nextIndex === curIndex) return;

			const animate = canWaapi() && !reducedMotion();
			/* record visual tops, then cancel in-flight FLIP animations:
			 * measuring rects mid-animation compounds the offset and the
			 * rows jitter instead of gliding out of the way */
			const prevTops = animate ? new Map(getAllSiblings().map((el) => [el, el.getBoundingClientRect().top])) : null;
			if (prevTops) prevTops.forEach((top, el) => {
				if (el.getAnimations) el.getAnimations().forEach((a) => a.cancel());
			});

			if (beforeEl) target.el.insertBefore(item, beforeEl);
			else target.el.appendChild(item);

			const prevGroup = curGroup, prevIndex = curIndex;
			curGroup = target.group;
			curIndex = nextIndex;
			changed = true;

			if (typeof opts.onMove === 'function')
				opts.onMove(prevGroup, prevIndex, curGroup, curIndex);

			if (animate && prevTops) {
				prevTops.forEach((oldTop, el) => {
					const dy = oldTop - el.getBoundingClientRect().top;
					if (Math.abs(dy) > 1 && Math.abs(dy) < 360) {
						el.animate([
							{ transform: 'translate3d(0,' + dy + 'px,0)' },
							{ transform: 'translate3d(0,0,0)' }
						], { duration: 300, easing: 'cubic-bezier(0.22, 1.36, 0.36, 1)' });
					}
				});
			}
		}

		function autoScrollTick() {
			if (ended) return;
			if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight) {
				const r = scrollEl.getBoundingClientRect();
				const edge = 44;
				let step = 0;
				if (curY < r.top + edge) step = -Math.ceil(((r.top + edge - curY) / edge) * 10);
				else if (curY > r.bottom - edge) step = Math.ceil(((curY - (r.bottom - edge)) / edge) * 10);
				if (step) {
					const before = scrollEl.scrollTop;
					scrollEl.scrollTop += step;
					if (scrollEl.scrollTop !== before) updateSlot();
				}
			}
			rafId = requestAnimationFrame(autoScrollTick);
		}
		rafId = requestAnimationFrame(autoScrollTick);

		function finish(cancelled, viaEscape) {
			if (ended) return;
			ended = true;
			/* suppress the drag's own click now, at pointer-up */
			suppressNextClick(viaEscape);
			cancelAnimationFrame(rafId);
			window.removeEventListener('pointermove', onPointerMove, true);
			window.removeEventListener('pointerup', onPointerUp, true);
			window.removeEventListener('pointercancel', onPointerCancel, true);
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('contextmenu', preventDefault, true);

			/* settle: glide the ghost into its slot with a slight spring
			 * overshoot (visual only; hand-over below is immediate) */
			const finalRect = item.getBoundingClientRect();
			let doneCalled = false;
			let handedOver = false;
			let settleTimer = 0;
			const handOver = () => {
				if (handedOver) return;
				handedOver = true;
				if (typeof opts.onEnd === 'function')
					opts.onEnd(changed && !cancelled, cancelled);
			};
			const done = () => {
				if (doneCalled) return;
				doneCalled = true;
				clearTimeout(settleTimer);
				if (settleFlush === done) settleFlush = null;
				ghost.remove();
				item.classList.remove('cb-drag-slot');
				document.body.classList.remove('cb-dragging');
				handOver();
			};
			/* the pointer is up: release the caller's drag guard now so
			 * the next drag/click is not blocked by the settle animation;
			 * starting that next drag flushes this ghost first */
			document.body.classList.remove('cb-dragging');
			/* slot is pointer-events:none; release it now or the same row
			 * cannot be grabbed again until the settle animation ends */
			item.classList.remove('cb-drag-slot');
			if (typeof opts.onFinish === 'function') opts.onFinish();
			/* hand over at drop, not after the settle animation: saves
			 * and repaints must not lag the pointer, and the ghost is an
			 * independent body-level clone that survives caller repaints
			 * while it glides into place */
			handOver();
			if (reducedMotion()) { done(); return; }
			settleFlush = done;
			ghost.classList.remove('cb-drag-ghost-lifted');
			if (cancelled) {
				ghost.style.transition = 'transform .18s ' + EASE_OUT + ', opacity .18s ' + EASE_OUT;
				ghost.style.opacity = '0';
				const cur = ghost.style.transform;
				ghost.style.transform = cur.replace(/scale\([0-9.]+\)/, 'scale(0.98)');
				settleTimer = setTimeout(done, 190);
				return;
			}
			const settleX = finalRect.left - itemRect.left;
			const settleY = finalRect.top - itemRect.top;
			ghost.style.transition = 'transform .26s cubic-bezier(0.22, 1.36, 0.36, 1)';
			ghost.style.transform = 'translate3d(' + settleX.toFixed(1) + 'px,' + settleY.toFixed(1) + 'px,0) scale(1)';
			settleTimer = setTimeout(done, 270);
		}

		const preventDefault = (e) => e.preventDefault();
		const onPointerMove = (e) => {
			if (e.pointerId !== opts.pointerId) return;
			e.preventDefault();
			curX = e.clientX;
			curY = e.clientY;
			paintGhost();
			updateSlot();
		};
		const onPointerUp = (e) => {
			if (e.pointerId !== opts.pointerId) return;
			e.preventDefault();
			finish(false);
		};
		const onPointerCancel = (e) => {
			if (e.pointerId !== opts.pointerId) return;
			finish(true);
		};
		const onKeyDown = (e) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				finish(true, true);
			}
		};

		window.addEventListener('pointermove', onPointerMove, true);
		window.addEventListener('pointerup', onPointerUp, true);
		window.addEventListener('pointercancel', onPointerCancel, true);
		window.addEventListener('keydown', onKeyDown, true);
		window.addEventListener('contextmenu', preventDefault, true);
		return { cancel: () => finish(true) };
	}
	/* shared with the Prism panel settings drawer (prism.settings) */
	C._startSortableDrag = startSortableDrag;

	/* Suppress only the click the drag itself produces. That click (if
	 * the cancelled pointerdown did not already suppress it) fires
	 * immediately after pointer-up, so expire quickly: a long-lived
	 * suppressor eats the user's next genuine click. After an Escape
	 * cancel the pointer is still down, so wait for its release first. */
	function suppressNextClick(viaEscape) {
		let cleared = false;
		const kill = (e) => {
			e.preventDefault();
			e.stopPropagation();
			cleanup();
		};
		const cleanup = () => {
			if (cleared) return;
			cleared = true;
			document.removeEventListener('click', kill, true);
			window.removeEventListener('pointerup', armExpiry, true);
		};
		const armExpiry = () => setTimeout(cleanup, 50);
		document.addEventListener('click', kill, true);
		if (viaEscape) window.addEventListener('pointerup', armExpiry, true);
		else armExpiry();
	}

	function bindSidebarLongPressDrag(nav, model, known) {
		const LONG_PRESS_MS = 280;
		const MOVE_CANCEL_PX = 6;

		nav.querySelectorAll('.cb-nav-link[data-menu-rel]').forEach((a) => {
			a.setAttribute('draggable', 'false');
			a.addEventListener('dragstart', (e) => e.preventDefault());
			a.addEventListener('pointerdown', (e) => {
				if (e.button !== 0 && e.pointerType === 'mouse') return;
				if (railActive() || simpleMenuDrawer || simpleMenuNavSaving || document.body.classList.contains('cb-dragging')) return;

				const pointerId = e.pointerId;
				const startX = e.clientX, startY = e.clientY;
				let curX = startX, curY = startY;
				let timer = null;

				a.classList.add('cb-nav-pressing');

				const blockContext = (ev) => ev.preventDefault();
				const cancelPending = () => {
					if (timer) { clearTimeout(timer); timer = null; }
					a.classList.remove('cb-nav-pressing');
					window.removeEventListener('pointermove', onWaitMove, true);
					window.removeEventListener('pointerup', onWaitEnd, true);
					window.removeEventListener('pointercancel', onWaitEnd, true);
					window.removeEventListener('contextmenu', blockContext, true);
					nav.removeEventListener('scroll', cancelPending, true);
				};
				const onWaitMove = (ev) => {
					if (ev.pointerId !== pointerId) return;
					curX = ev.clientX;
					curY = ev.clientY;
					if (Math.hypot(curX - startX, curY - startY) > MOVE_CANCEL_PX) cancelPending();
				};
				const onWaitEnd = (ev) => {
					if (ev.pointerId !== pointerId) return;
					cancelPending();
				};

				window.addEventListener('pointermove', onWaitMove, true);
				window.addEventListener('pointerup', onWaitEnd, true);
				window.addEventListener('pointercancel', onWaitEnd, true);
				window.addEventListener('contextmenu', blockContext, true);
				nav.addEventListener('scroll', cancelPending, true);

				timer = setTimeout(() => {
					cancelPending();
					if (railActive() || simpleMenuDrawer || !nav.contains(a)) return;
					hideFlyout(true);

					const baseCfg = savedSimpleMenu(model, known);
					const nextCfg = C.simpleMenu.clone(baseCfg);
					const movedRel = a.dataset.menuRel;
					const containers = Array.from(nav.querySelectorAll('.cb-nav-simple-list[data-menu-group]')).map((el) => ({
						group: el.dataset.menuGroup,
						el: el,
						itemSel: '.cb-nav-link[data-menu-rel]'
					}));

					const groupBytes = (arr) => arr.length ? arr.join(' ').length : 0;
					const canDropInGroup = (group) => {
						const list = nextCfg[group] || [];
						if (list.indexOf(movedRel) >= 0) return true;
						const bytes = groupBytes(list);
						return ((bytes ? bytes + 1 : 0) + movedRel.length) <= C.simpleMenu.MAX_BYTES;
					};

					/* Re-splice movedRel inside nextCfg while preserving any uninstalled hidden entries */
					const syncNextCfgFromDom = () => {
						['common', 'system'].forEach((g) => {
							const idx = nextCfg[g].indexOf(movedRel);
							if (idx >= 0) nextCfg[g].splice(idx, 1);
						});
						const hostList = a.closest('.cb-nav-simple-list[data-menu-group]');
						const targetGroup = hostList ? hostList.dataset.menuGroup : a.dataset.menuGroup;
						const domRels = hostList
							? Array.from(hostList.querySelectorAll('.cb-nav-link[data-menu-rel]')).map((el) => el.dataset.menuRel)
							: [];
						const pos = domRels.indexOf(movedRel);
						const afterRel = pos >= 0 ? domRels[pos + 1] : null;
						const arr = nextCfg[targetGroup];
						const insertAt = afterRel ? arr.indexOf(afterRel) : -1;
						if (insertAt >= 0) arr.splice(insertAt, 0, movedRel);
						else arr.push(movedRel);
						a.dataset.menuGroup = targetGroup;
					};

					const beforeKey = C.simpleMenu.encodeAttr(baseCfg);
					startSortableDrag({
						item: a,
						pointerId: pointerId,
						startX: curX,
						startY: curY,
						scrollEl: nav,
						getContainers: () => containers,
						canDropInGroup: canDropInGroup,
						ghostClass: 'cb-drag-ghost-nav',
						onStart: () => nav.classList.add('cb-nav-reordering'),
						onMove: () => syncNextCfgFromDom(),
						onEnd: async (didMove, cancelled) => {
							nav.classList.remove('cb-nav-reordering');
							if (cancelled || !didMove) {
								if (cancelled) C.renderNav(model);
								return;
							}
							syncNextCfgFromDom();
							if (C.simpleMenu.encodeAttr(nextCfg) === beforeKey) return;
							simpleMenuNavSaving = true;
							try {
								await persistSimpleMenu(model, known, nextCfg);
								simpleMenuNavSaving = false;
								/* Prune any emptied group heading/list in-place so the drop settle animation finishes cleanly */
								nav.querySelectorAll('.cb-nav-simple-list[data-menu-group]').forEach((listEl) => {
									if (!listEl.querySelector('.cb-nav-link[data-menu-rel]')) {
										const prev = listEl.previousElementSibling;
										if (prev && prev.classList.contains('cb-nav-sect')) prev.remove();
										listEl.remove();
									}
								});
							}
							catch (err) {
								simpleMenuNavSaving = false;
								C.renderNav(model);
								showNavStatus(simpleMenuErrorText(err));
							}
						}
					});
				}, LONG_PRESS_MS);
			});
		});
	}

	C.setSimpleMenuAttr = function (attr) {
		C._simpleMenuAttr = String(attr || '');
		if (C._navModel && C._navModel.simpleMenuAttr !== undefined)
			C._navModel.simpleMenuAttr = C._simpleMenuAttr;
		const app = document.querySelector('.cb-app');
		if (app && app.dataset) {
			if (C._simpleMenuAttr) app.dataset.simpleMenu = C._simpleMenuAttr;
			else delete app.dataset.simpleMenu;
		}
		if (C._navModel) C.renderNav(C._navModel);
	};

	const navScrollBound = new WeakSet();
	let navRestoreToken = 0;
	const navModes = new WeakMap();
	const navScrollKey = (mode) => 'carbon.navScroll.' + mode;
	function saveNavScroll(nav) {
		const mode = navModes.get(nav);
		if (!mode || nav.style.display === 'none' || !(nav.scrollHeight > nav.clientHeight)) return;
		sessionStore.set(navScrollKey(mode), String(Math.round(nav.scrollTop || 0)));
	}
	function bindNavScroll(nav) {
		if (!nav || navScrollBound.has(nav)) return;
		navScrollBound.add(nav);
		nav.addEventListener('scroll', () => saveNavScroll(nav), { passive: true });
		nav.addEventListener('click', (e) => {
			if (e.target && typeof e.target.closest === 'function' && e.target.closest('a[href]'))
				saveNavScroll(nav);
		}, true);
	}

	C.renderNav = function (model) {
		const isNewModel = model !== C._navModel;
		C._navModel = model;
		if (isNewModel && model.simpleMenuAttr !== undefined)
			C._simpleMenuAttr = model.simpleMenuAttr;
		const nav = document.getElementById('topmenu');
		if (!nav) return;
		const navMode = (C.mode.get() === 'simple' || (simpleMenuDrawer && !simpleMenuDrawer.closed)) ? 'simple' : 'pro';
		bindNavScroll(nav);
		saveNavScroll(nav);
		navModes.set(nav, navMode);
		nav.innerHTML = '';
		hideFlyout(true);

		const active = model.activePath.join('/');
		const isActive = (p) => active === p || active.indexOf(p + '/') === 0;
		const known = buildKnownMap(model);

		const link = (title, iconName, href, on, extra) => {
			const attrs = Object.assign({ class: 'cb-nav-link' + (on ? ' active' : ''), href: href, 'aria-current': on ? 'page' : null }, extra || null);
			const a = h('a', attrs, [
				h('span', { class: 'cb-nav-ico', html: icon(iconName) }),
				h('span', { class: 'cb-nav-label', text: title })
			]);
			bindFlyout(a, title, null);
			return a;
		};

		if (navMode === 'simple') {
			const cfg = (simpleMenuDrawer && !simpleMenuDrawer.closed) ? simpleMenuDrawer.draft : savedSimpleMenu(model, known);
			const groups = [
				{ key: 'common', label: C.SIMPLE_MENU[0].group },
				{ key: 'system', label: C.SIMPLE_MENU[1].group }
			];
			const seenFull = Object.create(null);
			let renderedCount = 0;
			groups.forEach((g) => {
				const items = [];
				(cfg[g.key] || []).forEach((rel) => {
					const resolved = C.simpleMenu.resolvePath(rel, known, model.root);
					if (!resolved || seenFull[resolved.path]) return;
					seenFull[resolved.path] = true;
					items.push({
						rel: rel,
						title: resolved.builtin ? t(resolved.builtin.title) : menuDisplayTitle(resolved.node),
						icon: resolved.builtin ? resolved.builtin.icon : resolved.node.icon,
						path: resolved.path
					});
				});
				if (!items.length) return;
				renderedCount += items.length;
				nav.appendChild(h('div', { class: 'cb-nav-sect', text: t(g.label) }));
				const listEl = h('div', { class: 'cb-nav-simple-list', 'data-menu-group': g.key });
				items.forEach((x) => listEl.appendChild(link(x.title, x.icon, model.url(x.path), isActive(x.path), { 'data-menu-group': g.key, 'data-menu-rel': x.rel })));
				nav.appendChild(listEl);
			});

			if (!renderedCount)
				nav.appendChild(h('div', { class: 'cb-nav-empty', text: t('No configured pages are currently installed.') }));

			if (!(simpleMenuDrawer && !simpleMenuDrawer.closed) && renderedCount > 1)
				bindSidebarLongPressDrag(nav, model, known);

			const editBtn = h('button', { type: 'button', class: 'cb-nav-customize' }, [
				h('span', { class: 'cb-nav-customize-ico', html: icon('sliders') }),
				h('span', { class: 'cb-nav-label', text: t('Customize menu') })
			]);
			editBtn.addEventListener('click', () => C.openSimpleMenuCustomizer(editBtn));
			nav.appendChild(editBtn);

			if (store.get('carbon.hintDismissed', '0') !== '1') {
				const hintText = h('span', { class: 'cb-nav-hint-text' }, [t('Need more settings? Switch to') + ' ']);
				const a = h('a', { href: '#', text: t('Pro mode') });
				a.addEventListener('click', (e) => {
					e.preventDefault();
					const btn = document.querySelector('#cb-mode .cb-seg-btn:last-child');
					if (btn) btn.click();
				});
				hintText.appendChild(a);
				const closeBtn = h('button', {
					type: 'button',
					class: 'cb-nav-hint-close',
					'aria-label': t('Close'),
					title: t('Close'),
					html: icon('close')
				});
				const hint = h('div', { class: 'cb-nav-hint' }, [
					h('span', { class: 'cb-nav-hint-ico', html: icon('sliders') }),
					hintText,
					closeBtn
				]);
				closeBtn.addEventListener('click', (e) => {
					store.set('carbon.hintDismissed', '1');
					hint.remove();
					if (e.detail === 0 && editBtn && editBtn.isConnected) editBtn.focus();
				});
				nav.appendChild(hint);
			}
		}
		else {
			let openSet = {};
			try { openSet = JSON.parse(store.get('carbon.open', '{}')) || {}; } catch (e) { openSet = {}; }

			model.categories.forEach((cat) => {
				if (cat.name === 'logout') return;
				const catIcon = CATEGORY_ICON[cat.name] || pageIcon(cat.name);
				if (!cat.children.length) {
					nav.appendChild(link(menuDisplayTitle(cat), catIcon, cat.url, isActive(cat.path)));
					return;
				}
				const on = isActive(cat.path);
				const open = on || !!openSet[cat.name];
				const grp = h('div', { class: 'cb-nav-group' + (open ? ' open' : '') + (on ? ' active' : '') });
				const head = h('button', { type: 'button', class: 'cb-nav-head', 'aria-expanded': open ? 'true' : 'false', 'aria-haspopup': 'menu' }, [
					h('span', { class: 'cb-nav-ico', html: icon(catIcon) }),
					h('span', { class: 'cb-nav-label', text: menuDisplayTitle(cat) }),
					h('span', { class: 'cb-chev', html: icon('chevron') })
				]);
				const subs = cat.children.map((ch) => ({ title: menuDisplayTitle(ch), url: ch.url, icon: pageIcon(ch.name, cat.name), active: isActive(ch.path) }));

				head.addEventListener('click', (e) => {
					if (railActive()) {
						/* keyboard: move into the sub-menu; touch: toggle it; mouse: open the current/first page */
						if (e.detail === 0) showFlyout(head, menuDisplayTitle(cat), subs, true);
						else if (lastPointer !== 'mouse') {
							if (flyOpenFor(head)) hideFlyout(true);
							else showFlyout(head, menuDisplayTitle(cat), subs);
						}
						else if (subs.length) window.location.href = (subs.find((s) => s.active) || subs[0]).url;
						return;
					}
					const now = grp.classList.toggle('open');
					if (now) playNavEnter(grp);
					else grp.classList.remove('cb-nav-enter');
					head.setAttribute('aria-expanded', now ? 'true' : 'false');
					openSet[cat.name] = now;
					store.set('carbon.open', JSON.stringify(openSet));
				});
				bindFlyout(head, menuDisplayTitle(cat), subs);

				const inner = h('div', { class: 'cb-nav-sub' });
				subs.forEach((s) => {
					inner.appendChild(h('a', { class: 'cb-nav-item' + (s.active ? ' active' : ''), href: s.url, 'aria-current': s.active ? 'page' : null }, [
						h('span', { class: 'cb-sub-ico', html: icon(s.icon) }),
						h('span', { class: 'cb-nav-label', text: s.title })
					]));
				});
				grp.appendChild(head);
				grp.appendChild(h('div', { class: 'cb-nav-items' }, inner));
				nav.appendChild(grp);
			});
		}

		nav.style.display = '';
		const savedNavScroll = Number(sessionStore.get(navScrollKey(navMode), '0'));
		const restoreNavScroll = () => {
			if (nav.scrollHeight > nav.clientHeight) {
				nav.scrollTop = Number.isFinite(savedNavScroll) && savedNavScroll > 0
					? clamp(savedNavScroll, 0, nav.scrollHeight - nav.clientHeight)
					: 0;
			}
			else {
				nav.scrollTop = 0;
			}
			const cur = nav.querySelector('.cb-nav-item.active, .cb-nav-link.active');
			scrollIntoContainer(nav, cur);
			saveNavScroll(nav);
		};
		restoreNavScroll();
		/* Group tray/grid transitions (and late CSS) can still be settling
		   heights on first render, which clamps the restore and then lets
		   scrollIntoContainer drag it off the saved position. Re-apply the
		   captured position once layout settles, unless the user scrolled. */
		const appliedNavScroll = nav.scrollTop;
		const restoreToken = ++navRestoreToken;
		setTimeout(() => {
			if (restoreToken !== navRestoreToken) return;
			if (Math.abs((nav.scrollTop || 0) - appliedNavScroll) > 2) return;
			restoreNavScroll();
		}, 350);
	};

	/* ------------------------------------------------------------------
	 * Simple menu customizer drawer (reuses .cb-sheet glass drawer)
	 * ------------------------------------------------------------------ */
	const CAT_COLOR = {
		status: 'indigo', network: 'blue', system: 'purple', services: 'teal',
		vpn: 'green', docker: 'blue', nas: 'orange', statistics: 'pink', control: 'orange'
	};
	const menuColor = (rel) => COLORS[CAT_COLOR[String(rel || '').split('/')[0]] || 'blue'];

	C.openSimpleMenuCustomizer = function (opener) {
		const model = C._navModel;
		if (!model || simpleMenuDrawer || document.querySelector('.cb-sheet')) return;

		const openerInNav = !!(opener && opener.closest && opener.closest('#topmenu'));

		/* close mobile sidebar drawer before opening the bottom sheet */
		if (document.body.classList.contains('cb-nav-open') && typeof C._closeNavDrawer === 'function')
			C._closeNavDrawer();

		const M = C.simpleMenu;
		const appEl = document.querySelector('.cb-app');
		const known = buildKnownMap(model);
		const initialCfg = savedSimpleMenu(model, known);
		const initialKey = M.encodeAttr(initialCfg);
		const draft = M.clone(initialCfg);

		let viewMode = 'edit'; /* 'edit' | 'pick' */
		let pickGroup = 'common';
		let query = '';
		let saving = false;
		let activeDrag = null;

		/* Build searchable catalog of all installed pages (excluding logout) */
		const catalog = [];
		(model.categories || []).forEach((cat) => {
			if (cat.name === 'logout') return;
			const entries = cat.children && cat.children.length
				? cat.children.map((ch) => ({ rel: cat.name + '/' + ch.name, title: ch.title, icon: pageIcon(ch.name, cat.name) }))
				: [{ rel: cat.name, title: cat.title, icon: CATEGORY_ICON[cat.name] || pageIcon(cat.name) }];
			const items = entries.filter((e) => M.isValidPath(e.rel)).map((e) => {
				const builtin = M.builtinFor(e.rel);
				const displayTitle = builtin ? t(builtin.title) : e.title;
				const subTitle = (builtin && e.title && e.title !== displayTitle) ? e.title : '';
				return {
					rel: e.rel,
					title: displayTitle,
					rawTitle: e.title,
					subTitle: subTitle,
					icon: builtin ? builtin.icon : e.icon,
					color: menuColor(e.rel),
					searchText: [displayTitle, e.title, cat.title, e.rel].join(' ').toLowerCase()
				};
			});
			if (items.length) catalog.push({ name: cat.name, title: cat.title, items: items });
		});

		const samePath = (a, b) => {
			if (a === b) return true;
			const ba = M.builtinFor(a), bb = M.builtinFor(b);
			return !!(ba && bb && ba.paths === bb.paths);
		};
		const findInList = (list, rel) => list.findIndex((x) => samePath(x, rel));
		const isDirty = () => M.encodeAttr(draft) !== initialKey;

		const titleId = uid();
		const scrim = h('div', { class: 'cb-sheet-scrim cb-sheet-scrim-menu' });
		const backBtn = h('button', {
			type: 'button', class: 'cb-sheet-back',
			'aria-label': t('Back'), title: t('Back'), html: icon('chevleft'), hidden: true
		});
		const titleEl = h('h3', { id: titleId, text: t('Customize simple menu') });
		const closeBtn = h('button', { type: 'button', class: 'cb-sheet-close', 'aria-label': t('Close'), title: t('Close'), html: icon('close') });

		const searchInput = h('input', {
			type: 'search', class: 'cb-sheet-search-input',
			placeholder: t('Search pages or plugins…'),
			'aria-label': t('Search pages or plugins…'),
			autocomplete: 'off', spellcheck: 'false'
		});
		const searchClear = h('button', {
			type: 'button', class: 'cb-sheet-search-clear',
			'aria-label': t('Clear'), title: t('Clear'), html: icon('close'), hidden: true
		});
		const searchBar = h('div', { class: 'cb-sheet-search', hidden: true }, [
			h('div', { class: 'cb-sheet-search-box' }, [
				h('span', { class: 'cb-sheet-search-ico', html: icon('search') }),
				searchInput,
				searchClear
			])
		]);

		const body = h('div', { class: 'cb-sheet-body' });
		const statusEl = h('div', { class: 'cb-sheet-status', role: 'status', 'aria-live': 'polite' });
		const resetBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-reset', text: t('Restore default') });
		const cancelBtn = h('button', { type: 'button', class: 'cbi-button', text: t('Cancel') });
		const saveBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-save', text: t('Save') });

		const sheet = h('aside', { class: 'cb-sheet cb-sheet-menu', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, [
			h('div', { class: 'cb-sheet-head' }, [
				h('div', { class: 'cb-sheet-head-main' }, [backBtn, titleEl]),
				closeBtn
			]),
			searchBar,
			body,
			h('div', { class: 'cb-sheet-foot' }, [
				statusEl,
				h('div', { class: 'cb-sheet-actions' }, [resetBtn, h('div', { class: 'cb-sheet-actions-end' }, [cancelBtn, saveBtn])])
			])
		]);

		function describeSaved(rel) {
			const resolved = M.resolvePath(rel, known, model.root);
			if (resolved) {
				return {
					installed: true,
					title: resolved.builtin ? t(resolved.builtin.title) : menuDisplayTitle(resolved.node),
					sub: resolved.builtin ? '' : (resolved.node.catTitle || ''),
					icon: resolved.builtin ? resolved.builtin.icon : resolved.node.icon,
					color: menuColor(resolved.rel)
				};
			}
			const builtin = M.builtinFor(rel);
			const parts = rel.split('/');
			const fallbackIcon = builtin ? builtin.icon : (parts.length > 1 ? pageIcon(parts[1], parts[0]) : (CATEGORY_ICON[parts[0]] || pageIcon(parts[0])));
			return {
				installed: false,
				title: builtin ? t(builtin.title) : rel,
				sub: '',
				icon: fallbackIcon,
				color: COLORS.gray
			};
		}

		function syncControls() {
			const isPick = viewMode === 'pick';
			backBtn.hidden = !isPick;
			searchBar.hidden = !isPick;
			titleEl.textContent = isPick
				? (pickGroup === 'common' ? t('Add to Common') : t('Add to System'))
				: t('Customize simple menu');
			searchClear.hidden = !query;
			resetBtn.disabled = saving || M.isDefault(draft, known, model.root);
			saveBtn.disabled = saving;
			cancelBtn.disabled = saving;
			closeBtn.disabled = saving;
			backBtn.disabled = saving;
			searchInput.disabled = saving;
			searchClear.disabled = saving;
			if (saving) body.setAttribute('inert', '');
			else body.removeAttribute('inert');
		}

		const canAppendToGroup = (list, rel) => {
			const curBytes = list.length ? list.join(' ').length : 0;
			return M.count(draft) < M.MAX_ITEMS && ((curBytes ? curBytes + 1 : 0) + rel.length) <= M.MAX_BYTES;
		};
		const canMoveIntoGroup = (group, rel) => {
			const list = draft[group] || [];
			if (list.indexOf(rel) >= 0) return true;
			const curBytes = list.length ? list.join(' ').length : 0;
			return ((curBytes ? curBytes + 1 : 0) + rel.length) <= M.MAX_BYTES;
		};

		function captureEditFocus() {
			const ae = document.activeElement;
			if (!ae || !body.contains(ae)) return null;
			const row = ae.closest('[data-row-key]');
			const grp = ae.closest('[data-group]');
			const btnKind = ['cbi-button-remove', 'cb-sheet-add'].find((c) => ae.classList.contains(c)) || '';
			return { rowKey: row ? row.dataset.rowKey : '', group: grp ? grp.dataset.group : '', btnKind: btnKind };
		}

		function restoreEditFocus(info) {
			if (!info) return;
			let target = null;
			if (info.rowKey) {
				const row = Array.from(body.querySelectorAll('[data-row-key]')).find((el) => el.dataset.rowKey === info.rowKey);
				if (row) {
					const cand = info.btnKind ? row.querySelector('.' + info.btnKind) : null;
					if (cand && !cand.disabled) target = cand;
				}
			}
			if (!target && info.group) {
				const grp = body.querySelector('.cb-sheet-group[data-group="' + info.group + '"]');
				if (grp) {
					const add = grp.querySelector('.cb-sheet-add:not(:disabled)');
					const anyBtn = grp.querySelector('button:not(:disabled)');
					target = add || anyBtn;
				}
			}
			(target || closeBtn).focus({ preventScroll: true });
		}

		function syncDrawerCounts() {
			['common', 'system'].forEach((g) => {
				const grp = body.querySelector('.cb-sheet-group[data-group="' + g + '"]');
				if (!grp) return;
				const cnt = grp.querySelector('.cb-sheet-group-head .cb-sheet-count');
				if (cnt) cnt.textContent = String(draft[g].length);
				const empty = grp.querySelector('.cb-sheet-empty');
				if (empty) empty.hidden = draft[g].length > 0;
			});
			resetBtn.disabled = saving || M.isDefault(draft, known, model.root);
		}

		function bindRowDrag(row, rel) {
			row.addEventListener('pointerdown', (e) => {
				if (saving || activeDrag) return;
				if (e.button !== 0 && e.pointerType === 'mouse') return;
				if (e.target.closest('button, a, input')) return;
				if (e.pointerType !== 'mouse' && !e.target.closest('.cb-drag-handle')) return;
				if (e.pointerType === 'mouse') e.preventDefault();

				const pointerId = e.pointerId;
				const startX = e.clientX, startY = e.clientY;
				const THRESHOLD = 4;

				const stopWait = () => {
					window.removeEventListener('pointermove', onWaitMove, true);
					window.removeEventListener('pointerup', onWaitUp, true);
					window.removeEventListener('pointercancel', onWaitUp, true);
				};
				const onWaitMove = (ev) => {
					if (ev.pointerId !== pointerId) return;
					if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < THRESHOLD) return;
					stopWait();

					const snapshot = M.clone(draft);
					const containers = Array.from(body.querySelectorAll('.cb-sheet-items[data-group]')).map((el) => ({
						group: el.dataset.group,
						el: el,
						itemSel: '.cb-sheet-row[data-rel]'
					}));

					const syncDraftFromDom = () => {
						containers.forEach((c) => {
							draft[c.group] = Array.from(c.el.querySelectorAll('.cb-sheet-row[data-rel]')).map((el) => {
								el.dataset.rowKey = c.group + ':' + el.dataset.rel;
								return el.dataset.rel;
							});
						});
						statusEl.textContent = '';
						syncDrawerCounts();
						C.renderNav(model);
					};

					activeDrag = startSortableDrag({
						item: row,
						pointerId: pointerId,
						grabX: startX,
						grabY: startY,
						startX: ev.clientX,
						startY: ev.clientY,
						scrollEl: body,
						getContainers: () => containers,
						canDropInGroup: (group) => canMoveIntoGroup(group, rel),
						ghostClass: 'cb-drag-ghost-row',
						onStart: () => body.classList.add('cb-sheet-dragging'),
						onMove: () => syncDraftFromDom(),
						onFinish: () => { activeDrag = null; },
						onEnd: (didMove, cancelled) => {
							activeDrag = null;
							body.classList.remove('cb-sheet-dragging');
							if (cancelled) {
								draft.common = snapshot.common;
								draft.system = snapshot.system;
								applyDraft(false);
								return;
							}
							if (didMove) syncDraftFromDom();
						}
					});
				};
				const onWaitUp = (ev) => {
					if (ev.pointerId !== pointerId) return;
					stopWait();
				};

				window.addEventListener('pointermove', onWaitMove, true);
				window.addEventListener('pointerup', onWaitUp, true);
				window.addEventListener('pointercancel', onWaitUp, true);
			});
		}

		function paintEdit(animate) {
			const scrollTop = body.scrollTop;
			const focusInfo = captureEditFocus();
			const doAnim = !!(animate && canWaapi() && !reducedMotion());
			const prevRows = new Map();
			if (doAnim) {
				const br = body.getBoundingClientRect();
				body.querySelectorAll('[data-row-key]').forEach((el) => {
					prevRows.set(el.dataset.rowKey, el.getBoundingClientRect().top - br.top + scrollTop);
				});
			}

			body.innerHTML = '';
			const total = M.count(draft);
			const onlyOne = total <= 1;
			const atMax = total >= M.MAX_ITEMS;

			[
				{ key: 'common', label: C.SIMPLE_MENU[0].group },
				{ key: 'system', label: C.SIMPLE_MENU[1].group }
			].forEach((g) => {
				const list = draft[g.key];
				const itemNodes = [];
				list.forEach((rel, idx) => {
					const info = describeSaved(rel);
					const rm = h('button', {
						type: 'button', class: 'cbi-button cbi-button-remove cb-sheet-ico-btn',
						title: t('Remove'), 'aria-label': t('Remove'), html: icon('close')
					});
					rm.disabled = onlyOne;
					rm.addEventListener('click', () => {
						if (M.count(draft) <= 1) { statusEl.textContent = t('Keep at least one menu item.'); return; }
						['common', 'system'].forEach((gk) => {
							const i = draft[gk].indexOf(rel);
							if (i >= 0) draft[gk].splice(i, 1);
						});
						statusEl.textContent = M.count(draft) <= 1 ? t('Keep at least one menu item.') : '';
						applyDraft(true);
					});
					const textKids = [h('span', { class: 'cb-sheet-name', text: info.title })];
					if (!info.installed)
						textKids.push(h('span', { class: 'cb-sheet-tag', text: t('Not installed') }));
					else if (info.sub)
						textKids.push(h('span', { class: 'cb-sheet-sub', text: info.sub }));

					const row = h('div', {
						class: 'cb-sheet-row cb-sheet-row-drag' + (info.installed ? '' : ' is-off'),
						'data-row-key': g.key + ':' + rel,
						'data-rel': rel
					}, [
						h('span', { class: 'cb-drag-handle', 'aria-hidden': 'true', html: icon('grip') }),
						h('span', { class: 'cb-ico', style: '--c:' + info.color, html: icon(info.icon) }),
						h('div', { class: 'cb-sheet-text' }, textKids),
						h('div', { class: 'cb-sheet-ctrl' }, [rm])
					]);
					bindRowDrag(row, rel);
					itemNodes.push(row);
				});

				const itemsWrap = h('div', { class: 'cb-sheet-items', 'data-group': g.key }, itemNodes);
				const emptyEl = h('div', { class: 'cb-sheet-empty', text: t('No items in this group.'), hidden: list.length > 0 });

				const addBtn = h('button', {
					type: 'button', class: 'cbi-button cbi-button-add cb-sheet-add',
					html: icon('plus') + '<span>' + esc(t('Add page')) + '</span>'
				});
				addBtn.disabled = atMax;
				addBtn.addEventListener('click', () => {
					if (M.count(draft) >= M.MAX_ITEMS) { statusEl.textContent = t('Maximum %d menu items.', M.MAX_ITEMS); return; }
					pickGroup = g.key;
					viewMode = 'pick';
					query = '';
					searchInput.value = '';
					statusEl.textContent = '';
					paintSheet(false);
					body.scrollTop = 0;
					searchInput.focus({ preventScroll: true });
				});
				const addRow = h('div', { class: 'cb-sheet-add-row', 'data-row-key': g.key + ':add' }, [
					addBtn,
					h('span', { class: 'cb-sheet-count', text: total + ' / ' + M.MAX_ITEMS })
				]);

				body.appendChild(h('div', { class: 'cb-sheet-group', 'data-group': g.key }, [
					h('div', { class: 'cb-sheet-group-head' }, [
						h('span', { class: 'cb-sheet-group-title', text: t(g.label) }),
						h('span', { class: 'cb-sheet-count', text: String(list.length) })
					]),
					h('div', { class: 'cb-sheet-list' }, [emptyEl, itemsWrap, addRow])
				]));
			});

			syncControls();
			body.scrollTop = scrollTop;
			restoreEditFocus(focusInfo);

			if (doAnim && prevRows.size) {
				const br = body.getBoundingClientRect();
				body.querySelectorAll('[data-row-key]').forEach((el) => {
					const prevTop = prevRows.get(el.dataset.rowKey);
					if (prevTop == null) return;
					const dy = prevTop - (el.getBoundingClientRect().top - br.top + body.scrollTop);
					if (Math.abs(dy) > 2 && Math.abs(dy) < 360) {
						el.animate([
							{ transform: 'translate3d(0,' + dy + 'px,0)' },
							{ transform: 'translate3d(0,0,0)' }
						], { duration: 220, easing: EASE_OUT });
					}
				});
			}
		}

		function paintPicker() {
			const scrollTop = body.scrollTop;
			const focusedPath = (document.activeElement && body.contains(document.activeElement) && document.activeElement.dataset)
				? document.activeElement.dataset.path : '';
			body.innerHTML = '';
			const q = query.trim().toLowerCase();
			const otherGroup = pickGroup === 'common' ? 'system' : 'common';
			const targetList = draft[pickGroup];
			const otherList = draft[otherGroup];
			const total = M.count(draft);
			const onlyOne = total <= 1;
			let shown = 0;

			catalog.forEach((cat) => {
				const matches = q ? cat.items.filter((it) => it.searchText.indexOf(q) >= 0) : cat.items;
				if (!matches.length) return;
				shown += matches.length;
				const rows = matches.map((it) => {
					const inTarget = findInList(targetList, it.rel);
					const inOther = inTarget < 0 ? findInList(otherList, it.rel) : -1;
					const cls = 'cb-picker-item' + (inTarget >= 0 ? ' is-added' : (inOther >= 0 ? ' is-other' : ''));
					const badge = inTarget >= 0
						? h('span', { class: 'cb-picker-badge ok' }, [h('span', { class: 'cb-picker-badge-ico', html: icon('check') }), t('Added')])
						: (inOther >= 0
							? h('span', { class: 'cb-picker-badge muted', text: otherGroup === 'common' ? t('In Common') : t('In System') })
							: h('span', { class: 'cb-picker-plus', html: icon('plus') }));
					const textKids = [h('span', { class: 'cb-sheet-name', text: it.title })];
					if (it.subTitle) textKids.push(h('span', { class: 'cb-sheet-sub', text: it.subTitle }));
					const btn = h('button', {
						type: 'button', class: cls, 'data-path': it.rel,
						'aria-pressed': inTarget >= 0 ? 'true' : (inOther >= 0 ? null : 'false')
					}, [
						h('span', { class: 'cb-ico', style: '--c:' + (inOther >= 0 ? COLORS.gray : it.color), html: icon(it.icon) }),
						h('div', { class: 'cb-sheet-text' }, textKids),
						badge
					]);
					if (inOther >= 0) {
						btn.disabled = true;
					}
					else if (inTarget >= 0) {
						btn.disabled = onlyOne;
						btn.addEventListener('click', () => {
							if (M.count(draft) <= 1) { statusEl.textContent = t('Keep at least one menu item.'); return; }
							const idx = findInList(targetList, it.rel);
							if (idx >= 0) targetList.splice(idx, 1);
							statusEl.textContent = M.count(draft) <= 1 ? t('Keep at least one menu item.') : '';
							applyDraft(false);
						});
					}
					else {
						const canAdd = canAppendToGroup(targetList, it.rel);
						btn.disabled = !canAdd;
						btn.addEventListener('click', () => {
							if (!canAppendToGroup(targetList, it.rel)) {
								statusEl.textContent = t('Maximum %d menu items.', M.MAX_ITEMS);
								return;
							}
							targetList.push(it.rel);
							statusEl.textContent = M.count(draft) >= M.MAX_ITEMS ? t('Maximum %d menu items.', M.MAX_ITEMS) : '';
							applyDraft(false);
						});
					}
					return btn;
				});

				body.appendChild(h('div', { class: 'cb-sheet-group' }, [
					h('div', { class: 'cb-sheet-group-head' }, [
						h('span', { class: 'cb-sheet-group-title', text: cat.title }),
						h('span', { class: 'cb-sheet-count', text: String(matches.length) })
					]),
					h('div', { class: 'cb-sheet-list' }, rows)
				]));
			});

			if (!shown)
				body.appendChild(h('div', { class: 'cb-sheet-empty cb-sheet-empty-card', text: t('No matching pages.') }));

			syncControls();
			body.scrollTop = scrollTop;
			if (focusedPath) {
				const nextBtn = Array.from(body.querySelectorAll('.cb-picker-item')).find((el) => el.dataset.path === focusedPath && !el.disabled);
				(nextBtn || searchInput).focus({ preventScroll: true });
			}
		}

		function paintSheet(animate) {
			if (viewMode === 'pick') paintPicker();
			else paintEdit(animate);
		}

		function applyDraft(animate) {
			C.renderNav(model);
			paintSheet(animate);
		}

		function exitPicker() {
			viewMode = 'edit';
			statusEl.textContent = '';
			paintSheet(false);
			const addBtn = body.querySelector('.cb-sheet-group[data-group="' + pickGroup + '"] .cb-sheet-add:not(:disabled)');
			(addBtn || closeBtn).focus({ preventScroll: true });
		}

		function close(commit) {
			if (!simpleMenuDrawer) return;
			if (activeDrag) { activeDrag.cancel(); activeDrag = null; }
			simpleMenuDrawer.closed = true;
			document.removeEventListener('keydown', onKey);
			scrim.remove();
			sheet.remove();
			document.body.classList.remove('cb-sheet-open');
			if (appEl) appEl.removeAttribute('inert');
			simpleMenuDrawer = null;
			C.renderNav(model);
			const target = openerInNav ? document.querySelector('#topmenu .cb-nav-customize') : opener;
			const burger = document.getElementById('cb-burger');
			if (target && target.offsetParent !== null && !target.closest('[inert]'))
				target.focus({ preventScroll: true });
			else if (burger && burger.offsetParent !== null)
				burger.focus({ preventScroll: true });
			void commit;
		}

		async function doSave() {
			if (saving) return;
			saving = true;
			statusEl.textContent = t('Saving…');
			syncControls();
			try {
				await persistSimpleMenu(model, known, draft);
				saving = false;
				close(true);
			}
			catch (err) {
				saving = false;
				statusEl.textContent = simpleMenuErrorText(err);
				syncControls();
			}
		}

		const onKey = (e) => {
			if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || saving || activeDrag) return;
			e.preventDefault();
			if (viewMode === 'pick') exitPicker();
			else close(false);
		};

		backBtn.addEventListener('click', () => { if (!saving) exitPicker(); });
		searchInput.addEventListener('input', () => {
			query = searchInput.value;
			searchClear.hidden = !query;
			paintPicker();
		});
		searchClear.addEventListener('click', () => {
			if (saving) return;
			query = '';
			searchInput.value = '';
			searchClear.hidden = true;
			paintPicker();
			searchInput.focus({ preventScroll: true });
		});
		resetBtn.addEventListener('click', () => {
			if (saving) return;
			const next = M.defaultConfig(known, model.root);
			draft.common = next.common;
			draft.system = next.system;
			viewMode = 'edit';
			statusEl.textContent = '';
			applyDraft(true);
		});
		cancelBtn.addEventListener('click', () => { if (!saving) close(false); });
		closeBtn.addEventListener('click', () => { if (!saving) close(false); });
		scrim.addEventListener('click', () => { if (!saving && !isDirty()) close(false); });
		saveBtn.addEventListener('click', doSave);

		simpleMenuDrawer = { draft: draft, closed: false };
		C.renderNav(model);
		paintSheet(false);
		document.body.appendChild(scrim);
		document.body.appendChild(sheet);
		document.body.classList.add('cb-sheet-open');
		if (appEl) appEl.setAttribute('inert', '');
		document.addEventListener('keydown', onKey);
		requestAnimationFrame(() => {
			if (!simpleMenuDrawer || simpleMenuDrawer.closed) return;
			scrim.classList.add('show');
			sheet.classList.add('show');
			closeBtn.focus({ preventScroll: true });
		});
	};

	/* ---- Prism panel settings drawer (shared) ----
	 * Entry is the standalone gear after the refresh indicator
	 * (the theme settings page carries no panel row any more).
	 * Module switches + order persist browser-locally under the same key
	 * dashboard.js applies; onChange lets the dashboard repaint live. */
	C.panelLayout = (function () {
		const KEY = 'prism.dashboard.modules.v1';
		const modules = () => [
			['hero', t('Router overview')],
			['weather', t('Weather')],
			['almanac', t('Solar terms & Chinese almanac')],
			['holiday', t('Public holidays & adjusted workdays')],
			['internet', t('Internet information')],
			['topology', t('Network topology') + ' (LAN / Wi-Fi)'],
			['traffic', t('Live Traffic') + ' (WAN / LAN)'],
			['resources', t('System resources')],
			['apps', t('Application traffic (DPI)')],
			['clients', t('Clients')],
			['ports', t('Physical interfaces') + ' / USB']
		];
		/* second-level items inside a module: System resources expands
		 * in the drawer so its rings / memory bar / kv rows can be
		 * switched and reordered like the modules themselves */
		const subitems = (key) => key === 'resources' ? [
			['cpu-ring', t('CPU ring')],
			['mem-ring', t('Memory ring')],
			['disk-ring', t('Storage ring')],
			['mem-bar', t('Memory bar')],
			['load', t('Load average')],
			['uptime', t('Uptime')],
			['swap', t('Swap')],
			['connections', t('Connections')],
			['temperature', t('Temperature')]
		] : null;
		const defaultItems = (key) => (subitems(key) || [])
			.map(m => ({ key: m[0], on: true }));
		const normalizeItems = (key, raw) => {
			const defs = subitems(key);
			if (!defs) return null;
			if (!Array.isArray(raw)) return defaultItems(key);
			const known = {}, seen = {}, out = [];
			defs.forEach(m => { known[m[0]] = true; });
			raw.forEach(m => {
				if (m && known[m.key] && !seen[m.key]) {
					seen[m.key] = true;
					out.push({ key: m.key, on: m.on !== false });
				}
			});
			defs.forEach((m, idx) => { if (!seen[m[0]]) out.splice(Math.min(idx, out.length), 0, { key: m[0], on: true }); });
			return out.some(m => m.on) ? out : defaultItems(key);
		};
		const entry = (key, on, items) => {
			const out = { key: key, on: on };
			const normalized = normalizeItems(key, items);
			if (normalized) out.items = normalized;
			return out;
		};
		const defaults = () => modules().map(m => entry(m[0], true, null));
		const load = () => {
			try {
				const parsed = JSON.parse(window.localStorage.getItem(KEY) || 'null');
				if (!Array.isArray(parsed)) return defaults();
				const known = {}, seen = {}, out = [];
				modules().forEach(m => { known[m[0]] = true; });
				parsed.forEach(m => {
					if (m && known[m.key] && !seen[m.key]) {
						seen[m.key] = true;
						out.push(entry(m.key, m.on !== false, m.items));
					}
				});
				modules().forEach((m, idx) => {
					if (seen[m[0]]) return;
					const anchor = m[0] === 'almanac' ? 'weather' : m[0] === 'holiday' ? 'almanac' : null;
					const at = anchor ? out.map(e => e.key).indexOf(anchor) : -1;
					out.splice(at >= 0 ? at + 1 : Math.min(idx, out.length), 0, entry(m[0], true, null));
				});
				return out.some(m => m.on) ? out : defaults();
			}
			catch (e) { return defaults(); }
		};
		return {
			KEY: KEY, modules: modules, subitems: subitems,
			defaults: defaults, load: load,
			isDefault: (layout) => JSON.stringify(layout) === JSON.stringify(defaults()),
			save: (layout) => { try { window.localStorage.setItem(KEY, JSON.stringify(layout)); } catch (e) { /* private mode */ } },
			reset: () => { try { window.localStorage.removeItem(KEY); } catch (e) { /* ignore */ } }
		};
	})();

	/* LuCI-style E() for the drawer code shared with the settings view */
	const panelE = (tag, attrs, children) => {
		const el = document.createElement(tag);
		if (attrs) Object.keys(attrs).forEach((k) => {
			const v = attrs[k];
			if (v == null || v === false) return;
			if (k === 'class') el.className = v;
			else if (typeof v === 'function') el.addEventListener(k, v);
			else el.setAttribute(k, v === true ? '' : v);
		});
		(children == null ? [] : Array.isArray(children) ? children : [children]).forEach((c) => {
			if (c == null || c === false) return;
			el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
		});
		return el;
	};

	let panelDrawer = null;
	C.openPanelSettings = function (opener, opts) {
		opts = opts || {};
		const canWrite = () => typeof opts.writable === 'function' ? !!opts.writable() : opts.writable !== false;
		const clone = (v) => JSON.parse(JSON.stringify(v));
		const notify = () => { if (typeof opts.onChange === 'function') opts.onChange(clone(layout)); };
		let layout = C.panelLayout.load();
		const MODULES = C.panelLayout.modules();
		const isDefault = () => C.panelLayout.isDefault(layout);
		const save = () => { C.panelLayout.save(layout); notify(); };
		/* second-level sub-items start expanded so they can be
		 * dragged right away; the chevron collapses them */
		const expanded = { resources: true };
		if (panelDrawer || document.querySelector('.cb-sheet')) return;
		if (document.body.classList.contains('cb-nav-open') &&
			typeof C._closeNavDrawer === 'function')
			C._closeNavDrawer();

		const titleId = 'cb-dashmod-title';
		const drawerState = panelE('div', { 'class': 'cb-sheet-status', 'role': 'status', 'aria-live': 'polite' });
		const count = panelE('span', { 'class': 'cb-sheet-count' });
		const list = panelE('div', { 'class': 'cb-dashmod-list' });
		const closeButton = panelE('button', {
			'type': 'button', 'class': 'cb-sheet-close',
			'aria-label': t('Close'), 'title': t('Close'), 'click': () => close()
		}, ['×']);
		const resetButton = panelE('button', {
			'type': 'button', 'class': 'cbi-button cbi-button-reset',
			'click': () => {
				layout = C.panelLayout.defaults();
				C.panelLayout.reset();
				notify();
				paint();
				drawerState.textContent = t('Default dashboard layout restored.');
			}
		}, t('Restore default'));
		const doneButton = panelE('button', {
			'type': 'button', 'class': 'cbi-button cbi-button-save', 'click': () => close()
		}, t('Close'));
		const scrim = panelE('div', { 'class': 'cb-sheet-scrim', 'click': () => close() });
		const sheet = panelE('aside', {
			'class': 'cb-sheet cb-dashmod-sheet', 'role': 'dialog',
			'aria-modal': 'true', 'aria-labelledby': titleId
		}, [
			panelE('div', { 'class': 'cb-sheet-head' }, [
				panelE('h3', { 'id': titleId }, [t('Prism panel settings')]),
				closeButton
			]),
			panelE('div', { 'class': 'cb-sheet-body' }, [
				panelE('div', { 'class': 'cb-sheet-group' }, [
					panelE('div', { 'class': 'cb-sheet-group-head' }, [
						panelE('span', { 'class': 'cb-sheet-group-title' }, [t('Prism dashboard modules')]),
						count
					]),
					list
				])
			]),
			panelE('div', { 'class': 'cb-sheet-foot' }, [
				drawerState,
				panelE('div', { 'class': 'cb-sheet-actions' }, [
					resetButton,
					panelE('div', { 'class': 'cb-sheet-actions-end' }, [doneButton])
				])
			])
		]);
		const appEl = document.querySelector('.cb-app');
		let closing = false;

		/* One switchable, draggable row — used for top-level modules
		 * and for second-level sub-items alike. cfg carries the array
		 * the row belongs to, its container and how to read the new
		 * order back out of the DOM after a drag. */
		function buildRow(cfg) {
			const item = cfg.item;
			const input = panelE('input', {
				'type': 'checkbox', 'aria-label': cfg.label,
				'change': () => {
					if (!input.checked && cfg.onCount() <= 1) {
						input.checked = true;
						drawerState.textContent = cfg.minMessage;
						return;
					}
					item.on = input.checked;
					save();
					drawerState.textContent = t('Saved.');
					paint(cfg.focusKey, 'switch');
				}
			});
			input.checked = item.on;
			input.disabled = !canWrite();
			/* drag handle (no up/down arrows) marks the row as movable;
			 * the whole row long-presses into the shared sortable
			 * engine, arrow keys on the focused handle reorder too */
			const handle = panelE('button', {
				'type': 'button', 'class': 'cb-drag-handle cb-dashmod-handle',
				'aria-label': t('Drag to reorder') + ': ' + cfg.label,
				'title': t('Drag to reorder'),
				'keydown': (e) => {
					const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
					if (!dir) return;
					e.preventDefault();
					const items = cfg.getItems();
					const from = items.findIndex(x => x.key === item.key);
					const j = from + dir;
					if (from < 0 || j < 0 || j >= items.length) return;
					[items[from], items[j]] = [items[j], items[from]];
					cfg.setItems(items);
					save();
					drawerState.textContent = t('Saved.');
					paint(cfg.focusKey, 'handle');
				}
			});
			handle.innerHTML = icon('grip');
			handle.disabled = !canWrite();
			const rowEl = panelE('div', {
				'class': 'cb-dashmod-row' + (cfg.sub ? ' cb-dashmod-subrow' : '') + (item.on ? '' : ' is-off'),
				'data-focus': cfg.focusKey
			}, [
				handle,
				panelE('span', { 'class': 'cb-dashmod-name' }, cfg.label),
				cfg.extra || null,
				panelE('span', { 'class': 'cbi-checkbox' }, [input])
			]);
			rowEl.setAttribute(cfg.dataAttr, item.key);
			/* whole-row pickup: long-press anywhere on the row (not
			 * just the handle) lifts it into the shared sortable
			 * engine; the switch and the expand chevron keep their
			 * own tap. Mouse may also drag straight away; touch must
			 * hold still first so the drawer still scrolls on a swipe. */
			rowEl.addEventListener('contextmenu', (e) => e.preventDefault());
			rowEl.addEventListener('pointerdown', (e) => {
				if (!canWrite() || e.isPrimary === false) return;
				if (e.button !== 0 && e.pointerType === 'mouse') return;
				if (e.target.closest && e.target.closest('.cbi-checkbox, input, .cb-dashmod-expand')) return;

				if (document.body.classList.contains('cb-dragging')) return;
				const onHandle = !!(e.target.closest && e.target.closest('.cb-dashmod-handle'));
				const pointerId = e.pointerId;
				const startX = e.clientX, startY = e.clientY;
				let lastX = startX, lastY = startY, activated = false, timer = 0;
				const snapshot = clone(layout);
				const syncFromDom = () => {
					const order = Array.from(cfg.containerEl().querySelectorAll(cfg.itemSel))
						.map(el => el.getAttribute(cfg.dataAttr));
					const items = cfg.getItems();
					cfg.setItems(order.map(k => items.find(x => x.key === k)).filter(Boolean));
				};
				const stopWait = () => {
					clearTimeout(timer);
					rowEl.classList.remove('is-pressing');
					window.removeEventListener('pointermove', onWaitMove, true);
					window.removeEventListener('pointerup', stopWait, true);
					window.removeEventListener('pointercancel', stopWait, true);
				};
				const activate = () => {
					if (activated) return;
					activated = true;
					stopWait();
					if (navigator.vibrate) { try { navigator.vibrate(10); } catch (err) { /* ignore */ } }
					/* once lifted, keep the drawer from scrolling under the drag */
					const blockScroll = (ev) => ev.preventDefault();
					document.addEventListener('touchmove', blockScroll, { passive: false });
					startSortableDrag({
						item: cfg.dragEl(),
						pointerId: pointerId,
						grabX: startX, grabY: startY,
						startX: lastX, startY: lastY,
						scrollEl: sheet.querySelector('.cb-sheet-body'),
						getContainers: () => [{ group: cfg.group, el: cfg.containerEl(), itemSel: cfg.itemSel }],
						ghostClass: 'cb-drag-ghost-row',
						onMove: () => syncFromDom(),
						onEnd: (didMove, cancelled) => {
							document.removeEventListener('touchmove', blockScroll);
							if (cancelled) { layout = snapshot; paint(cfg.focusKey, 'handle'); return; }
							if (didMove) {
								syncFromDom();
								save();
								drawerState.textContent = t('Saved.');
								paint(cfg.focusKey, 'handle');
							}
						}
					});
				};
				const onWaitMove = (ev) => {
					if (ev.pointerId !== pointerId) return;
					lastX = ev.clientX; lastY = ev.clientY;
					const dist = Math.hypot(lastX - startX, lastY - startY);
					if (onHandle || ev.pointerType === 'mouse') {
						if (dist >= 4) activate();
					} else if (dist > 10) {
						stopWait(); /* a swipe: let the drawer scroll */
					}
				};
				if (onHandle) e.preventDefault();
				rowEl.classList.add('is-pressing');
				timer = setTimeout(activate, 350);
				window.addEventListener('pointermove', onWaitMove, true);
				window.addEventListener('pointerup', stopWait, true);
				window.addEventListener('pointercancel', stopWait, true);
			});
			return rowEl;
		}

		function paint(focusKey, focusKind) {
			const labelOf = {};
			MODULES.forEach(m => { labelOf[m[0]] = m[1]; });
			const onCount = layout.filter(m => m.on).length;
			count.textContent = onCount + ' / ' + layout.length;
			const rows = layout.map((m) => {
				const wrapper = panelE('div', {
					'class': 'cb-dashmod-item', 'data-module': m.key
				});
				let extra = null;
				if (m.items) {
					const subOn = m.items.filter(x => x.on).length;
					const chev = panelE('span', { 'class': 'cb-dashmod-expand-chev' });
					chev.innerHTML = icon('chevron');
					extra = panelE('button', {
						'type': 'button',
						'class': 'cb-dashmod-expand' + (expanded[m.key] ? ' is-open' : ''),
						'aria-expanded': expanded[m.key] ? 'true' : 'false',
						'aria-label': (expanded[m.key] ? t('Collapse sub-items') : t('Expand sub-items')) + ': ' + labelOf[m.key],
						'title': expanded[m.key] ? t('Collapse sub-items') : t('Expand sub-items'),
						'click': () => {
							expanded[m.key] = !expanded[m.key];
							paint(m.key, 'expand');
						}
					}, [
						panelE('span', { 'class': 'cb-dashmod-expand-count' },
							subOn + ' / ' + m.items.length),
						chev
					]);
				}
				const rowEl = buildRow({
					item: m, label: labelOf[m.key], focusKey: m.key, extra: extra,
					group: 'modules', itemSel: '.cb-dashmod-item', dataAttr: 'data-module',
					getItems: () => layout, setItems: (a) => { layout = a; },
					containerEl: () => list, dragEl: () => wrapper,
					onCount: () => layout.filter(x => x.on).length,
					minMessage: t('Keep at least one panel visible.')
				});
				wrapper.appendChild(rowEl);
				if (m.items && expanded[m.key]) {
					const subLabelOf = {};
					(C.panelLayout.subitems(m.key) || []).forEach(s => { subLabelOf[s[0]] = s[1]; });
					const sublist = panelE('div', { 'class': 'cb-dashmod-sublist' });
					m.items.forEach((it) => {
						sublist.appendChild(buildRow({
							item: it, label: subLabelOf[it.key] || it.key,
							focusKey: m.key + ':' + it.key, sub: true,
							group: 'subitems-' + m.key, itemSel: '.cb-dashmod-subrow',
							dataAttr: 'data-subitem',
							getItems: () => m.items, setItems: (a) => { m.items = a; },
							containerEl: () => sublist,
							dragEl: () => sublist.querySelector('[data-subitem="' + it.key + '"]'),
							onCount: () => m.items.filter(x => x.on).length,
							minMessage: t('Keep at least one sub-item visible.')
						}));
					});
					wrapper.appendChild(sublist);
				}
				return wrapper;
			});
			if (typeof list.replaceChildren === 'function') list.replaceChildren(...rows);
			else list.children = rows;
			resetButton.disabled = isDefault() || !canWrite();
			/* repainting drops the focused control; put focus back on its twin */
			if (focusKey) {
				const rowEl = list.querySelector('[data-focus="' + focusKey + '"]');
				const target = rowEl && (focusKind === 'switch'
					? rowEl.querySelector('input[type="checkbox"]')
					: focusKind === 'expand'
						? rowEl.querySelector('.cb-dashmod-expand')
						: rowEl.querySelector('.cb-dashmod-handle'));
				if (target && !target.disabled) target.focus({ preventScroll: true });
				else if (target) closeButton.focus({ preventScroll: true });
			}
		}

		function onKey(e) {
			if (e.isComposing || e.keyCode === 229) return;
			if (e.key === 'Escape') { e.preventDefault(); close(); return; }
			if (e.key !== 'Tab') return;
			const focusables = Array.from(sheet.querySelectorAll('button:not(:disabled), input:not(:disabled)'));
			if (!focusables.length) return;
			const first = focusables[0], last = focusables[focusables.length - 1];
			if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
			else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
		}

		function close() {
			if (!panelDrawer || closing) return;
			closing = true;
			document.removeEventListener('keydown', onKey);
			scrim.classList.remove('show');
			sheet.classList.remove('show');
			document.body.classList.remove('cb-sheet-open');
			if (appEl) appEl.removeAttribute('inert');
			window.setTimeout(() => { scrim.remove(); sheet.remove(); }, 280);
			panelDrawer = null;
			if (opener && opener.offsetParent !== null) opener.focus({ preventScroll: true });
		}

		panelDrawer = { close };
		try { paint(); } catch (e) { panelDrawer = null; throw e; }
		document.body.appendChild(scrim);
		document.body.appendChild(sheet);
		document.body.classList.add('cb-sheet-open');
		if (appEl) appEl.setAttribute('inert', '');
		document.addEventListener('keydown', onKey);
		window.requestAnimationFrame(() => {
			if (closing) return;
			scrim.classList.add('show');
			sheet.classList.add('show');
			closeButton.focus({ preventScroll: true });
		});
	};
	/* Toolbar title: "Network › Wireless" */
	C.setTitle = function (parts) {
		const el = document.getElementById('cb-title');
		if (!el) return;
		parts = (parts || []).filter(Boolean);
		if (!parts.length) return;
		/* keep the source nodes so an in-place language switch can
		 * recompute the breadcrumb from English source titles */
		C._titleParts = parts;
		el.innerHTML = '';
		const capsule = h('span', { class: 'cb-crumb-capsule' });
		parts.forEach((p, i) => {
			if (i) capsule.appendChild(h('span', { class: 'cb-crumb-sep', html: icon('chevron') }));
			capsule.appendChild(h('span', { class: i < parts.length - 1 ? 'cb-crumb' : 'cb-crumb-current', text: menuDisplayTitle(p) }));
		});
		el.appendChild(capsule);
	};

	/* ------------------------------------------------------------------
	 * Charts
	 * ------------------------------------------------------------------ */
	const SVGNS = 'http://www.w3.org/2000/svg';
	let uidSeq = 0;
	const uid = () => 'cb' + (++uidSeq);

	/* Catmull-Rom → cubic Bézier, control points clamped to the plot area */
	function smoothPath(pts, minY, maxY) {
		if (!pts.length) return '';
		let d = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
		for (let i = 0; i < pts.length - 1; i++) {
			const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
			const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = clamp(p1[1] + (p2[1] - p0[1]) / 6, minY, maxY);
			const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = clamp(p2[1] - (p3[1] - p1[1]) / 6, minY, maxY);
			d += 'C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
		}
		return d;
	}

	/* "Nice" axis maximum on a 1024 scale (min 8 KB/s so idle noise stays flat) */
	function niceTop(v) {
		v = Math.max(v * 1.15, 8 * 1024);
		const unit = Math.pow(1024, Math.floor(Math.log(v) / Math.log(1024)));
		const m = v / unit;
		const steps = [1, 2, 4, 5, 8, 10, 16, 20, 25, 40, 50, 64, 80, 100, 128, 200, 256, 400, 500, 512, 800, 1024];
		for (const s of steps) if (s >= m) return s * unit;
		return 1024 * unit;
	}

	/* Smooth multi-series area chart with hover inspector */
	function AreaChart(el, opts) {
		this.el = el;
		this.n = opts.points || 60;
		this.interval = opts.interval || 2;
		this.id = uid();
		this.series = opts.series.map((s, i) => {
			const init = opts.initial && Array.isArray(opts.initial[i]) ? opts.initial[i].slice(-this.n) : null;
			const data = init && init.length === this.n ? init : new Array(this.n).fill(0);
			return { color: s.color, label: s.label, data: data };
		});
		this.hover = null;

		this.svg = document.createElementNS(SVGNS, 'svg');
		this.svg.setAttribute('class', 'cb-area-svg');
		this.svg.setAttribute('aria-hidden', 'true');
		this.tip = h('div', { class: 'cb-tip' });
		el.appendChild(this.svg);
		el.appendChild(this.tip);

		const move = (e) => {
			const r = el.getBoundingClientRect();
			const x = e.clientX - r.left;
			const step = r.width / (this.n - 1);
			this.hover = clamp(Math.round(x / step), 0, this.n - 1);
			this.draw();
		};
		el.addEventListener('pointermove', move);
		el.addEventListener('pointerdown', move);
		el.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });

		this._onResize = () => this.draw();
		if (window.ResizeObserver) {
			this._ro = new ResizeObserver(this._onResize);
			this._ro.observe(el);
		}
		else window.addEventListener('resize', this._onResize);
		this.draw();
	}
	AreaChart.prototype.destroy = function () {
		if (this._ro) { this._ro.disconnect(); this._ro = null; }
		else if (this._onResize) window.removeEventListener('resize', this._onResize);
	};
	AreaChart.prototype.setData = function (seriesData) {
		this.series.forEach((s, i) => {
			const src = seriesData && Array.isArray(seriesData[i]) ? seriesData[i].slice(-this.n) : null;
			s.data = src && src.length === this.n ? src : new Array(this.n).fill(0);
		});
		this.hover = null;
		this.draw();
	};
	AreaChart.prototype.push = function (values) {
		this.series.forEach((s, i) => {
			s.data.push(Math.max(0, +values[i] || 0));
			while (s.data.length > this.n) s.data.shift();
		});
		this.draw();
	};
	AreaChart.prototype.reset = function () {
		this.series.forEach((s) => { s.data = new Array(this.n).fill(0); });
		this.hover = null;
		this.draw();
	};
	AreaChart.prototype.draw = function () {
		const W = this.el.clientWidth, H = this.el.clientHeight;
		if (!W || !H) return;
		const pt = 14, pb = 2;
		let max = 0;
		this.series.forEach((s) => s.data.forEach((v) => { if (v > max) max = v; }));
		const top = niceTop(max);
		const y = (v) => pt + (H - pt - pb) * (1 - Math.min(v, top) / top);
		const step = W / (this.n - 1);
		const id = this.id;

		let out = '<defs>';
		this.series.forEach((s, i) => {
			out += '<linearGradient id="' + id + 'g' + i + '" x1="0" y1="0" x2="0" y2="1">' +
				'<stop offset="0" style="stop-color:' + s.color + ';stop-opacity:.3"/>' +
				'<stop offset="1" style="stop-color:' + s.color + ';stop-opacity:0"/></linearGradient>';
		});
		out += '</defs>';

		[1, .5].forEach((f) => {
			const yy = Math.round(y(top * f)) + .5;
			out += '<line class="cb-grid-line" x1="0" x2="' + W + '" y1="' + yy + '" y2="' + yy + '"/>';
			out += '<text class="cb-axis" x="4" y="' + (yy - 4) + '">' + esc(fmt.bytesStr(top * f, true)) + '</text>';
		});
		const base = Math.round(y(0)) - .5;
		out += '<line class="cb-grid-line base" x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '"/>';

		/* draw the last series first so the first (download) sits on top */
		for (let i = this.series.length - 1; i >= 0; i--) {
			const s = this.series[i];
			const pts = s.data.map((v, k) => [k * step, y(v)]);
			const line = smoothPath(pts, pt, H - pb);
			out += '<path d="' + line + 'L' + W + ',' + (H - pb) + 'L0,' + (H - pb) + 'Z" fill="url(#' + id + 'g' + i + ')"/>';
			out += '<path class="cb-line" d="' + line + '" style="stroke:' + s.color + '"/>';
		}

		const idx = this.hover == null ? this.n - 1 : this.hover;
		const hx = idx * step;
		if (this.hover != null)
			out += '<line class="cb-cross" x1="' + hx + '" x2="' + hx + '" y1="' + pt + '" y2="' + (H - pb) + '"/>';
		this.series.forEach((s) => {
			out += '<circle class="cb-dot" cx="' + hx + '" cy="' + y(s.data[idx]) + '" r="4" style="fill:' + s.color + '"/>';
		});
		this.svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
		this.svg.innerHTML = out;

		if (this.hover != null) {
			const ago = (this.n - 1 - idx) * this.interval;
			let html = '<div class="cb-tip-time">' + esc(ago ? t('%ds ago', ago) : t('Now')) + '</div>';
			this.series.forEach((s) => {
				html += '<div class="cb-tip-row" style="--c:' + s.color + '"><i></i>' + esc(s.label) +
					'<b>' + esc(fmt.bytesStr(s.data[idx], true)) + '</b></div>';
			});
			this.tip.innerHTML = html;
			const tw = this.tip.offsetWidth || 150;
			this.tip.style.left = clamp(hx + 14 > W - tw ? hx - tw - 14 : hx + 14, 0, Math.max(0, W - tw)) + 'px';
			this.tip.classList.add('show');
		}
		else {
			this.tip.classList.remove('show');
		}
	};
	C.AreaChart = AreaChart;

	/* Activity-style ring gauge */
	const CIRC = 2 * Math.PI * 42;
	function Ring(el, opts) {
		this.color = opts.color;
		el.classList.add('cb-ring');
		el.innerHTML =
			'<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="cb-ring-track" cx="50" cy="50" r="42"/>' +
			'<circle class="cb-ring-bar" cx="50" cy="50" r="42" style="stroke:' + opts.color + '" stroke-dasharray="' + CIRC.toFixed(2) + '" stroke-dashoffset="' + CIRC.toFixed(2) + '"/></svg>' +
			'<div class="cb-ring-center"><b>—</b></div>' +
			'<div class="cb-ring-label">' + esc(opts.label) + '</div><div class="cb-ring-sub">&nbsp;</div>';
		this.bar = el.querySelector('.cb-ring-bar');
		this.val = el.querySelector('.cb-ring-center b');
		this.sub = el.querySelector('.cb-ring-sub');
	}
	Ring.prototype.set = function (pct, sub) {
		this.sub.textContent = sub || ' ';
		if (pct == null || isNaN(pct)) {
			this.val.textContent = '—';
			this.bar.style.strokeDashoffset = CIRC;
			return;
		}
		pct = clamp(pct, 0, 100);
		this.bar.style.strokeDashoffset = (CIRC * (1 - pct / 100)).toFixed(2);
		this.bar.style.stroke = pct >= 90 ? 'var(--cb-red)' : this.color;
		this.val.innerHTML = Math.round(pct) + '<small>%</small>';
	};
	C.Ring = Ring;

	/* Sparkline */
	function Sparkline(el, opts) {
		this.el = el;
		this.n = opts.points || 30;
		this.color = opts.color;
		this.id = uid();
		this.data = Array.isArray(opts.initial) ? opts.initial.slice(-this.n) : [];
		el.classList.add('cb-spark');
		if (this.data.length >= 2) this.draw();
	}
	Sparkline.prototype.push = function (v) {
		/* seed with the first reading so the line starts flat, not as a stub */
		if (!this.data.length) this.data = new Array(this.n - 1).fill(+v || 0);
		this.data.push(+v || 0);
		while (this.data.length > this.n) this.data.shift();
		this.draw();
	};
	Sparkline.prototype.draw = function () {
		const W = 100, H = 32, d = this.data;
		if (d.length < 2) { this.el.innerHTML = ''; return; }
		const max = Math.max.apply(null, d) * 1.2 || 1;
		const step = W / (this.n - 1);
		const off = (this.n - d.length) * step;
		const pts = d.map((v, i) => [off + i * step, H - 2 - (H - 4) * (v / max)]);
		const line = smoothPath(pts, 1, H - 1);
		this.el.innerHTML =
			'<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="' + this.id + '" x1="0" y1="0" x2="0" y2="1">' +
			'<stop offset="0" style="stop-color:' + this.color + ';stop-opacity:.28"/><stop offset="1" style="stop-color:' + this.color + ';stop-opacity:0"/></linearGradient></defs>' +
			'<path d="' + line + 'L' + W + ',' + H + 'L' + off + ',' + H + 'Z" fill="url(#' + this.id + ')"/>' +
			'<path d="' + line + '" fill="none" style="stroke:' + this.color + '" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>';
	};
	C.Sparkline = Sparkline;

	/* ------------------------------------------------------------------
	 * Dashboard
	 *
	 * provider (all methods return Promises, any may reject):
	 *   board()            → ubus system.board
	 *   info()             → ubus system.info
	 *   cpuStat()          → contents of /proc/stat
	 *   interfaces()       → ubus network.interface dump (array)
	 *   devStats(dev)      → { rx_bytes, tx_bytes }
	 *   allDevices()       → ubus network.device status (all devices, optional;
	 *                        used by topology and reused for traffic cards)
	 *   topologyWired()    → luci.prism_topology wired (optional; FDB + swconfig)
	 *   topologyRoutes()   → luci.prism_topology routes (optional; kernel routes)
	 *   netDevices()       → luci-rpc getNetworkDevices, keyed by name (optional;
	 *                        lists physical ports such as pon0 in the traffic picker)
	 *   leases()           → luci-rpc getDHCPLeases
	 *   wireless()         → luci-rpc getWirelessDevices or ubus network.wireless status
	 *   stations(ifnames)  → [{ ifname, mac, signal }] from iwinfo assoclist (optional)
	 *   neighbors()        → contents of /proc/net/arp (optional)
	 *   deviceTraffic()    → { interval: seconds, columns, data } from an existing
	 *                        per-MAC collector (optional, read-only)
	 *   hostHints()        → luci-rpc getHostHints (optional)
	 *   conntrack()        → [count, max]
	 *   temperatures()     → [{ name, value (millidegrees) }]
	 *                        (temperature() → millidegrees string is still accepted)
	 * opts.urls: { network, wireless, devices }
	 * ------------------------------------------------------------------ */
	const AVATAR_COLORS = ['blue', 'green', 'orange', 'purple', 'teal', 'indigo', 'pink'];
	const hash = (s) => { let x = 0; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return Math.abs(x); };
	const ipNum = (ip) => String(ip || '').split('.').reduce((a, b) => a * 256 + (+b || 0), 0);
	const PROTO = { static: N_('Static address'), dhcp: N_('DHCP client'), pppoe: N_('PPPoE'), none: N_('Unmanaged') };

	function parseCpu(text) {
		const lines = String(text || '').split('\n');
		if (lines[0].indexOf('cpu ') !== 0) return null;
		const v = lines[0].trim().split(/\s+/).slice(1).map(Number);
		const total = v.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
		return { idle: (v[3] || 0) + (v[4] || 0), total: total, cores: lines.filter((l) => /^cpu\d/.test(l)).length };
	}

	C.loadStatus = function (load1, cores) {
		if (!Number.isFinite(load1) || load1 < 0 || !Number.isFinite(cores) || cores <= 0) return null;
		const ratio = load1 / cores;
		if (ratio >= 1) return { level: 'bad', label: N_('High') };
		if (ratio >= 0.7) return { level: 'warn', label: N_('Busy') };
		return { level: 'ok', label: N_('Normal') };
	};

	const BAND_LABEL = Object.assign(Object.create(null), { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz', '60g': '60 GHz' });
	function isDisabled(v) {
		return v === true || v === 1 || v === '1' || v === 'true';
	}
	function isApMode(ic, iw, on) {
		const mode = String((ic && ic.mode) || '').trim().toLowerCase();
		if (mode) return /^(?:ap(?:[-_]wds)?|master)$/.test(mode);
		if (on && iw && iw.mode) return /^(?:master\b|unknown$)/i.test(String(iw.mode).trim());
		return true;
	}
	function bandFromFreq(freq) {
		const f = Number(freq);
		if (!Number.isFinite(f) || f <= 0) return null;
		if (f >= 57000) return '60g';
		if (f >= 5925 && f <= 7125) return '6g';
		if (f >= 4900 && f < 5925) return '5g';
		if (f >= 2400 && f <= 2500) return '2g';
		return null;
	}
	function bandFromHwmode(hwmode) {
		const hw = String(hwmode || '').trim();
		if (!hw) return null;
		if (/ad/i.test(hw)) return '60g';
		if (/[bg]/i.test(hw)) return '2g';
		if (/^(?:11)?(?:a|na|ac|axa)$/i.test(hw)) return '5g';
		return null;
	}
	function radioBandInfo(cfg, iw) {
		cfg = cfg || {};
		const band = String(cfg.band || '').toLowerCase();
		if (band && BAND_LABEL[band]) return { key: band, label: BAND_LABEL[band] };
		const fk = iw ? bandFromFreq(iw.frequency) : null;
		if (fk) return { key: fk, label: BAND_LABEL[fk] };
		const hk = bandFromHwmode(cfg.hwmode);
		if (hk) return { key: hk, label: BAND_LABEL[hk] };
		const rawCh = cfg.channel && cfg.channel !== 'auto' && String(cfg.channel) !== '0' ? cfg.channel : (iw && iw.channel);
		const ch = parseInt(rawCh, 10);
		if (ch >= 1 && ch <= 14) return { key: '2g', label: '2.4 GHz' };
		if (ch >= 32 && ch <= 177) return { key: '5g', label: '5 GHz' };
		return { key: '', label: null };
	}
	function radioBand(cfg, iw) {
		return radioBandInfo(cfg, iw).label;
	}
	function wirelessWidth(htmode) {
		const m = String(htmode || '').trim().match(/(?:^|\D)(80\+80|320|160|80|40|20)[+-]?$/);
		return m ? m[1] + ' MHz' : null;
	}
	function wirelessEncryption(enc, iwEnc) {
		const raw = String(enc || '').trim().toLowerCase();
		if (raw === 'none') return null;
		if (raw) {
			if (/^sae-mixed\b/.test(raw)) return 'WPA2/WPA3';
			if (/^sae\b/.test(raw)) return 'WPA3';
			if (/^psk-mixed\b/.test(raw)) return 'WPA/WPA2';
			if (/^psk2\b/.test(raw)) return 'WPA2';
			if (/^psk\b/.test(raw)) return 'WPA';
			if (/^owe\b/.test(raw)) return 'OWE';
			return raw.toUpperCase();
		}
		if (iwEnc && typeof iwEnc === 'object' && iwEnc.enabled) {
			const auth = Array.isArray(iwEnc.authentication) ? iwEnc.authentication.map((s) => String(s).toLowerCase()) : [];
			const wpa = Array.isArray(iwEnc.wpa) ? iwEnc.wpa : [];
			if (auth.indexOf('owe') >= 0) return 'OWE';
			if ((wpa.indexOf(2) >= 0 && wpa.indexOf(3) >= 0) || (auth.indexOf('psk') >= 0 && auth.indexOf('sae') >= 0)) return 'WPA2/WPA3';
			if (wpa.indexOf(3) >= 0 || auth.indexOf('sae') >= 0) return 'WPA3';
			if (wpa.indexOf(1) >= 0 && wpa.indexOf(2) >= 0) return 'WPA/WPA2';
			if (wpa.indexOf(2) >= 0) return 'WPA2';
			if (wpa.indexOf(1) >= 0) return 'WPA';
			if (Array.isArray(iwEnc.wep) && iwEnc.wep.length) return 'WEP';
		}
		return null;
	}

	C.wirelessSummary = function (w, stations) {
		const hasStations = Array.isArray(stations);
		const perIf = hasStations ? new Map() : null;
		const allMacs = hasStations ? new Set() : null;
		if (hasStations) {
			stations.forEach((s) => {
				if (!s || !s.ifname) return;
				const mac = String(s.mac || '').toLowerCase();
				if (!MAC_RE.test(mac) || mac === '00:00:00:00:00:00') return;
				let set = perIf.get(s.ifname);
				if (!set) perIf.set(s.ifname, set = new Set());
				set.add(mac);
			});
		}
		const rows = [];
		if (w && typeof w === 'object') {
			Object.keys(w).sort().forEach((radio) => {
				const r = w[radio] || {}, cfg = r.config || {}, riw = r.iwinfo || null;
				const cfgCh = cfg.channel && cfg.channel !== 'auto' && String(cfg.channel) !== '0' ? String(cfg.channel) : null;
				const width = wirelessWidth(cfg.htmode);
				(r.interfaces || []).forEach((i) => {
					const ic = i.config || {}, iw = i.iwinfo || null;
					const on = !!r.up && !isDisabled(r.disabled) && !isDisabled(ic.disabled) && !isDisabled(cfg.disabled);
					if (!isApMode(ic, iw, on)) return;
					const b = radioBandInfo(cfg, iw || riw);
					const liveCh = on && (iw || riw) && Number((iw || riw).channel) > 0 ? String((iw || riw).channel) : null;
					const channel = cfgCh || liveCh;
					const rawSsid = ic.ssid != null && ic.ssid !== '' ? ic.ssid : (iw && iw.ssid ? iw.ssid : '');
					const ssid = rawSsid ? String(rawSsid) : '';
					const encryption = wirelessEncryption(ic.encryption, iw && iw.encryption);
					const meta = [channel ? 'CH ' + channel : null, width, encryption].filter(Boolean).join(' · ');
					const sub = [b.label, meta].filter(Boolean).join(' · ');
					const ifname = i.ifname || (iw && iw.ifname) || '';
					let clients = null;
					if (on && ifname && hasStations) {
						const set = perIf.get(ifname);
						clients = set ? set.size : 0;
						if (set) set.forEach((mac) => allMacs.add(mac));
					}
					rows.push({
						radio: radio, ifname: ifname, ssid: ssid, hidden: !ssid,
						band: b.label, bandKey: b.key, channel: channel, width: width, encryption: encryption,
						meta: meta, sub: sub, on: on, clients: clients
					});
				});
			});
		}
		return { rows: rows, totalClients: hasStations ? allMacs.size : null };
	};

	/* AP interfaces that are up → { ifnames: [...], bands: { ifname: '5 GHz' } } */
	function apInterfaces(w) {
		const out = { ifnames: [], bands: {} };
		Object.keys(w || {}).forEach((radio) => {
			const r = w[radio] || {}, cfg = r.config || {}, riw = r.iwinfo || null;
			if (!r.up || isDisabled(r.disabled) || isDisabled(cfg.disabled)) return;
			(r.interfaces || []).forEach((i) => {
				const ic = i.config || {}, iw = i.iwinfo || null;
				const ifname = i.ifname || (iw && iw.ifname) || '';
				if (!ifname || isDisabled(ic.disabled) || !isApMode(ic, iw, true)) return;
				out.ifnames.push(ifname);
				out.bands[ifname] = radioBand(cfg, iw || riw);
			});
		});
		return out;
	}

	function hasDefaultRoute(iface) {
		return (iface.route || []).some((r) => (r.target === '0.0.0.0' || r.target === '::') && r.mask === 0);
	}

	/* ------------------------------------------------------------------
	 * Device brand recognition (data in brands.js, loaded on demand)
	 * ------------------------------------------------------------------ */
	const TYPE_LABEL = {
		phone: N_('Phone'), tablet: N_('Tablet'), pc: N_('Computer'), tv: N_('TV'), speaker: N_('Speaker'),
		game: N_('Game console'), printer: N_('Printer'), camera: N_('Camera'), nas: N_('Storage'), iot: N_('Smart device')
	};
	const TYPE_GLYPH = { game: 'gamepad' };

	let brandsPromise = null, hostRules = null, ouiMap = null;

	C.loadBrands = function () {
		if (C.BRAND_DATA) return Promise.resolve(C.BRAND_DATA);
		if (brandsPromise) return brandsPromise;
		brandsPromise = new Promise((resolve) => {
			C.onBrands = () => resolve(C.BRAND_DATA);
			const s = document.createElement('script');
			s.src = BASE + 'brands.js?v=' + C.version;
			s.async = true;
			s.onerror = () => resolve(null);
			document.head.appendChild(s);
		});
		return brandsPromise;
	};

	function buildIndex(data) {
		hostRules = data.host.map((r) => {
			try { return [new RegExp(r[0], 'i'), r[1], r[2]]; } catch (e) { return null; }
		}).filter(Boolean);
		ouiMap = new Map();
		Object.keys(data.oui).forEach((key) => {
			const bin = window.atob(data.oui[key]);
			for (let i = 0; i + 2 < bin.length; i += 3)
				ouiMap.set((bin.charCodeAt(i) << 16) | (bin.charCodeAt(i + 1) << 8) | bin.charCodeAt(i + 2), key);
		});
	}

	/* → { key, brand, type, priv } — brand/type may be null */
	C.identify = function (hostname, mac) {
		const data = C.BRAND_DATA;
		const res = { key: null, brand: null, type: null, priv: false };
		const m = String(mac || '').toLowerCase().replace(/[^0-9a-f]/g, '');
		/* locally administered bit → randomised "private Wi‑Fi address" */
		res.priv = m.length === 12 && (parseInt(m[1], 16) & 2) === 2;
		if (!data) return res;
		if (!hostRules) buildIndex(data);

		const host = String(hostname || '');
		for (const r of hostRules) {
			if (r[0].test(host)) {
				res.key = r[1];
				res.type = r[2];
				break;
			}
		}
		if (!res.key && m.length === 12 && !res.priv) {
			const k = ouiMap.get(parseInt(m.slice(0, 6), 16));
			if (k) res.key = k;
		}
		if (res.key && data.brands[res.key]) {
			res.brand = data.brands[res.key];
			if (!res.brand.n) {          /* chip-vendor hint only, e.g. Intel Wi‑Fi → computer */
				res.type = res.type || (res.brand.g === 'pc' ? 'pc' : null);
				res.brand = null;
				res.key = null;
			}
		}
		return res;
	};

	/* ------------------------------------------------------------------
	 * Discovered devices: DHCPv4/v6 leases + Wi‑Fi stations + ARP neighbours
	 * + LuCI host hints for names. Keyed by MAC. Neither leases nor ARP cache
	 * entries prove current reachability; "active" means observed in ARP/Wi‑Fi.
	 *
	 * src = { leases, leases6, stations, arp, fdbPorts, hints, bands: { ifname: '5 GHz' } }
	 * → [{ macaddr, hostname, ipaddr, ip6addr, expires, lease, active, wifi, wifiIfname, port, gateway }]
	 * ------------------------------------------------------------------ */
	const MAC_RE = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;

	/* Sampled averages from cumulative per-MAC counters. Missing records, resets,
	 * failed reads and suspended tabs never count as zero. Records cannot create
	 * discovered devices, and query frequency never exceeds the collector cadence. */
	C.DeviceRates = function () { this.previous = null; };
	C.DeviceRates.prototype.reset = function () { this.previous = null; };
	C.DeviceRates.prototype.update = function (sample, now) {
		const invalid = () => { this.reset(); return null; };
		if (!sample || !Number.isFinite(now) || !Number.isFinite(sample.interval) || sample.interval < 5 ||
			!Array.isArray(sample.columns) || !Array.isArray(sample.data)) return invalid();
		const fields = ['mac', 'rx_bytes', 'tx_bytes'].map((k) => sample.columns.indexOf(k));
		if (fields.some((i) => i < 0)) return invalid();
		const identityIndex = sample.columns.indexOf('identity');
		const counters = new Map();
		for (const row of sample.data) {
			if (!Array.isArray(row)) return invalid();
			const mac = String(row[fields[0]] || '').toLowerCase();
			if (!MAC_RE.test(mac) || mac === '00:00:00:00:00:00') continue;
			const rx = row[fields[1]], tx = row[fields[2]];
			if (!Number.isSafeInteger(rx) || rx < 0 || !Number.isSafeInteger(tx) || tx < 0) return invalid();
			const old = counters.get(mac) || { rx: 0, tx: 0 };
			if (!Number.isSafeInteger(old.rx + rx) || !Number.isSafeInteger(old.tx + tx)) return invalid();
			const identity = identityIndex < 0 ? null : row[identityIndex];
			if (identityIndex >= 0 && (typeof identity !== 'string' || counters.has(mac))) return invalid();
			counters.set(mac, { rx: old.rx + rx, tx: old.tx + tx, identity: identity });
		}
		// Different collectors have unrelated totals.
		if (this.previous && this.previous.source !== sample.source) this.reset();
		const rates = new Map(), previous = this.previous;
		const dt = previous ? (now - previous.time) / 1000 : 0;
		const continuous = previous && previous.interval === sample.interval && dt >= sample.interval && dt <= sample.interval * 2.5;
		if (continuous) counters.forEach((value, mac) => {
			const old = previous.counters.get(mac);
			if (old && value.identity === old.identity && value.rx >= old.rx && value.tx >= old.tx)
				rates.set(mac, { down: (value.rx - old.rx) / dt, up: (value.tx - old.tx) / dt });
		});
		// An early read must not move the baseline closer to the next sample.
		if (!previous || dt <= 0 || dt >= sample.interval || previous.interval !== sample.interval)
			this.previous = { counters: counters, interval: sample.interval, time: now, source: sample.source };
		return { rates: rates, interval: sample.interval, seconds: continuous ? dt : null, source: sample.source };
	};

	C.parseArp = function (text, devices, ifs) {
		const gateways = new Set();
		(ifs || []).forEach((i) => {
			if (!i.up) return;
			(i.route || []).forEach((r) => {
				if (r.target !== '0.0.0.0' || r.mask !== 0 || !r.nexthop || r.nexthop === '0.0.0.0') return;
				[i.l3_device, i.device].forEach((d) => { if (d) gateways.add(d + '/' + r.nexthop); });
			});
		});
		return String(text || '').split('\n').slice(1).map((line) => line.trim().split(/\s+/)).filter((f) =>
			f.length >= 6 && (parseInt(f[2], 16) & 2) && MAC_RE.test(f[3].toLowerCase()) && f[3] !== '00:00:00:00:00:00' &&
			(!devices || devices.indexOf(f[5]) >= 0)
		).map((f) => ({ ip: f[0], mac: f[3].toLowerCase(), dev: f[5], gateway: gateways.has(f[5] + '/' + f[0]) }));
	};

	const IP_ADDR = /^(?:(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?|(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}(?:(?:\d{1,3}\.){3}\d{1,3})?)(?:\/\d{1,3})?)$/i;
	const PLACEHOLDER_HOST = /^[-*?]+$/;
	const cleanHostname = (s) => {
		const v = String(s || '').trim();
		return (!v || PLACEHOLDER_HOST.test(v) || IP_ADDR.test(v)) ? '' : v;
	};

	C.mergeDevices = function (src) {
		src = src || {};
		const byMac = new Map(), list = [];
		const get = (mac) => {
			mac = String(mac || '').toLowerCase();
			if (!MAC_RE.test(mac) || mac === '00:00:00:00:00:00') return null;
			let d = byMac.get(mac);
			if (!d) {
				d = { macaddr: mac, hostname: '', ipaddr: '', ip6addr: '', expires: null, lease: false, active: false, wifi: null, wifiIfname: null, port: null, gateway: false };
				byMac.set(mac, d);
				list.push(d);
			}
			return d;
		};
		const firstAddr = (v) => String((Array.isArray(v) ? v[0] : v) || '').replace(/\/\d+$/, '');

		(src.leases || []).forEach((l) => {
			const d = get(l.macaddr);
			if (!d) return;
			d.hostname = d.hostname || cleanHostname(l.hostname);
			d.ipaddr = d.ipaddr || l.ipaddr || '';
			d.expires = l.expires;
			d.lease = true;
		});
		(src.leases6 || []).forEach((l) => {
			const name = cleanHostname(l.hostname);
			const d = (l.macaddr && get(l.macaddr)) || (name ? list.find((x) => x.hostname === name) : null);
			if (!d) return;
			d.ip6addr = d.ip6addr || firstAddr(l.ip6addrs || l.ip6addr);
			d.hostname = d.hostname || name;
			if (!d.lease) d.expires = l.expires;
			d.lease = true;
		});
		(src.arp || []).forEach((n) => {
			const d = get(n.mac);
			if (!d) return;
			d.ipaddr = d.ipaddr || n.ip;
			d.active = true;
			d.gateway = d.gateway || !!n.gateway;
		});
		(src.stations || []).forEach((st) => {
			const d = get(st.mac);
			if (!d) return;
			d.active = true;
			d.wifi = { band: (src.bands || {})[st.ifname] || null, signal: st.signal != null && st.signal < 0 ? st.signal : null };
			d.wifiIfname = st.ifname || null;
		});
		(src.fdbPorts || []).forEach((f) => {
			if (!f || !f.port) return;
			const d = get(f.mac);
			if (!d || d.wifi || d.gateway) return;
			d.active = true;
			d.port = f.port;
		});
		const hints = src.hints || {};
		list.forEach((d) => {
			const hint = hints[d.macaddr.toUpperCase()] || hints[d.macaddr];
			if (!hint) return;
			d.hostname = d.hostname || cleanHostname(hint.name);
			d.ipaddr = d.ipaddr || firstAddr(hint.ipaddrs || hint.ipv4);
			d.ip6addr = d.ip6addr || firstAddr(hint.ip6addrs || hint.ipv6);
		});
		return list.sort((a, b) => (!a.ipaddr - !b.ipaddr) || (ipNum(a.ipaddr) - ipNum(b.ipaddr)) || a.macaddr.localeCompare(b.macaddr));
	};

	/* Group aliases before excluding separate uplinks, regardless of address protocol.
	 * The conventional LAN may also carry a side router's default route. Without
	 * that role anchor, custom default-route links are ambiguous: retain them unless
	 * explicitly WAN/PPP. Discovery does not imply that a neighbour is our client. */
	C.lanDevices = function (ifs) {
		if (!Array.isArray(ifs)) return null;
		const groups = new Map();
		ifs.forEach((i) => {
			const dev = i.l3_device || i.device;
			if (!i.up || i.interface === 'loopback' || !dev || dev === 'lo') return;
			let g = groups.get(dev);
			if (!g) { g = { devices: new Set(), lan: false, wan: false, uplink: false }; groups.set(dev, g); }
			[i.l3_device, i.device].forEach((d) => { if (d) g.devices.add(d); });
			g.lan = g.lan || i.interface === 'lan';
			g.wan = g.wan || /^wan\d*(?:_\d+)?$/i.test(i.interface || '') || /^ppp/.test(i.proto || '') || /^ppp/.test(dev);
			g.uplink = g.uplink || hasDefaultRoute(i);
		});
		const all = Array.from(groups.values());
		const hasLan = ifs.some((i) => i.interface === 'lan');
		const local = all.filter((g) => g.lan || (!g.wan && (!g.uplink || !hasLan)));
		return Array.from(new Set(local.flatMap((g) => Array.from(g.devices))));
	};

	/*
	 * Traffic picker choices.
	 *   ifaces:  one entry per L3 device of an up logical interface ({ dev, alt, names })
	 *   devices: other up kernel devices from getNetworkDevices ({ dev }) — physical
	 *            uplinks such as an xPON port (pon0) carrying several VLANs/PPPoE
	 *            sessions, switch ports, VLANs, radios. Kernel placeholder devices
	 *            (lo, ifb, sit0, gre0 …) are left out.
	 */
	const NOISE_DEV = /^(lo|ifb\d*|imq\d+|teql\d+|dummy\d*|bonding_masters|tunl0|sit0|ip6tnl0|ip6gre0|gre0|gretap0|erspan0|ip_vti0|ip6_vti0)$/;
	C.trafficSources = function (ifs, netdevs) {
		const ifaces = [], devices = [], seen = {};
		(ifs || []).forEach((i) => {
			const dev = i.l3_device || i.device;
			if (!i.up || i.interface === 'loopback' || !dev) return;
			let g = ifaces.find((x) => x.dev === dev);
			if (!g) { ifaces.push(g = { dev: dev, alt: i.device, names: [] }); seen[dev] = true; }
			g.names.push((i.interface || '').toUpperCase());
		});
		if (netdevs && typeof netdevs === 'object') {
			Object.keys(netdevs).forEach((k) => {
				const d = netdevs[k] || {};
				const name = d.name || k;
				const up = d.up != null ? d.up : (d.flags && d.flags.up);
				if (!up || seen[name] || NOISE_DEV.test(name) || (d.flags && d.flags.loopback)) return;
				seen[name] = true;
				devices.push({ dev: name });
			});
			devices.sort((a, b) => a.dev.localeCompare(b.dev, undefined, { numeric: true }));
		}
		return { ifaces: ifaces, devices: devices };
	};

	/* first global IPv6 address of the interface carrying the IPv6 default route */
	C.wanIPv6 = function (ifs) {
		const up = (ifs || []).filter((i) => i.up && (i.route || []).some((r) => r.target === '::' && r.mask === 0));
		for (const i of up) {
			const addrs = (i['ipv6-address'] || []).concat(i['ipv6-prefix-assignment'] || [], i['ipv6-prefix'] || []);
			const a = addrs.find((x) => x && x.address && !/^fe80:/i.test(x.address));
			if (a) return { address: a.address, mask: a.mask, iface: i.interface };
		}
		return null;
	};

	/* avatar element for a device */
	function deviceAvatar(l, id) {
		const b = id.brand;
		if (b) {
			const cls = 'cb-avatar cb-avatar-brand' + (b.inv ? ' inv' : '');
			const style = b.bg ? '--c:' + b.bg + (b.fg ? ';--f:' + b.fg : '') : (b.fg ? '--f:' + b.fg : null);
			let inner;
			if (b.p) inner = '<svg class="cb-logo" viewBox="0 0 24 24" aria-hidden="true"><path d="' + esc(b.p) + '"/></svg>';
			else if (b.m) inner = '<b>' + esc(b.m) + '</b>';
			else inner = icon(TYPE_GLYPH[b.g] || b.g);
			return h('span', { class: cls, style: style, title: b.n, html: inner });
		}
		if (id.type)
			return h('span', { class: 'cb-avatar cb-type', title: t(TYPE_LABEL[id.type]), html: icon(TYPE_GLYPH[id.type] || id.type) });

		const host = cleanHostname(l.hostname);
		const key = (l.macaddr || host || '').toLowerCase();
		const color = COLORS[AVATAR_COLORS[hash(key) % AVATAR_COLORS.length]];
		const ch = host ? Array.from(host)[0] : null;
		return h('span', { class: 'cb-avatar', style: '--c:' + color, html: ch ? esc(ch) : icon('laptop') });
	}

	/* ------------------------------------------------------------------
	 * Brand avatars in LuCI's own lease tables (DHCP page, overview details)
	 *
	 * ui.Table rebuilds every row on each poll and sorts from its data, not
	 * the DOM, so the avatar is simply added again to each new row. The IP
	 * column is detected at the table level so rows whose hostname itself
	 * falls back to an IP address (e.g. DHCPv6 host hints or clients without
	 * a hostname) still decorate the hostname column rather than a preceding
	 * status or interface column. MAC addresses come from any cell holding
	 * one, or from a DUID-LL/LLT on DHCPv6 rows.
	 * ------------------------------------------------------------------ */
	const LEASE_TABLES = ['#lease_status_table', '#lease6_status_table', '#status_leases', '#status_leases6'];
	const LEASE_TABLE_SEL = LEASE_TABLES.join(', ');
	const LEASE_ROW_SEL = '.tr:not(.table-titles):not(.cbi-section-table-titles):not(.placeholder)';
	const MAC_TEXT = /\b[0-9a-f]{2}(?::[0-9a-f]{2}){5}\b/i;
	const duidMac = (s) => {
		s = String(s || '').replace(/[^0-9a-f]/gi, '');
		if (s.length === 28 && /^00010001/i.test(s)) return s.slice(16);
		if (s.length === 20 && /^00030001/i.test(s)) return s.slice(8);
		return '';
	};
	function cellFirstLine(cell) {
		const root = cell.querySelector('.cb-host-name') || cell;
		let out = '';
		for (const node of root.childNodes) {
			if (node.nodeType === 1 && node.tagName === 'BR') {
				if (out.trim()) break;
				continue;
			}
			const parts = (node.textContent || '').split('\n');
			for (let i = 0; i < parts.length; i++) {
				if (i > 0 && out.trim()) return out.trim();
				out += parts[i];
			}
		}
		return out.trim();
	}
	function leaseAvatar(cells, hostCol) {
		const cell = cells[hostCol];
		if (!cell || cell.querySelector('.cb-host')) return;
		let mac = '';
		for (const c of cells) {
			const text = c.textContent.trim();
			const m = text.match(MAC_TEXT);
			mac = m ? m[0] : duidMac(text);
			if (mac) break;
		}
		const host = cleanHostname(cell.textContent);
		const id = C.identify(host.replace(/\s*\(.*\)$/, ''), mac);
		const avatar = deviceAvatar({ hostname: host, macaddr: mac }, id);
		avatar.setAttribute('aria-hidden', 'true');
		const name = h('span', { class: 'cb-host-name' }, Array.from(cell.childNodes));
		cell.appendChild(h('span', { class: 'cb-host' }, [avatar, name]));
	}
	function decorateLeaseTable(table) {
		const rows = Array.from(table.querySelectorAll(LEASE_ROW_SEL))
			.map((tr) => Array.from(tr.children).filter((c) => c.classList.contains('td')))
			.filter((cells) => cells.length > 1);
		if (!rows.length || rows.every((cells) => cells.some((c) => c.querySelector('.cb-host')))) return;
		const counts = [];
		for (const cells of rows) {
			for (let i = 1; i < cells.length; i++) {
				if (IP_ADDR.test(cellFirstLine(cells[i])))
					counts[i] = (counts[i] || 0) + 1;
			}
		}
		let ipCol = -1, best = 0;
		for (let i = 1; i < counts.length; i++) {
			const n = counts[i] || 0;
			/* break ties toward the later column: if every row's hostname is an IP,
			   the real IP address column sits immediately after the hostname column */
			if (n > 0 && n >= best) { best = n; ipCol = i; }
		}
		if (ipCol < 1) return;
		const hostCol = ipCol - 1;
		for (const cells of rows)
			leaseAvatar(cells, hostCol);
	}
	C.initLeaseAvatars = function (root) {
		if (!root || !window.MutationObserver) return;
		let ready = false;
		const run = () => { if (ready) root.querySelectorAll(LEASE_TABLE_SEL).forEach(decorateLeaseTable); };
		new MutationObserver(run).observe(root, { childList: true, subtree: true });
		/* brand data loads only once a lease table shows up */
		const start = () => {
			if (!root.querySelector(LEASE_TABLE_SEL)) return;
			C.loadBrands().then(() => { ready = true; run(); });
			watch.disconnect();
		};
		const watch = new MutationObserver(start);
		watch.observe(root, { childList: true, subtree: true });
		start();
	};

	/* ------------------------------------------------------------------
	 * Dashboard layout model: 5 visual tiers with automatic 12-col row
	 * packing so customised views stay balanced on desktop and phones.
	 * ------------------------------------------------------------------ */
	const DASH_SECTIONS = ['topology', 'monitor', 'tiles', 'details'];
	const DASH_TILES = ['devices', 'connections', 'load', 'uptime', 'wifi', 'temp'];
	const DASH_DETAILS = ['clients', 'wireless', 'interfaces'];
	const DASH_MAX_TRAFFIC = 4;
	const DASH_DEV_RE = /^[A-Za-z0-9._:@-]{1,32}$/;

	const cleanDev = (v) => {
		const s = String(v == null ? '' : v).trim();
		return DASH_DEV_RE.test(s) ? s : 'auto';
	};
	const cloneLayout = (l) => ({
		hero: !!l.hero,
		topology: !!l.topology,
		sections: l.sections.slice(),
		monitor: l.monitor.map((m) => m.type === 'traffic' ? { type: 'traffic', source: m.source } : { type: 'resources' }),
		tiles: l.tiles.slice(),
		details: l.details.slice()
	});

	const DASH_PRESETS = [
		{
			id: 'default', label: N_('Default'),
			layout: {
				hero: true,
				topology: true,
				sections: ['topology', 'monitor', 'tiles', 'details'],
				monitor: [{ type: 'traffic', source: 'auto' }, { type: 'resources' }],
				tiles: ['devices', 'connections', 'load', 'uptime'],
				details: ['clients', 'wireless', 'interfaces']
			}
		},
		{
			id: 'wifi', label: N_('Home Wi-Fi'),
			layout: {
				hero: true,
				topology: true,
				sections: ['topology', 'monitor', 'tiles', 'details'],
				monitor: [{ type: 'traffic', source: 'auto' }, { type: 'resources' }],
				tiles: ['wifi', 'load', 'temp', 'uptime'],
				details: ['clients', 'wireless', 'interfaces']
			}
		},
		{
			id: 'multi', label: N_('Multi-WAN'),
			layout: {
				hero: true,
				topology: true,
				sections: ['topology', 'monitor', 'tiles', 'details'],
				monitor: [{ type: 'traffic', source: 'auto' }, { type: 'traffic', source: 'br-lan' }, { type: 'resources' }],
				tiles: ['connections', 'load', 'temp', 'uptime'],
				details: ['interfaces', 'clients']
			}
		}
	];

	function defaultLayout(legacyTraffic) {
		const l = cloneLayout(DASH_PRESETS[0].layout);
		if (legacyTraffic && DASH_DEV_RE.test(String(legacyTraffic)))
			l.monitor[0].source = String(legacyTraffic);
		return l;
	}

	function normalizeLayout(raw) {
		if (!raw || typeof raw !== 'object') return defaultLayout();
		const hero = raw.hero === false || raw.hero === 0 || raw.hero === '0' ? false : true;
		const hasTopoField = Object.prototype.hasOwnProperty.call(raw, 'topology');
		const topology = raw.topology === false || raw.topology === 0 || raw.topology === '0' ? false : true;

		const sections = [];
		splitTokens(raw.sections).forEach((s) => {
			if (DASH_SECTIONS.indexOf(s) >= 0 && sections.indexOf(s) < 0) sections.push(s);
		});
		if (sections.indexOf('topology') < 0) sections.unshift('topology');
		DASH_SECTIONS.forEach((s) => { if (sections.indexOf(s) < 0) sections.push(s); });

		const monitor = [];
		let trafficCount = 0, hasRes = false;
		const hasMonitorField = Object.prototype.hasOwnProperty.call(raw, 'monitor');
		const rawMonitor = hasMonitorField ? (Array.isArray(raw.monitor) ? raw.monitor : splitTokens(raw.monitor)) : DASH_PRESETS[0].layout.monitor;
		rawMonitor.forEach((item) => {
			if (item && typeof item === 'object') {
				if (item.type === 'traffic' && trafficCount < DASH_MAX_TRAFFIC) {
					monitor.push({ type: 'traffic', source: cleanDev(item.source) });
					trafficCount++;
				}
				else if (item.type === 'resources' && !hasRes) {
					monitor.push({ type: 'resources' });
					hasRes = true;
				}
				return;
			}
			const tok = String(item || '').trim();
			if (tok === 'resources' && !hasRes) {
				monitor.push({ type: 'resources' });
				hasRes = true;
			}
			else if ((tok === 'traffic' || tok.indexOf('traffic:') === 0) && trafficCount < DASH_MAX_TRAFFIC) {
				monitor.push({ type: 'traffic', source: tok === 'traffic' ? 'auto' : cleanDev(tok.slice(8)) });
				trafficCount++;
			}
		});

		const tiles = [];
		const hasTilesField = Object.prototype.hasOwnProperty.call(raw, 'tiles');
		(hasTilesField ? splitTokens(raw.tiles) : DASH_PRESETS[0].layout.tiles).forEach((k) => {
			if (DASH_TILES.indexOf(k) >= 0 && tiles.indexOf(k) < 0) tiles.push(k);
		});

		const details = [];
		const hasDetailsField = Object.prototype.hasOwnProperty.call(raw, 'details');
		(hasDetailsField ? splitTokens(raw.details) : DASH_PRESETS[0].layout.details).forEach((k) => {
			if (DASH_DETAILS.indexOf(k) >= 0 && details.indexOf(k) < 0) details.push(k);
		});

		if (!hero && !monitor.length && !tiles.length && !details.length && (!hasTopoField || !topology))
			return defaultLayout();
		return { hero: hero, topology: topology, sections: sections, monitor: monitor, tiles: tiles, details: details };
	}

	function serializeLayout(layout) {
		const l = normalizeLayout(layout);
		return {
			hero: l.hero ? '1' : '0',
			topology: l.topology ? '1' : '0',
			sections: l.sections.join(' '),
			monitor: l.monitor.length ? l.monitor.map((m) => m.type === 'traffic' ? 'traffic:' + cleanDev(m.source) : 'resources').join(' ') : 'none',
			tiles: l.tiles.length ? l.tiles.join(' ') : 'none',
			details: l.details.length ? l.details.join(' ') : 'none'
		};
	}

	function encodeLayoutAttr(layout) {
		const s = serializeLayout(layout);
		return ['hero', 'topology', 'sections', 'monitor', 'tiles', 'details'].map((k) => k + '=' + s[k]).join(';');
	}

	function parseLayoutAttr(str) {
		const s = String(str || '').trim();
		if (!s) return null;
		const obj = {};
		let any = false;
		s.split(';').forEach((part) => {
			const i = part.indexOf('=');
			if (i <= 0) return;
			const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
			if (['hero', 'topology', 'sections', 'monitor', 'tiles', 'details'].indexOf(k) >= 0) { obj[k] = v; any = true; }
		});
		return any ? normalizeLayout(obj) : null;
	}

	function layoutKey(l, structural) {
		const n = normalizeLayout(l);
		return JSON.stringify({
			hero: n.hero,
			topology: n.topology,
			sections: n.sections,
			monitor: n.monitor.map((m) => structural ? m.type : (m.type === 'traffic' ? 'traffic:' + m.source : 'resources')),
			tiles: n.tiles,
			details: n.details
		});
	}

	function monitorSpans(items) {
		const spans = [];
		for (let i = 0; i < (items || []).length; ) {
			if (i + 1 < items.length) {
				const a = items[i].type, b = items[i + 1].type;
				if (a === 'traffic' && b === 'resources') spans.push(8, 4);
				else if (a === 'resources' && b === 'traffic') spans.push(4, 8);
				else spans.push(6, 6);
				i += 2;
			}
			else {
				spans.push(12);
				i += 1;
			}
		}
		return spans;
	}

	function tileSpans(count) {
		const map = { 0: [], 1: [12], 2: [6, 6], 3: [4, 4, 4], 4: [3, 3, 3, 3], 5: [4, 4, 4, 6, 6], 6: [4, 4, 4, 4, 4, 4] };
		return (map[count] || []).slice();
	}

	function detailSpans(visibleTypes) {
		const list = visibleTypes || [], spans = [];
		for (let i = 0; i < list.length; ) {
			if (list[i] === 'clients') { spans.push(12); i += 1; }
			else if (i + 1 < list.length && list[i + 1] !== 'clients') { spans.push(6, 6); i += 2; }
			else { spans.push(12); i += 1; }
		}
		return spans;
	}

	C.dashboardLayout = {
		SECTIONS: DASH_SECTIONS,
		TILES: DASH_TILES,
		DETAILS: DASH_DETAILS,
		MAX_TRAFFIC: DASH_MAX_TRAFFIC,
		defaultLayout: defaultLayout,
		clone: cloneLayout,
		normalize: normalizeLayout,
		serialize: serializeLayout,
		encodeAttr: encodeLayoutAttr,
		parseAttr: parseLayoutAttr,
		countEnabled: (l) => (l.hero ? 1 : 0) + (l.topology ? 1 : 0) + l.monitor.length + l.tiles.length + l.details.length,
		isDefault: (l) => layoutKey(l, false) === layoutKey(DASH_PRESETS[0].layout, false),
		presets: () => DASH_PRESETS.map((p) => ({ id: p.id, label: p.label, layout: cloneLayout(p.layout) })),
		matchPreset: (l) => {
			const k = layoutKey(l, true);
			const hit = DASH_PRESETS.find((p) => layoutKey(p.layout, true) === k);
			return hit ? hit.id : 'custom';
		},
		monitorSpans: monitorSpans,
		tileSpans: tileSpans,
		detailSpans: detailSpans
	};

	C.Dashboard = {
		mount(host, P, opts) {
			opts = opts || {};
			const urls = opts.urls || {};
			const L = C.dashboardLayout;
			const hasUciSave = typeof opts.saveLayout === 'function';
			const dash = h('section', { class: 'cb-dash', 'aria-label': t('Overview') });
			host.appendChild(dash);

			/* initial layout: UCI attribute (router) → localStorage (preview) → default (+ legacy traffic) */
			const fromAttr = opts.dashboardAttr ? L.parseAttr(opts.dashboardAttr) : null;
			let hasRouterLayout = !!fromAttr;
			const fromLocal = !hasUciSave ? L.parseAttr(store.get('carbon.dashboard', '')) : null;
			let savedLayout = fromAttr || fromLocal || L.defaultLayout(store.get('carbon.traffic', 'auto'));
			let activeLayout = L.clone(savedLayout);

			const card = (cls, title, aside, body) => {
				const head = title ? h('div', { class: 'cb-card-head' }, [h('h3', null, title), aside]) : null;
				return h('div', { class: 'cb-card ' + cls }, [head].concat(body));
			};
			const metaItem = (label, valEl) => h('div', { class: 'cb-meta' }, [h('span', { class: 'cb-meta-label', text: label }), valEl]);
			const manage = (href) => href ? h('a', { class: 'cb-card-link', href: href, text: t('Manage') }) : null;
			const deviceTitle = () => h('span', { text: t('Discovered devices'), title: t('May include offline devices.') });
			const heroIcon = () => {
				const custom = document.querySelector('.cb-brand-logo[data-custom]');
				return custom ? h('div', { class: 'cb-hero-icon custom' }, h('img', { src: custom.getAttribute('src'), alt: '' }))
					: h('div', { class: 'cb-hero-icon', html: logo() });
			};
			const setRate = (r, v) => { const b = fmt.bytes(v, true); r.val.innerHTML = esc(b[0]) + '<small>' + esc(b[1]) + '</small>'; };
			const setSpan = (el, n) => {
				el.className = el.className.replace(/\bspan-\d+\b/g, '').trim() + ' span-' + n;
			};

			/* ---------------- cached telemetry (survives live layout re-renders) ---------------- */
			const st = {
				board: null, ifs: null, netdevs: null, netdevsAt: 0,
				info: null, conntrack: null, temps: null,
				wireless: undefined, noRadio: !urls.wireless,
				aps: null, apsBands: {}, stations: undefined, hints: null, hintsAt: 0,
				rawLeases: null, rawNeighbors: null, devices: null, wifiCount: null,
				prevCpu: null, cpuPct: null, cpuCores: 0, loadHistory: [],
				showAll: false,
				rateData: null, rateSeen: false, rateSource: '', rateNext: 0, rateGeneration: 0,
				devTrack: new Map(),
				allDevs: null, topoRates: new Map(), topoPrevDevs: null, topoRateGen: 0,
				fdb: null, fdbCrowded: false, fdbSwitches: null, routes: null, gateways: null,
				wiredMacs: null, wiredMacKey: '',
				topoBackendRetryAt: 0, topoBackendGen: 0, topoBackendInFlight: false, clientFilter: null,
				fetched: { ifs: false, devices: false, wireless: false, stations: false, info: false, conntrack: false, temps: false, cpu: false, topoBackend: false }
			};
			const deviceRates = new C.DeviceRates();
			const safe = (fn) => {
				if (typeof fn !== 'function') return Promise.resolve(null);
				try { return Promise.resolve(fn()).catch(() => null); }
				catch (e) { return Promise.resolve(null); }
			};
			const TOPO_UNAVAIL_RE = /ubus code [346]\b|error -3200[02]\b|denied|not found/i;
			const TOPO_UNAVAIL_CODES = [3, 4, 6, -32000, -32002];
			const isTopoUnavailable = (err) => {
				if (!err) return false;
				if (typeof err.code === 'number' && TOPO_UNAVAIL_CODES.indexOf(err.code) >= 0) return true;
				return TOPO_UNAVAIL_RE.test(String(err.message || err.code || err));
			};
			const callTopo = (fn) => {
				if (typeof fn !== 'function') return Promise.resolve({ skipped: true });
				try {
					return Promise.resolve(fn()).then(
						(val) => ({ ok: true, val: val }),
						(err) => ({ ok: false, unavail: isTopoUnavailable(err) })
					);
				}
				catch (err) {
					return Promise.resolve({ ok: false, unavail: isTopoUnavailable(err) });
				}
			};
			const statsFromAllDevs = (allDevs, dev) => {
				if (!allDevs || typeof allDevs !== 'object' || !Object.prototype.hasOwnProperty.call(allDevs, dev)) return null;
				const entry = allDevs[dev];
				const s = entry && entry.statistics;
				if (!s || s.rx_bytes == null || s.tx_bytes == null) return null;
				return s;
			};

			/* ---------------- active DOM handles ---------------- */
			let view = { hero: null, topology: null, traffic: [], resources: null, tiles: {}, clients: null, wireless: null, interfaces: null };
			let drawer = null;

			function computeNeeds(layout) {
				const hasTopo = !!layout.topology && typeof C.TopologyPanel === 'function';
				const hasTraffic = layout.monitor.some((m) => m.type === 'traffic');
				const hasRes = layout.monitor.some((m) => m.type === 'resources');
				const hasTile = (k) => layout.tiles.indexOf(k) >= 0;
				const hasDet = (k) => layout.details.indexOf(k) >= 0;
				const needClients = hasDet('clients');
				const needDevices = needClients || hasTile('devices');
				const needWireless = hasDet('wireless') || hasTile('wifi') || needDevices;
				return {
					board: !!layout.hero || hasTopo,
					interfaces: !!layout.hero || hasTopo || hasTraffic || hasDet('interfaces') || needDevices,
					netdevs: hasTraffic,
					devStats: hasTraffic,
					cpu: hasRes,
					info: hasRes || hasTopo || hasTile('load') || hasTile('uptime'),
					conntrack: hasTile('connections'),
					temps: hasRes || hasTile('temp'),
					wireless: needWireless || hasTopo,
					stations: needWireless || hasTopo,
					leases: needDevices || hasTopo,
					neighbors: needDevices || hasTopo,
					hints: needDevices || hasTopo,
					deviceRates: needClients,
					allDevices: hasTopo,
					topologyBackend: hasTopo
				};
			}

			function uplinks(ifs) {
				const wan = ifs.find((i) => i.up && hasDefaultRoute(i) && i['ipv4-address'] && i['ipv4-address'].length) ||
					ifs.find((i) => i.up && hasDefaultRoute(i)) ||
					ifs.find((i) => i.interface === 'wan');
				return { wan: wan, lan: ifs.find((i) => i.interface === 'lan') };
			}

			function buildTrafficPickerInfo() {
				const ifs = st.ifs;
				if (!ifs) return { options: [{ value: 'auto', label: t('Auto') }], groups: [], devices: [], auto: null, autoDev: null, key: 'empty' };
				const src = C.trafficSources(ifs, st.netdevs);
				const groups = src.ifaces;
				const u = uplinks(ifs);
				const auto = (u.wan && u.wan.up) ? u.wan : u.lan;
				const autoDev = auto ? (auto.l3_device || auto.device) : null;
				const grouped = src.devices.length > 0;
				const options = [{
					value: 'auto',
					label: t('Auto') + (auto ? ' · ' + (auto.interface || '').toUpperCase() + (autoDev ? ' (' + autoDev + ')' : '') : '')
				}].concat(
					groups.map((g) => ({ value: g.dev, label: g.names.join(' / ') + ' (' + g.dev + ')', group: grouped ? t('Interfaces') : null })),
					src.devices.map((d) => ({ value: d.dev, label: d.dev, group: t('Network devices') }))
				);
				const key = groups.map((g) => g.dev + '=' + g.names.join(',')).join('|') + '#' +
					src.devices.map((d) => d.dev).join(',') + '#' + autoDev;
				return { options: options, groups: groups, devices: src.devices, auto: auto, autoDev: autoDev, key: key };
			}

			function secondaryDeviceFallback() {
				if (!st.ifs) return 'br-lan';
				const src = C.trafficSources(st.ifs, st.netdevs);
				const u = uplinks(st.ifs);
				const auto = (u.wan && u.wan.up) ? u.wan : u.lan;
				const autoDev = auto ? (auto.l3_device || auto.device) : null;
				const lan = src.ifaces.find((g) => g.dev === 'br-lan') || src.ifaces.find((g) => g.dev !== autoDev) || src.devices.find((d) => d.dev !== autoDev);
				return lan ? lan.dev : 'auto';
			}

			function syncLegacyTrafficStorage(layout) {
				const first = layout.monitor.find((m) => m.type === 'traffic');
				if (first) store.set('carbon.traffic', first.source);
			}

			async function persistLayout(nextLayout) {
				const clean = L.normalize(nextLayout);
				if (hasUciSave) {
					if (L.isDefault(clean) && typeof opts.resetLayout === 'function') {
						await opts.resetLayout();
						hasRouterLayout = false;
					}
					else {
						await opts.saveLayout(clean);
						hasRouterLayout = true;
					}
					syncLegacyTrafficStorage(clean);
				}
				else {
					if (L.isDefault(clean)) {
						try { window.localStorage.removeItem('carbon.dashboard'); } catch (e) { /* ignore */ }
						store.set('carbon.traffic', 'auto');
					}
					else {
						store.set('carbon.dashboard', L.encodeAttr(clean));
						syncLegacyTrafficStorage(clean);
					}
				}
				savedLayout = L.clone(clean);
			}

			function destroyView() {
				if (view.topology) view.topology.destroy();
				view.traffic.forEach((tc) => {
					if (tc.sel) tc.sel.close(false);
					if (tc.chart) tc.chart.destroy();
				});
				view = { hero: null, topology: null, traffic: [], resources: null, tiles: {}, clients: null, wireless: null, interfaces: null };
			}

			function applyDetailSpans() {
				const items = [];
				activeLayout.details.forEach((k) => {
					const node = view[k];
					if (!node) return;
					if (k === 'wireless' && st.noRadio) {
						node.el.classList.add('hidden');
						return;
					}
					node.el.classList.remove('hidden');
					items.push({ type: k, el: node.el });
				});
				const spans = L.detailSpans(items.map((x) => x.type));
				items.forEach((x, i) => setSpan(x.el, spans[i]));
			}

			function buildHero() {
				const hostEl = h('h2', { class: 'cb-hero-title', text: '…' });
				const subEl = h('p', { class: 'cb-hero-sub' });
				const netEl = h('span', { class: 'cb-pill off', text: '…' });
				const wanEl = h('span', { class: 'cb-meta-val cb-mono', text: '—' });
				const lanEl = h('span', { class: 'cb-meta-val cb-mono', text: '—' });
				const wan6El = h('span', { class: 'cb-meta-val cb-mono cb-ip6', text: '—' });
				const wan6Item = metaItem(t('WAN IPv6'), wan6El);
				wan6Item.classList.add('hidden');
				const el = h('div', { class: 'cb-card cb-hero span-12', 'data-panel-key': 'hero' }, [
					h('div', { class: 'cb-hero-id' }, [
						heroIcon(),
						h('div', { class: 'cb-hero-text' }, [hostEl, subEl])
					]),
					h('div', { class: 'cb-hero-meta' }, [netEl, metaItem(t('WAN IP'), wanEl), wan6Item, metaItem(t('LAN IP'), lanEl)])
				]);
				dash.appendChild(el);
				view.hero = { el: el, host: hostEl, sub: subEl, net: netEl, wan: wanEl, lan: lanEl, wan6: wan6El, wan6Item: wan6Item };
			}

			function buildTopology() {
				if (typeof C.TopologyPanel !== 'function') return;
				const panel = new C.TopologyPanel({
					urls: urls,
					onFilter: (filter) => applyClientFilter(filter),
					onNavigate: (key) => { if (urls[key]) window.location.assign(urls[key]); }
				});
				dash.appendChild(panel.el);
				view.topology = panel;
			}

			function buildTraffic(monitorIndex, source, span, panelKey) {
				const rate = (label, color) => {
					const val = h('span', { class: 'cb-rate-val', html: '0<small>B/s</small>' });
					return { val: val, el: h('div', { class: 'cb-rate' }, [h('span', { class: 'cb-rate-label', style: '--c:' + color }, [h('i'), label]), val]) };
				};
				const dl = rate(t('Download'), COLORS.blue);
				const ul = rate(t('Upload'), COLORS.purple);
				const totals = h('div', { class: 'cb-totals' });
				const chartEl = h('div', { class: 'cb-chart' });
				const tc = { monitorIndex: monitorIndex, source: source, dev: null, devAlt: null, key: '', dl: dl, ul: ul, totals: totals, sel: null, chart: null, el: null };
				tc.sel = listbox({
					options: [{ value: 'auto', label: t('Auto') }], value: source || 'auto',
					label: t('Traffic interface'), className: 'cb-traffic-select', matchWidth: true,
					onChange: (v) => {
						tc.source = v;
						if (activeLayout.monitor[monitorIndex] && activeLayout.monitor[monitorIndex].type === 'traffic')
							activeLayout.monitor[monitorIndex].source = v;
						if (drawer) {
							if (drawer.isSaving()) return;
							if (drawer.draft.monitor[monitorIndex] && drawer.draft.monitor[monitorIndex].type === 'traffic')
								drawer.draft.monitor[monitorIndex].source = v;
							drawer.sync();
						}
						else {
							persistLayout(activeLayout).catch(() => {
								if (!hasRouterLayout) syncLegacyTrafficStorage(activeLayout);
							});
						}
						syncTrafficCards();
						fast();
					}
				});
				tc.el = card('cb-traffic span-' + span, t('Live Traffic'), tc.sel.el, [
					h('div', { class: 'cb-rates' }, [dl.el, ul.el, totals]),
					chartEl,
					h('div', { class: 'cb-chart-foot' }, [h('span', { text: t('2 min ago') }), h('span', { text: t('Now') })])
				]);
				tc.el.dataset.panelKey = panelKey;
				dash.appendChild(tc.el);
				tc.chart = new AreaChart(chartEl, {
					points: 60, interval: 2,
					series: [{ color: COLORS.blue, label: t('Download') }, { color: COLORS.purple, label: t('Upload') }]
				});
				view.traffic.push(tc);
			}

			function buildResources(span) {
				const ringCpu = h('div'), ringMem = h('div'), ringDisk = h('div');
				const memTitle = h('span');
				const membar = h('div', { class: 'cb-membar' });
				const memLegend = h('div', { class: 'cb-legend' });
				const kv = h('ul', { class: 'cb-kv' });
				const el = card('cb-resources span-' + span, t('Resources'), null, [
					h('div', { class: 'cb-res-body' }, [
						h('div', { class: 'cb-rings' }, [ringCpu, ringMem, ringDisk]),
						h('div', null, [
							h('div', { class: 'cb-membar-wrap' }, [
								h('div', { class: 'cb-membar-title' }, [t('Memory'), memTitle]),
								membar, memLegend
							]),
							kv
						])
					])
				]);
				el.dataset.panelKey = 'resources';
				dash.appendChild(el);
				view.resources = {
					el: el, memTitle: memTitle, membar: membar, memLegend: memLegend, kv: kv,
					rCpu: new Ring(ringCpu, { color: COLORS.blue, label: t('CPU') }),
					rMem: new Ring(ringMem, { color: COLORS.orange, label: t('Memory') }),
					rDisk: new Ring(ringDisk, { color: COLORS.purple, label: t('Storage') })
				};
			}

			function buildTile(type, span, wideMobile) {
				const meta = {
					devices: { icon: 'laptop', color: 'green', label: deviceTitle() },
					connections: { icon: 'link', color: 'teal', label: t('Connections') },
					load: { icon: 'pulse', color: 'indigo', label: t('Load') },
					uptime: { icon: 'clock', color: 'orange', label: t('Uptime') },
					wifi: { icon: 'wifi', color: 'blue', label: t('Wi-Fi') },
					temp: { icon: 'thermo', color: 'orange', label: t('Temperature') }
				}[type];
				const ico = h('span', { class: 'cb-ico', style: '--c:' + COLORS[meta.color], html: icon(meta.icon) });
				const val = h('div', { class: 'cb-tile-val', text: '—' });
				const sub = h('div', { class: 'cb-tile-sub' });
				const extra = h('div');
				const el = h('div', { class: 'cb-card cb-tile cb-tile-' + type + ' span-' + span + (wideMobile ? ' cb-tile-wide' : ''), 'data-panel-key': 'tile:' + type }, [
					h('div', { class: 'cb-tile-head' }, [ico, meta.label]),
					h('div', { class: 'cb-tile-row' }, [val, extra]),
					sub
				]);
				let bar = null, spark = null;
				if (type === 'connections') {
					bar = h('div', { class: 'cb-mini-bar', style: '--c:' + COLORS.teal }, h('i'));
					sub.parentNode.insertBefore(bar, sub);
				}
				dash.appendChild(el);
				if (type === 'load') spark = new Sparkline(extra, { color: COLORS.indigo, points: 30, initial: st.loadHistory });
				view.tiles[type] = { el: el, ico: ico, val: val, sub: sub, extra: extra, bar: bar, spark: spark };
			}

			function buildClients() {
				const count = h('span', { class: 'cb-count' });
				const filterChipText = h('span', { class: 'cb-filter-chip-text' });
				const filterChip = h('button', { type: 'button', class: 'cb-filter-chip', 'aria-label': t('Clear filter'), title: t('Clear filter') }, [
					filterChipText,
					h('span', { class: 'cb-filter-chip-x', html: icon('close') })
				]);
				filterChip.addEventListener('click', () => { st.clientFilter = null; st.showAll = false; paintClients(); });
				const filterBar = h('div', { class: 'cb-filter-bar hidden' }, [filterChip]);
				const list = h('ul', { class: 'cb-list' });
				const more = h('button', { type: 'button', class: 'cb-more hidden' });
				const rateNote = h('p', { class: 'cb-device-rate-note hidden', title: t('Device speeds use existing traffic statistics. Only traffic observed by this router is included.') });
				more.addEventListener('click', () => { st.showAll = !st.showAll; paintClients(); });
				const el = h('div', { class: 'cb-card cb-clients span-12', 'data-panel-key': 'detail:clients' }, [
					h('div', { class: 'cb-card-head' }, [h('h3', null, [deviceTitle(), count]), manage(urls.devices)]),
					filterBar, rateNote, list, more
				]);
				dash.appendChild(el);
				view.clients = { el: el, count: count, filterBar: filterBar, filterChip: filterChip, filterChipText: filterChipText, list: list, more: more, rateNote: rateNote, rateNodes: new Map() };
			}

			function buildWireless() {
				const count = h('span', { class: 'cb-count' });
				const list = h('ul', { class: 'cb-list' });
				const el = h('div', { class: 'cb-card cb-wireless span-6' + (st.noRadio ? ' hidden' : ''), 'data-panel-key': 'detail:wireless' }, [
					h('div', { class: 'cb-card-head' }, [h('h3', null, [t('Wireless'), count]), manage(urls.wireless)]),
					list
				]);
				dash.appendChild(el);
				view.wireless = { el: el, count: count, list: list };
			}

			function buildInterfaces() {
				const list = h('ul', { class: 'cb-list' });
				const el = h('div', { class: 'cb-card cb-interfaces span-6', 'data-panel-key': 'detail:interfaces' }, [
					h('div', { class: 'cb-card-head' }, [h('h3', null, t('Interfaces')), manage(urls.network)]),
					list
				]);
				dash.appendChild(el);
				view.interfaces = { el: el, list: list };
			}

			/* ---------------- painters (pure render from cached st into active view) ---------------- */
			function paintBoard() {
				if (!view.hero || !st.board) return;
				view.hero.host.textContent = st.board.hostname || 'OpenWrt';
				view.hero.sub.textContent = [opts.deviceLabel || C.deviceLabel(st.board), st.board.release && st.board.release.description].filter(Boolean).join(' · ');
			}

			function paintTopology() {
				if (!view.topology || !C.topologyModel || !st.fetched.ifs) return;
				const model = C.topologyModel.build({
					board: st.board, deviceLabel: opts.deviceLabel || '', info: st.info, ifs: st.ifs, devs: st.allDevs,
					wireless: st.wireless, stations: st.stations, devices: st.devices,
					fdb: st.fdb, crowded: st.fdbCrowded, switches: st.fdbSwitches,
					routes: st.routes, gateways: st.gateways, devRates: st.topoRates
				});
				const macs = model.wired && Array.isArray(model.wired.macs) ? model.wired.macs : null;
				const nextKey = macs ? macs.join(',') : '';
				const changed = (!!macs !== !!st.wiredMacs) || nextKey !== st.wiredMacKey;
				st.wiredMacs = macs ? new Set(macs) : null;
				st.wiredMacKey = nextKey;
				view.topology.render(model);
				if (changed && st.clientFilter && st.clientFilter.type === 'wired') paintClients();
			}

			function matchesClientFilter(d, f) {
				if (!f) return true;
				if (f.type === 'ssid') return !!(f.ifname && d.wifi && d.wifiIfname === f.ifname);
				if (f.type === 'radio') return !!(d.wifi && Array.isArray(f.ifnames) && f.ifnames.indexOf(d.wifiIfname) >= 0);
				if (f.type === 'wired') {
					if (d.wifi || d.gateway) return false;
					return st.wiredMacs ? st.wiredMacs.has(String(d.macaddr || '').toLowerCase()) : true;
				}
				if (f.type === 'port') return !!(f.port && !d.wifi && !d.gateway && d.port === f.port);
				return true;
			}

			function applyClientFilter(filter) {
				if (!view.clients) {
					if (urls.devices) window.location.assign(urls.devices);
					return;
				}
				st.clientFilter = filter || null;
				st.showAll = false;
				paintClients();
				if (typeof view.clients.el.scrollIntoView === 'function')
					view.clients.el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
				if (!reducedMotion()) {
					view.clients.el.classList.remove('cb-card-flash');
					void view.clients.el.offsetWidth;
					view.clients.el.classList.add('cb-card-flash');
				}
			}

			function paintHeroNet() {
				if (!view.hero || !st.ifs) return;
				const ifs = st.ifs;
				const u = uplinks(ifs);
				const online = ifs.some((i) => i.up && hasDefaultRoute(i));
				view.hero.net.className = 'cb-pill ' + (online ? 'ok' : 'bad');
				view.hero.net.textContent = online ? t('Online') : t('Offline');
				const wv4 = u.wan && (u.wan['ipv4-address'] || [])[0];
				view.hero.wan.textContent = wv4 ? wv4.address : '—';
				const lv4 = u.lan && (u.lan['ipv4-address'] || [])[0];
				view.hero.lan.textContent = lv4 ? lv4.address : '—';
				const v6 = C.wanIPv6(ifs);
				view.hero.wan6Item.classList.toggle('hidden', !v6);
				view.hero.wan6.textContent = v6 ? v6.address : '—';
				view.hero.wan6.title = v6 ? v6.address + (v6.mask ? '/' + v6.mask : '') : '';
			}

			function paintTrafficCardTrack(tc, dev) {
				const tr = dev ? st.devTrack.get(dev) : null;
				if (tr) {
					tc.chart.setData(tr.series);
					setRate(tc.dl, tr.lastRates ? tr.lastRates[0] : 0);
					setRate(tc.ul, tr.lastRates ? tr.lastRates[1] : 0);
					if (tr.lastTotals)
						tc.totals.innerHTML = esc(t('Since boot')) + '<br>↓ <b>' + esc(fmt.bytesStr(tr.lastTotals.rx)) + '</b> &nbsp; ↑ <b>' + esc(fmt.bytesStr(tr.lastTotals.tx)) + '</b>';
					else tc.totals.innerHTML = '';
				}
				else {
					tc.chart.reset();
					setRate(tc.dl, 0);
					setRate(tc.ul, 0);
					tc.totals.innerHTML = '';
				}
			}

			/*
			 * traffic source: "auto" follows the uplink (the L3 device, e.g. pppoe-wan),
			 * or an interface / network device the user picked. The physical port
			 * below the uplink is not chosen automatically: on xPON it also carries
			 * IPTV and management VLANs, but on a one-armed router it carries LAN too.
			 */
			function syncTrafficCards() {
				if (!st.ifs || !view.traffic.length) return;
				const info = buildTrafficPickerInfo();
				view.traffic.forEach((tc) => {
					const pick = info.groups.find((g) => g.dev === tc.source) || info.devices.find((d) => d.dev === tc.source);
					const val = pick ? pick.dev : 'auto';
					if (info.key !== tc.key) {
						tc.key = info.key;
						tc.sel.setOptions(info.options, val);
					}
					else tc.sel.set(val);
					const dev = pick ? pick.dev : info.autoDev;
					const devAlt = pick ? pick.alt : (info.auto ? info.auto.device : null);
					if (dev !== tc.dev) {
						tc.dev = dev;
						tc.devAlt = devAlt;
						paintTrafficCardTrack(tc, dev);
					}
					else tc.devAlt = devAlt;
				});
			}

			function paintIfaces() {
				if (!view.interfaces || !st.fetched.ifs) return;
				const list = st.ifs;
				view.interfaces.list.innerHTML = '';
				if (!list) { view.interfaces.list.appendChild(h('li', { class: 'cb-empty', text: t('Unavailable') })); return; }
				list.filter((i) => i.interface !== 'loopback').forEach((i) => {
					const v4 = (i['ipv4-address'] || [])[0];
					const v6 = (i['ipv6-address'] || [])[0] || ((i['ipv6-prefix-assignment'] || [])[0] || {})['local-address'];
					const addr = v4 ? v4.address + '/' + v4.mask : (v6 ? v6.address + '/' + v6.mask : '');
					const proto = PROTO[i.proto] ? t(PROTO[i.proto]) : (i.proto || '').toUpperCase();
					const up = !!i.up;
					view.interfaces.list.appendChild(h('li', null, [
						h('span', { class: 'cb-ico', style: '--c:' + (up ? (hasDefaultRoute(i) ? COLORS.green : COLORS.teal) : COLORS.gray), html: icon('globe') }),
						h('div', { class: 'cb-list-main' }, [
							h('span', { class: 'cb-list-title', text: (i.interface || '').toUpperCase() }),
							h('span', { class: 'cb-list-sub' }, [proto, addr ? ' · ' : '', addr ? h('span', { class: 'cb-mono', text: addr }) : null])
						]),
						h('span', { class: 'cb-pill sm ' + (up ? 'ok' : 'off'), text: up ? t('Connected') : t('Not connected') })
					]));
				});
			}

			function paintDeviceRates() {
				if (!view.clients) return;
				const data = st.rateData;
				view.clients.rateNote.classList.toggle('hidden', !st.rateSeen);
				view.clients.rateNote.textContent = t('Device speeds') + ' · ' + (st.rateSource ? st.rateSource + ' · ' : '') + (!data ? t('Unavailable') :
					(data.seconds == null ? t('Waiting for next sample') : t('%d s average', Math.round(data.seconds))));
				view.clients.rateNodes.forEach((nodes, mac) => {
					nodes.row.classList.toggle('hidden', !st.rateSeen);
					const rate = data && data.rates.get(mac);
					const text = (v) => v == null ? '—' : fmt.bytes(v, true).join(' ');
					nodes.down.textContent = '↓ ' + text(rate && rate.down);
					nodes.up.textContent = '↑ ' + text(rate && rate.up);
					nodes.down.setAttribute('aria-label', t('Download') + ' ' + text(rate && rate.down));
					nodes.up.setAttribute('aria-label', t('Upload') + ' ' + text(rate && rate.up));
				});
			}

			function paintClients() {
				if (!st.fetched.devices) return;
				const list = st.devices;
				if (view.tiles.devices) {
					view.tiles.devices.val.textContent = list ? String(list.length) : '—';
					view.tiles.devices.sub.textContent = st.wifiCount != null ? t('%d on Wi-Fi', st.wifiCount) :
						(list ? t('Known to this router') : t('Unavailable'));
				}
				if (!view.clients) return;
				view.clients.list.innerHTML = '';
				view.clients.rateNodes.clear();
				const filter = st.clientFilter;
				view.clients.filterBar.classList.toggle('hidden', !filter);
				if (filter) {
					view.clients.filterChipText.textContent = filter.label || '';
					view.clients.filterChip.setAttribute('aria-label', filter.label ? t('Clear filter') + ': ' + filter.label : t('Clear filter'));
				}
				if (!list) {
					view.clients.count.textContent = '';
					view.clients.list.appendChild(h('li', { class: 'cb-empty', text: t('Unavailable') }));
					view.clients.more.classList.add('hidden');
					return;
				}
				const filtered = filter ? list.filter((d) => matchesClientFilter(d, filter)) : list;
				view.clients.count.textContent = filter ? filtered.length + ' / ' + list.length : String(list.length);
				if (!list.length) {
					view.clients.list.appendChild(h('li', { class: 'cb-empty', text: t('No devices yet') }));
				}
				else if (filter && !filtered.length) {
					const showAllBtn = h('button', { type: 'button', class: 'cb-card-link cb-topo-all-btn', text: t('Show all devices') });
					showAllBtn.addEventListener('click', () => { st.clientFilter = null; st.showAll = false; paintClients(); });
					view.clients.list.appendChild(h('li', { class: 'cb-empty' }, [
						h('span', { text: t('No matching devices') }),
						showAllBtn
					]));
				}
				const cols = typeof getComputedStyle === 'function' ? String(getComputedStyle(view.clients.list).gridTemplateColumns || '') : '';
				const collapsed = cols.trim().split(/\s+/).filter(Boolean).length > 1 ? 12 : 8;
				const limit = st.showAll ? filtered.length : collapsed;
				filtered.slice(0, limit).forEach((l) => {
					const id = C.identify(l.hostname, l.macaddr);
					const kind = id.brand ? id.brand.n : (id.type ? t(TYPE_LABEL[id.type]) : null);
					const name = l.hostname || (kind ? t('%s device', kind) : t('Unknown device'));
					let lease = '';
					if (l.gateway) lease = t('Gateway');
					else if (l.lease) {
						lease = t('DHCP lease');
						if (l.expires > 0) lease += ' · ' + t('%s left', fmt.duration(l.expires));
					}
					else if (l.active && !l.wifi) lease = t('Neighbor entry');
					const wifi = l.wifi ? [l.wifi.band, l.wifi.signal != null ? l.wifi.signal + ' dBm' : null].filter(Boolean).join(' · ') : '';
					const down = h('span', { class: 'cb-device-rate', title: t('Download') });
					const up = h('span', { class: 'cb-device-rate', title: t('Upload') });
					const speeds = h('span', { class: 'cb-device-rates hidden' }, [down, up]);
					view.clients.rateNodes.set(l.macaddr, { row: speeds, down: down, up: up });
					view.clients.list.appendChild(h('li', null, [
						deviceAvatar(l, id),
						h('div', { class: 'cb-list-main' }, [
							h('span', { class: 'cb-list-title', text: name }),
							h('span', { class: 'cb-list-sub' }, [
								kind ? h('span', { class: 'cb-kind', text: kind }) : null,
								h('span', { class: 'cb-mono', text: l.ipaddr || l.ip6addr || '' })
							]),
							speeds
						]),
						h('div', { class: 'cb-list-aside' }, [
							h('span', { class: 'cb-mono cb-hide-sm', text: (l.macaddr || '').toUpperCase() }),
							h('span', null, [
								l.wifi ? h('span', { class: 'cb-tag cb-tag-wifi', title: t('Connected over Wi-Fi') + (wifi ? ' · ' + wifi : ''), 'aria-label': wifi || t('Wi-Fi'), html: icon('wifi') + '<span class="cb-tag-text">' + esc(wifi || t('Wi-Fi')) + '</span>' }) : null,
								id.priv ? h('span', { class: 'cb-tag', title: t('Randomised MAC address'), text: t('Private') }) : null,
								lease ? h('span', { class: 'cb-device-source', text: lease }) : null
							])
						])
					]));
				});
				if (filtered.length > collapsed) {
					view.clients.more.classList.remove('hidden');
					view.clients.more.textContent = st.showAll ? t('Show less') : t('Show all %d devices', filtered.length);
				}
				else view.clients.more.classList.add('hidden');
				paintDeviceRates();
			}

			function clientCountLabel(n) {
				return n === 1 ? t('%d device', 1) : t('%d devices', n);
			}

			function paintWireless() {
				if (!st.fetched.wireless) return;
				const w = st.wireless;
				const summary = C.wirelessSummary(w, st.stations);
				const rows = summary.rows;
				const active = rows.filter((x) => x.on);
				const total = summary.totalClients != null ? summary.totalClients : st.wifiCount;
				applyDetailSpans();
				if (view.wireless && !st.noRadio) {
					view.wireless.count.textContent = (active.length && total != null) ? String(total) : '';
					view.wireless.list.innerHTML = '';
					if (!rows.length) view.wireless.list.appendChild(h('li', { class: 'cb-empty', text: w ? t('Off') : t('Unavailable') }));
					else rows.forEach((x) => {
						const name = x.ssid || t('Hidden network');
						const head = h('span', { class: 'cb-list-title cb-wifi-head' }, [
							h('span', { class: 'cb-wifi-ssid', text: name }),
							x.band ? h('span', { class: 'cb-band' + (x.bandKey ? ' cb-band-' + x.bandKey : ''), text: x.band }) : null
						]);
						const aside = h('div', { class: 'cb-list-aside cb-wifi-aside' }, [
							x.on && x.clients != null ? h('span', { class: 'cb-wifi-clients', text: clientCountLabel(x.clients) }) : null,
							h('span', { class: 'cb-pill sm ' + (x.on ? 'ok' : 'off'), text: x.on ? t('On') : t('Off') })
						]);
						view.wireless.list.appendChild(h('li', null, [
							h('span', { class: 'cb-ico', style: '--c:' + (x.on ? COLORS.blue : COLORS.gray), html: icon('wifi') }),
							h('div', { class: 'cb-list-main' }, [
								head,
								x.meta ? h('span', { class: 'cb-list-sub', text: x.meta }) : null
							]),
							aside
						]));
					});
				}
				if (view.tiles.wifi) {
					const tw = view.tiles.wifi;
					if (!w) {
						tw.val.textContent = '—';
						tw.sub.textContent = t('Unavailable');
						tw.el.title = '';
					}
					else if (st.noRadio) {
						tw.val.textContent = '—';
						tw.sub.textContent = t('No wireless');
						tw.el.title = '';
					}
					else {
						if (!active.length) {
							const radioBands = [];
							Object.keys(w).sort().forEach((k) => {
								const r = w[k] || {}, b = radioBand(r.config, r.iwinfo);
								if (b && radioBands.indexOf(b) < 0) radioBands.push(b);
							});
							tw.val.textContent = t('Off');
							tw.sub.textContent = rows.length ? rows.map((x) => x.ssid || t('Hidden network')).slice(0, 2).join(' · ') : radioBands.slice(0, 2).join(' · ');
						}
						else {
							tw.val.textContent = total != null ? String(total) : t('On');
							const shown = active.length > 3 ? active.slice(0, 2) : active;
							const list = h('div', { class: 'cb-wifi-rows' }, shown.map((x) => h('div', { class: 'cb-wifi-row' }, [
								h('span', { class: 'cb-wifi-row-head' }, [
									h('span', { class: 'cb-wifi-row-ssid', text: x.ssid || t('Hidden network') }),
									x.band ? h('span', { class: 'cb-band' + (x.bandKey ? ' cb-band-' + x.bandKey : '') + ' cb-wifi-row-band', text: x.band }) : null
								]),
								x.clients != null ? h('span', { class: 'cb-wifi-row-count', text: String(x.clients) }) : null
							])));
							if (active.length > 3)
								list.appendChild(h('div', { class: 'cb-wifi-row cb-wifi-row-more', text: t('+%d more', active.length - 2) }));
							tw.sub.innerHTML = '';
							tw.sub.appendChild(list);
						}
						tw.el.title = rows.map((x) => {
							const name = x.ssid || t('Hidden network');
							return [
								name + (x.sub ? ' (' + x.sub + ')' : ''),
								x.on && x.clients != null ? clientCountLabel(x.clients) : null,
								x.on ? t('On') : t('Off')
							].filter(Boolean).join(' · ');
						}).join('\n');
					}
				}
			}

			function paintCpu() {
				if (!view.resources || !st.fetched.cpu) return;
				if (st.cpuPct != null) view.resources.rCpu.set(st.cpuPct, st.cpuCores ? t('%d cores', st.cpuCores) : '');
				else if (!st.prevCpu) view.resources.rCpu.set(null, t('Unavailable'));
			}

			function loadTooltip(load) {
				const l = load.map((x) => (x / 65536).toFixed(2));
				return st.cpuCores > 0
					? t('1 / 5 / 15 min load: %s · %s · %s (%d cores)', l[0], l[1], l[2], st.cpuCores)
					: t('1 / 5 / 15 min load: %s · %s · %s', l[0], l[1], l[2]);
			}

			function paintKv() {
				if (!view.resources) return;
				const kv = view.resources.kv;
				kv.innerHTML = '';
				if (st.info && Array.isArray(st.info.load) && st.info.load.length >= 3) {
					const load1 = st.info.load[0] / 65536;
					const status = C.loadStatus(load1, st.cpuCores);
					kv.appendChild(h('li', { class: 'cb-kv-help', title: loadTooltip(st.info.load) }, [
						h('span', { text: t('Load average') }),
						h('span', { class: 'cb-load-val' }, [
							h('span', { class: 'cb-mono', text: load1.toFixed(2) }),
							status ? h('span', { class: 'cb-load-badge ' + status.level, text: t(status.label) }) : null
						])
					]));
				}
				if (st.temps && st.temps.length) {
					const items = fmt.sensors(st.temps);
					const all = items.map((x) => x.tip).join('\n');
					items.slice(0, 3).forEach((x) => {
						const label = items.length > 1 && x.label ? t('Temperature') + ' · ' + x.label : t('Temperature');
						kv.appendChild(h('li', { title: all }, [h('span', { text: label }), h('span', { text: x.temp })]));
					});
				}
			}

			function paintInfo() {
				if (!st.fetched.info) return;
				const info = st.info;
				if (view.resources) {
					if (info) {
						const m = info.memory || {};
						if (m.total) {
							const avail = m.available != null ? m.available : (m.free || 0) + (m.buffered || 0) + (m.cached || 0);
							const used = Math.max(0, m.total - avail);
							const cache = Math.min(Math.max(0, m.total - used), (m.buffered || 0) + (m.cached || 0));
							const free = Math.max(0, m.total - used - cache);
							view.resources.rMem.set(used / m.total * 100, fmt.pair(used, m.total));
							view.resources.memTitle.textContent = fmt.bytesStr(m.total);
							view.resources.membar.innerHTML = '';
							[[used, COLORS.orange, t('Used')], [cache, COLORS.yellow, t('Cache')], [free, 'var(--cb-fill)', t('Free')]].forEach((s) => {
								view.resources.membar.appendChild(h('i', { style: '--c:' + s[1] + ';flex-basis:' + (s[0] / m.total * 100).toFixed(2) + '%' }));
							});
							view.resources.memLegend.innerHTML = '';
							[[used, COLORS.orange, t('Used')], [cache, COLORS.yellow, t('Cache')], [free, 'var(--cb-gray)', t('Free')]].forEach((s) => {
								view.resources.memLegend.appendChild(h('span', { style: '--c:' + s[1] }, [h('i'), s[2] + ' ' + fmt.bytesStr(s[0])]));
							});
						}
						const root = info.root || {};
						if (root.total) {
							const used = root.used != null ? root.used : root.total - root.free;
							view.resources.rDisk.set(used / root.total * 100, fmt.pair(used * 1024, root.total * 1024));
						}
						else view.resources.rDisk.set(null, t('Unavailable'));
					}
					else {
						view.resources.rMem.set(null, t('Unavailable'));
						view.resources.rDisk.set(null, t('Unavailable'));
					}
				}
				if (info && Array.isArray(info.load) && info.load.length >= 3 && view.tiles.load) {
					const l = info.load.map((x) => (x / 65536).toFixed(2));
					view.tiles.load.val.textContent = l[0];
					view.tiles.load.sub.textContent = t('1 min average');
					view.tiles.load.el.title = loadTooltip(info.load);
				}
				if (info && info.uptime != null && view.tiles.uptime) {
					view.tiles.uptime.val.textContent = fmt.duration(info.uptime);
					view.tiles.uptime.sub.textContent = t('Since %s', fmt.since(info.uptime));
				}
				paintKv();
			}

			function paintConntrack() {
				if (!view.tiles.connections || !st.fetched.conntrack) return;
				const ct = st.conntrack;
				if (ct && ct[0] != null) {
					const n = parseInt(ct[0], 10), max = parseInt(ct[1], 10);
					view.tiles.connections.val.textContent = fmt.num(n);
					view.tiles.connections.sub.textContent = max ? t('of %s max', fmt.num(max)) : '';
					view.tiles.connections.bar.firstChild.style.width = max ? clamp(n / max * 100, 1, 100).toFixed(1) + '%' : '0';
				}
				else view.tiles.connections.sub.textContent = t('Unavailable');
			}

			function paintTemps() {
				if (!st.fetched.temps) return;
				paintKv();
				if (!view.tiles.temp) return;
				const tt = view.tiles.temp;
				const items = fmt.sensors(st.temps);
				if (!items.length) {
					tt.val.textContent = '—';
					tt.sub.textContent = t('Unavailable');
					tt.el.title = '';
					return;
				}
				const top = items[0], deg = top.value / 1000;
				tt.ico.style.setProperty('--c', deg >= 75 ? COLORS.red : COLORS.orange);
				tt.val.innerHTML = esc(deg.toFixed(1)) + '<small>°C</small>';
				const name = top.label || t('Temperature');
				tt.sub.textContent = items.length > 1 ? name + ' (+' + (items.length - 1) + ')' : name;
				tt.el.title = items.map((x) => x.tip).join('\n');
			}

			/* ---------------- grid mount & live layout apply ---------------- */
			let hasRendered = false;
			let ghostLayer = null;

			function renderLayout(layout, animate) {
				const isUpdate = hasRendered;
				hasRendered = true;
				const doAnim = !!(animate && isUpdate && canWaapi());
				const reduce = doAnim && reducedMotion();

				if (ghostLayer) { ghostLayer.remove(); ghostLayer = null; }

				const scrollX = window.scrollX;
				const scrollY = window.scrollY;
				const prevH = dash.offsetHeight;
				const prevMap = new Map();

				if (doAnim) {
					const dashRect = dash.getBoundingClientRect();
					dash.querySelectorAll(':scope > .cb-card:not(.hidden)[data-panel-key]').forEach((el) => {
						const r = el.getBoundingClientRect();
						if (!r.width || !r.height) return;
						prevMap.set(el.dataset.panelKey, {
							left: r.left - dashRect.left,
							top: r.top - dashRect.top,
							width: r.width,
							height: r.height,
							el: el
						});
					});
				}

				if (prevH) dash.style.minHeight = prevH + 'px';
				if (isUpdate) dash.classList.add('cb-dash-live');
				try {
					activeLayout = L.normalize(layout);
					destroyView();
					dash.innerHTML = '';

					if (activeLayout.hero) buildHero();
					activeLayout.sections.forEach((sec) => {
						if (sec === 'topology' && activeLayout.topology) {
							buildTopology();
						}
						else if (sec === 'monitor' && activeLayout.monitor.length) {
							const spans = L.monitorSpans(activeLayout.monitor);
							const seenSrc = Object.create(null);
							activeLayout.monitor.forEach((m, i) => {
								if (m.type === 'traffic') {
									const src = m.source || 'auto';
									const occ = seenSrc[src] || 0;
									seenSrc[src] = occ + 1;
									buildTraffic(i, src, spans[i], 'traffic:' + src + '#' + occ);
								}
								else if (m.type === 'resources') buildResources(spans[i]);
							});
						}
						else if (sec === 'tiles' && activeLayout.tiles.length) {
							const spans = L.tileSpans(activeLayout.tiles.length);
							const odd = activeLayout.tiles.length % 2 === 1;
							activeLayout.tiles.forEach((k, i) => buildTile(k, spans[i], odd && i === activeLayout.tiles.length - 1));
						}
						else if (sec === 'details' && activeLayout.details.length) {
							activeLayout.details.forEach((k) => {
								if (k === 'clients') buildClients();
								else if (k === 'wireless') buildWireless();
								else if (k === 'interfaces') buildInterfaces();
							});
							applyDetailSpans();
						}
					});

					if (!view.clients || !view.topology) {
						st.clientFilter = null;
						st.showAll = false;
					}
					if (!computeNeeds(activeLayout).topologyBackend) {
						if (st.fetched.topoBackend || st.fdb || st.routes || st.gateways || st.topoBackendInFlight) {
							clearTopoBackend();
							if (st.fetched.devices) recomputeDevices();
						}
					}

					paintBoard();
					paintHeroNet();
					paintTopology();
					syncTrafficCards();
					paintIfaces();
					paintClients();
					paintWireless();
					paintCpu();
					paintInfo();
					paintConntrack();
					paintTemps();
				}
				finally {
					dash.style.minHeight = '';
				}
				if (window.scrollX !== scrollX || window.scrollY !== scrollY)
					window.scrollTo(scrollX, scrollY);

				if (!doAnim || !prevMap.size) return;

				const newDashRect = dash.getBoundingClientRect();
				const nextKeys = new Set();
				let enterIdx = 0;

				dash.querySelectorAll(':scope > .cb-card:not(.hidden)[data-panel-key]').forEach((el) => {
					const key = el.dataset.panelKey;
					nextKeys.add(key);
					const prev = prevMap.get(key);
					if (!prev) {
						const delay = Math.min(enterIdx * 28, 112);
						enterIdx++;
						const kf = reduce
							? [{ opacity: 0 }, { opacity: 1 }]
							: [{ opacity: 0, transform: 'translate3d(0,10px,0) scale(0.96)' }, { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' }];
						const anim = el.animate(kf, { duration: reduce ? 140 : 240, delay: delay, easing: EASE_OUT, fill: delay ? 'backwards' : 'none' });
						if (anim && view.topology && el === view.topology.el)
							anim.onfinish = () => { if (view.topology) view.topology.scheduleWires(); };
						return;
					}
					if (reduce) return;
					const nr = el.getBoundingClientRect();
					const newLeft = nr.left - newDashRect.left;
					const newTop = nr.top - newDashRect.top;
					const newRight = newLeft + nr.width;
					const prevRight = prev.left + prev.width;
					const dy = prev.top - newTop;
					const dw = nr.width - prev.width;

					if (dw > 24) {
						const clipL = Math.max(0, prev.left - newLeft);
						const clipR = Math.max(0, newRight - prevRight);
						if (clipL + clipR < nr.width - 20) {
							el.animate([
								{ transform: 'translate3d(0,' + dy + 'px,0)', clipPath: 'inset(0 ' + clipR + 'px 0 ' + clipL + 'px round 18px)' },
								{ transform: 'translate3d(0,0,0)', clipPath: 'inset(0 0 0 0 round 18px)' }
							], { duration: 260, easing: EASE_OUT });
							return;
						}
					}

					let dx = prev.left - newLeft;
					if (dw < -24 && newLeft >= prev.left - 2 && newRight <= prevRight + 2) dx = 0;
					else if (Math.abs(dw) > 24) dx = clamp(dx, -newLeft, Math.max(0, newDashRect.width - newRight));

					if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
						el.animate([
							{ transform: 'translate3d(' + dx + 'px,' + dy + 'px,0)' },
							{ transform: 'translate3d(0,0,0)' }
						], { duration: 260, easing: EASE_OUT });
					}
				});

				const leaving = [];
				prevMap.forEach((prev, key) => { if (!nextKeys.has(key)) leaving.push(prev); });
				if (leaving.length) {
					const layer = h('div', { class: 'cb-dash-ghosts', 'aria-hidden': 'true', inert: '' });
					ghostLayer = layer;
					dash.insertBefore(layer, dash.firstChild);
					let pending = leaving.length;
					const done = () => {
						pending--;
						if (pending <= 0) {
							layer.remove();
							if (ghostLayer === layer) ghostLayer = null;
						}
					};
					leaving.forEach((prev) => {
						const ghost = prev.el.cloneNode(true);
						ghost.removeAttribute('data-panel-key');
						ghost.setAttribute('inert', '');
						ghost.classList.remove(
							'cb-topology', 'cb-traffic', 'cb-wireless', 'cb-interfaces',
							'cb-tile-devices', 'cb-tile-connections', 'cb-tile-load', 'cb-tile-uptime', 'cb-tile-wifi', 'cb-tile-temp'
						);
						ghost.classList.add('cb-card-leaving');
						ghost.style.left = prev.left + 'px';
						ghost.style.top = prev.top + 'px';
						ghost.style.width = prev.width + 'px';
						ghost.style.height = prev.height + 'px';
						layer.appendChild(ghost);
						const kf = reduce
							? [{ opacity: 1 }, { opacity: 0 }]
							: [{ opacity: 1, transform: 'translate3d(0,0,0) scale(1)' }, { opacity: 0, transform: 'translate3d(0,6px,0) scale(0.95)' }];
						const anim = ghost.animate(kf, { duration: reduce ? 120 : 180, easing: EASE_OUT, fill: 'forwards' });
						anim.onfinish = done;
						anim.oncancel = done;
					});
				}
			}

			function ensureFreshForLayout() {
				const needs = computeNeeds(activeLayout);
				if (needs.board && !st.board) safe(P.board).then((b) => { if (b) { st.board = b; paintBoard(); paintTopology(); } });
				if ((needs.interfaces && !st.fetched.ifs) || (needs.leases && !st.fetched.devices) ||
					(needs.wireless && !st.fetched.wireless) || (needs.stations && !st.fetched.stations) ||
					(needs.allDevices && !st.allDevs && typeof P.allDevices === 'function'))
					slow();
				if (needs.topologyBackend && !st.fetched.topoBackend && Date.now() >= st.topoBackendRetryAt &&
					(typeof P.topologyWired === 'function' || typeof P.topologyRoutes === 'function'))
					pollTopologyBackend();
				if ((needs.info && !st.fetched.info) || (needs.conntrack && !st.fetched.conntrack) || (needs.temps && !st.fetched.temps))
					mid();
				if ((needs.cpu && !st.fetched.cpu) || (needs.devStats && view.traffic.some((tc) => tc.dev && !st.devTrack.has(tc.dev))) ||
					(needs.allDevices && !st.topoPrevDevs && typeof P.allDevices === 'function'))
					fast();
				if (needs.deviceRates && typeof P.deviceTraffic === 'function' && !st.rateSeen)
					readDeviceRates();
			}

			/* ---------------- polling (demand-driven by activeLayout) ---------------- */
			async function readDeviceRates() {
				if (!computeNeeds(activeLayout).deviceRates) return;
				if (Date.now() < st.rateNext) return;
				const generation = st.rateGeneration;
				const sample = await safe(P.deviceTraffic);
				if (generation !== st.rateGeneration) return;
				const now = Date.now();
				// Responses arriving after the page is hidden cannot establish a baseline.
				st.rateData = deviceRates.update(document.hidden ? null : sample, now);
				if (st.rateData) {
					st.rateSeen = true;
					st.rateSource = st.rateData.source === 'nftables' ? 'nftables' : '';
				}
				st.rateNext = now + (st.rateData ? st.rateData.interval : 60) * 1000;
				paintDeviceRates();
			}
			document.addEventListener('visibilitychange', () => {
				st.rateGeneration++;
				deviceRates.reset();
				st.rateData = null;
				st.rateNext = 0;
				paintDeviceRates();
				st.topoRateGen++;
				st.topoPrevDevs = null;
				st.topoRates = new Map();
				paintTopology();
			});
			C.loadBrands().then((d) => { if (d && st.devices) paintClients(); });

			function clearTopoBackend() {
				st.topoBackendGen++;
				st.topoBackendInFlight = false;
				st.fdb = null;
				st.fdbCrowded = false;
				st.fdbSwitches = null;
				st.routes = null;
				st.gateways = null;
				st.wiredMacs = null;
				st.wiredMacKey = '';
				st.fetched.topoBackend = false;
			}

			function recomputeDevices() {
				const curNeeds = computeNeeds(activeLayout);
				const leases = st.rawLeases && Array.isArray(st.rawLeases.dhcp_leases) ? st.rawLeases.dhcp_leases : null;
				const arp = st.rawNeighbors != null ? C.parseArp(st.rawNeighbors, C.lanDevices(st.ifs), st.ifs) : null;
				const allArp = st.rawNeighbors != null ? C.parseArp(st.rawNeighbors, null, st.ifs) : null;
				const gateways = allArp ? allArp.filter((n) => n.gateway).map((n) => ({ ip: n.ip, mac: n.mac, dev: n.dev })) : null;
				st.gateways = curNeeds.topologyBackend ? gateways : null;
				const fdbPorts = (curNeeds.topologyBackend && C.topologyModel && Array.isArray(st.fdb) && !st.fdbCrowded)
					? C.topologyModel.resolveFdbPorts({ fdb: st.fdb, crowded: st.fdbCrowded, devs: st.allDevs, ifs: st.ifs, wireless: st.wireless, switches: st.fdbSwitches, routes: st.routes, gateways: gateways })
					: [];
				st.devices = (leases || arp || st.stations || fdbPorts.length) ? C.mergeDevices({
					leases: leases, leases6: st.rawLeases && st.rawLeases.dhcp6_leases, stations: st.stations, arp: arp, fdbPorts: fdbPorts, hints: st.hints, bands: st.apsBands
				}) : null;
				st.wifiCount = (st.devices && Array.isArray(st.stations)) ? st.devices.filter((d) => d.wifi).length : null;
			}

			async function pollTopologyBackend() {
				const needs = computeNeeds(activeLayout);
				if (!needs.topologyBackend) {
					if (st.fetched.topoBackend || st.fdb || st.routes || st.gateways || st.topoBackendInFlight) clearTopoBackend();
					return;
				}
				if (st.topoBackendInFlight || Date.now() < st.topoBackendRetryAt) return;
				if (typeof P.topologyWired !== 'function' && typeof P.topologyRoutes !== 'function') {
					st.fetched.topoBackend = true;
					return;
				}
				st.topoBackendInFlight = true;
				const gen = st.topoBackendGen;
				let anyUnavail = false;
				const pWired = callTopo(P.topologyWired).then((wiredOut) => {
					if (gen !== st.topoBackendGen || !computeNeeds(activeLayout).topologyBackend) return;
					if (wiredOut.unavail) {
						anyUnavail = true;
						st.topoBackendRetryAt = Date.now() + 60000;
						st.fdb = null;
						st.fdbCrowded = false;
						st.fdbSwitches = null;
					}
					else if (!wiredOut.skipped) {
						const wiredRes = wiredOut.ok ? wiredOut.val : null;
						if (wiredRes && typeof wiredRes === 'object') {
							st.fdb = Array.isArray(wiredRes.hosts) ? wiredRes.hosts : null;
							st.fdbCrowded = !!wiredRes.crowded;
							st.fdbSwitches = wiredRes.switches && typeof wiredRes.switches === 'object' && !Array.isArray(wiredRes.switches) ? wiredRes.switches : null;
						}
						else {
							st.fdb = null;
							st.fdbCrowded = false;
							st.fdbSwitches = null;
						}
					}
					if (st.fetched.devices) { recomputeDevices(); paintClients(); }
					paintTopology();
				});
				const pRoutes = callTopo(P.topologyRoutes).then((routesOut) => {
					if (gen !== st.topoBackendGen || !computeNeeds(activeLayout).topologyBackend) return;
					if (routesOut.unavail) {
						anyUnavail = true;
						st.topoBackendRetryAt = Date.now() + 60000;
						st.routes = null;
					}
					else if (!routesOut.skipped) {
						const routesRes = routesOut.ok ? routesOut.val : null;
						st.routes = routesRes && Array.isArray(routesRes.routes) ? routesRes.routes : null;
					}
					if (st.fetched.devices && Array.isArray(st.fdb) && !st.fdbCrowded) { recomputeDevices(); paintClients(); }
					paintTopology();
				});
				await Promise.all([pWired, pRoutes]);
				if (gen !== st.topoBackendGen) return;
				st.topoBackendInFlight = false;
				st.fetched.topoBackend = true;
				if (!anyUnavail) st.topoBackendRetryAt = 0;
			}

			async function slow() {
				const needs = computeNeeds(activeLayout);
				if (!needs.topologyBackend && (st.fetched.topoBackend || st.fdb || st.routes || st.gateways || st.topoBackendInFlight))
					clearTopoBackend();
				if (!needs.allDevices) st.allDevs = null;
				const now = Date.now();
				const hintsDue = needs.hints && now - st.hintsAt > 30000;
				const netdevsDue = needs.netdevs && now - st.netdevsAt > 30000;
				const allDevsDue = needs.allDevices && !st.allDevs && typeof P.allDevices === 'function';
				const known = st.aps;
				const r = await Promise.all([
					needs.interfaces ? safe(P.interfaces) : Promise.resolve(undefined),
					needs.leases ? safe(P.leases) : Promise.resolve(undefined),
					needs.wireless ? safe(P.wireless) : Promise.resolve(undefined),
					needs.neighbors ? safe(P.neighbors) : Promise.resolve(undefined),
					hintsDue ? safe(P.hostHints) : Promise.resolve(st.hints),
					needs.stations && known && known.length && P.stations ? safe(() => P.stations(known)) : Promise.resolve(null),
					netdevsDue ? safe(P.netDevices) : Promise.resolve(st.netdevs),
					allDevsDue ? safe(P.allDevices) : Promise.resolve(undefined)
				]);

				const curNeeds = computeNeeds(activeLayout);
				if (needs.interfaces) {
					const ifs = Array.isArray(r[0]) ? r[0] : null;
					st.ifs = ifs;
					st.fetched.ifs = true;
					if (netdevsDue && r[6] && typeof r[6] === 'object') { st.netdevs = r[6]; st.netdevsAt = Date.now(); }
					paintHeroNet();
					syncTrafficCards();
					paintIfaces();
					if (drawer) drawer.refreshSources();
				}

				if (allDevsDue && curNeeds.allDevices && !st.allDevs && r[7] && typeof r[7] === 'object' && !Array.isArray(r[7]))
					st.allDevs = r[7];

				if (hintsDue && r[4] && typeof r[4] === 'object') { st.hints = r[4]; st.hintsAt = Date.now(); }
				let w = st.wireless;
				let aps = { ifnames: st.aps || [], bands: st.apsBands || {} };
				if (needs.wireless) {
					w = r[2] && typeof r[2] === 'object' ? r[2] : null;
					st.wireless = w || (r[2] == null ? null : {});
					st.noRadio = st.wireless ? !Object.keys(st.wireless).length : !urls.wireless;
					st.fetched.wireless = true;
					aps = apInterfaces(w);
					st.apsBands = aps.bands;
				}

				let stations = null;
				if (needs.stations) {
					const same = known && known.join() === aps.ifnames.join();
					st.aps = aps.ifnames;
					stations = same ? r[5] : (aps.ifnames.length && P.stations ? await safe(() => P.stations(aps.ifnames)) : null);
					st.stations = stations;
					st.fetched.stations = true;
					if (!needs.leases && !needs.neighbors)
						st.wifiCount = C.wirelessSummary(st.wireless, stations).totalClients;
				}

				if (needs.leases || needs.neighbors) {
					st.rawLeases = needs.leases ? r[1] : st.rawLeases;
					st.rawNeighbors = needs.neighbors ? r[3] : st.rawNeighbors;
					recomputeDevices();
					st.fetched.devices = true;
					paintClients();
				}
				if (needs.wireless) paintWireless();
				paintTopology();
			}

			async function mid() {
				const needs = computeNeeds(activeLayout);
				if (!needs.info && !needs.conntrack && !needs.temps) return;
				const r = await Promise.all([
					needs.info ? safe(P.info) : Promise.resolve(undefined),
					needs.conntrack ? safe(P.conntrack) : Promise.resolve(undefined),
					needs.temps ? safe(P.temperatures || P.temperature) : Promise.resolve(undefined)
				]);

				if (needs.info) {
					st.info = r[0];
					st.fetched.info = true;
					if (st.info && st.info.load) {
						const v = +(st.info.load[0] / 65536).toFixed(2);
						if (!st.loadHistory.length) st.loadHistory = new Array(29).fill(v);
						st.loadHistory.push(v);
						while (st.loadHistory.length > 30) st.loadHistory.shift();
						if (view.tiles.load && view.tiles.load.spark) view.tiles.load.spark.push(v);
					}
					paintInfo();
					paintTopology();
				}
				if (needs.conntrack) {
					st.conntrack = r[1];
					st.fetched.conntrack = true;
					paintConntrack();
				}
				if (needs.temps) {
					st.temps = (Array.isArray(r[2]) ? r[2] : (r[2] != null ? [{ name: '', value: parseInt(r[2], 10) }] : []))
						.filter((x) => x && !isNaN(x.value) && x.value > 0).sort((a, b) => b.value - a.value);
					st.fetched.temps = true;
					paintTemps();
				}
			}

			async function fast() {
				const needs = computeNeeds(activeLayout);
				const wantAllDevs = !!(needs.allDevices && typeof P.allDevices === 'function');
				if (!wantAllDevs) {
					st.topoPrevDevs = null;
					st.topoRates = new Map();
				}
				if (!needs.cpu && !needs.devStats && !wantAllDevs) return;
				const uniqueDevs = [];
				const seen = new Set();
				if (needs.devStats) {
					view.traffic.forEach((tc) => {
						if (tc.dev && !seen.has(tc.dev)) {
							seen.add(tc.dev);
							uniqueDevs.push({ dev: tc.dev, alt: tc.devAlt });
						}
					});
				}
				const gen = st.topoRateGen;
				let cpuRaw, allDevs = null, allDevsAt = 0, devResults;
				if (wantAllDevs) {
					const head = await Promise.all([
						needs.cpu ? safe(P.cpuStat) : Promise.resolve(undefined),
						safe(P.allDevices)
					]);
					allDevsAt = Date.now();
					cpuRaw = head[0];
					allDevs = (head[1] && typeof head[1] === 'object' && !Array.isArray(head[1])) ? head[1] : null;
					const missing = [];
					devResults = uniqueDevs.map((d, i) => {
						const s = statsFromAllDevs(allDevs, d.dev);
						if (s) return s;
						missing.push({ idx: i, d: d });
						return null;
					});
					if (missing.length) {
						const extra = await Promise.all(missing.map((m) => safe(() => P.devStats(m.d.dev, m.d.alt))));
						missing.forEach((m, j) => { devResults[m.idx] = extra[j]; });
					}
				}
				else {
					const r = await Promise.all([
						needs.cpu ? safe(P.cpuStat) : Promise.resolve(undefined)
					].concat(uniqueDevs.map((d) => safe(() => P.devStats(d.dev, d.alt)))));
					cpuRaw = r[0];
					devResults = r.slice(1);
				}

				if (needs.cpu) {
					const cpu = parseCpu(cpuRaw);
					st.fetched.cpu = true;
					let coresChanged = false;
					if (cpu) {
						if (cpu.cores && cpu.cores !== st.cpuCores) {
							st.cpuCores = cpu.cores;
							coresChanged = true;
						}
						if (st.prevCpu && cpu.total > st.prevCpu.total) {
							const dt = cpu.total - st.prevCpu.total, di = cpu.idle - st.prevCpu.idle;
							st.cpuPct = (1 - di / dt) * 100;
						}
						st.prevCpu = cpu;
					}
					paintCpu();
					if (coresChanged && st.info && Array.isArray(st.info.load) && st.info.load.length >= 3) {
						paintKv();
						if (view.tiles.load) view.tiles.load.el.title = loadTooltip(st.info.load);
					}
				}

				if (wantAllDevs && allDevs && !document.hidden && gen === st.topoRateGen && computeNeeds(activeLayout).allDevices) {
					const hadAllDevs = !!st.allDevs;
					st.allDevs = allDevs;
					if (!hadAllDevs && st.fetched.devices && Array.isArray(st.fdb) && !st.fdbCrowded) {
						recomputeDevices();
						paintClients();
					}
					if (C.topologyModel) {
						const prevDevs = st.topoPrevDevs;
						const upd = C.topologyModel.updateRates(prevDevs, allDevs, allDevsAt || Date.now());
						if (prevDevs && st.topoRates) {
							upd.next.forEach((entry, name) => {
								if (entry === prevDevs.get(name) && !upd.rates.has(name) && st.topoRates.has(name))
									upd.rates.set(name, st.topoRates.get(name));
							});
						}
						st.topoPrevDevs = upd.next;
						st.topoRates = upd.rates;
					}
					paintTopology();
				}

				const now = Date.now();
				uniqueDevs.forEach((d, idx) => {
					const s = devResults[idx];
					if (!s || s.rx_bytes == null) return;
					let tr = st.devTrack.get(d.dev);
					if (!tr) {
						tr = { prevNet: null, lastRates: [0, 0], lastTotals: null, series: [new Array(60).fill(0), new Array(60).fill(0)] };
						st.devTrack.set(d.dev, tr);
					}
					let pushed = false;
					const dtMs = tr.prevNet ? (now - tr.prevNet.t) : 0;
					if (tr.prevNet && dtMs > 0 && dtMs <= 15000 && s.rx_bytes >= tr.prevNet.rx && s.tx_bytes >= tr.prevNet.tx) {
						const dt = dtMs / 1000;
						const rx = (s.rx_bytes - tr.prevNet.rx) / dt, tx = (s.tx_bytes - tr.prevNet.tx) / dt;
						tr.lastRates = [rx, tx];
						tr.series[0].push(Math.max(0, rx));
						tr.series[1].push(Math.max(0, tx));
						while (tr.series[0].length > 60) tr.series[0].shift();
						while (tr.series[1].length > 60) tr.series[1].shift();
						pushed = true;
					}
					tr.prevNet = { rx: s.rx_bytes, tx: s.tx_bytes, t: now };
					tr.lastTotals = { rx: s.rx_bytes, tx: s.tx_bytes };

					view.traffic.forEach((tc) => {
						if (tc.dev !== d.dev) return;
						if (pushed) {
							tc.chart.push(tr.lastRates);
							setRate(tc.dl, tr.lastRates[0]);
							setRate(tc.ul, tr.lastRates[1]);
						}
						tc.totals.innerHTML = esc(t('Since boot')) + '<br>↓ <b>' + esc(fmt.bytesStr(s.rx_bytes)) + '</b> &nbsp; ↑ <b>' + esc(fmt.bytesStr(s.tx_bytes)) + '</b>';
					});
				});
			}

			/* ---------------- Customize drawer (reuses Prism controls) ---------------- */
			const SECTION_META = {
				topology: N_('Network topology'),
				monitor: N_('Core monitoring'),
				tiles: N_('Stat tiles'),
				details: N_('Details')
			};
			const TILE_META = {
				devices: { label: N_('Discovered devices'), icon: 'laptop', color: 'green' },
				connections: { label: N_('Connections'), icon: 'link', color: 'teal' },
				load: { label: N_('Load'), icon: 'pulse', color: 'indigo' },
				uptime: { label: N_('Uptime'), icon: 'clock', color: 'orange' },
				wifi: { label: N_('Wi-Fi'), icon: 'wifi', color: 'blue' },
				temp: { label: N_('Temperature'), icon: 'thermo', color: 'orange' }
			};
			const DETAIL_META = {
				clients: { label: N_('Discovered devices'), icon: 'laptop', color: 'green' },
				wireless: { label: N_('Wireless'), icon: 'wifi', color: 'blue' },
				interfaces: { label: N_('Interfaces'), icon: 'globe', color: 'teal' }
			};

			function openCustomizer(opener) {
				if (drawer) {
					if (drawer.collapsed) drawer.expand();
					return;
				}
				const appEl = document.querySelector('.cb-app');
				const topoAvailable = typeof C.TopologyPanel === 'function';
				const visibleEnabledCount = (l) => L.countEnabled(l) - (!topoAvailable && l.topology ? 1 : 0);
				const draft = L.clone(savedLayout);
				let saving = false;
				let collapsed = false;
				let rowListboxes = [];
				let lastPickerKey = '';
				let activeDrag = null;
				let pendingDrag = null;

				const closeListboxes = () => { rowListboxes.forEach((lb) => lb.close(false)); rowListboxes = []; };
				const titleId = uid();
				const scrim = h('div', { class: 'cb-sheet-scrim' });
				const collapseBtn = h('button', {
					type: 'button', class: 'cb-sheet-collapse',
					'aria-expanded': 'true', 'aria-label': t('Collapse panel to preview'),
					title: t('Collapse panel to preview'), html: icon('chevron')
				});
				const closeBtn = h('button', { type: 'button', class: 'cb-sheet-close', 'aria-label': t('Close'), title: t('Close'), html: icon('close') });
				const body = h('div', { class: 'cb-sheet-body' });
				const statusEl = h('div', { class: 'cb-sheet-status', role: 'status', 'aria-live': 'polite' });
				const resetBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-reset', text: t('Restore default') });
				const cancelBtn = h('button', { type: 'button', class: 'cbi-button', text: t('Cancel') });
				const saveBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-save', text: t('Save') });

				const sheet = h('aside', { class: 'cb-sheet cb-sheet-dashboard', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, [
					collapseBtn,
					h('div', { class: 'cb-sheet-head' }, [
						h('h3', { id: titleId, text: t('Customize dashboard') }),
						closeBtn
					]),
					body,
					h('div', { class: 'cb-sheet-foot' }, [
						statusEl,
						h('div', { class: 'cb-sheet-actions' }, [resetBtn, h('div', { class: 'cb-sheet-actions-end' }, [cancelBtn, saveBtn])])
					])
				]);

				const expandBtn = h('button', {
					type: 'button', class: 'cbi-button cbi-button-action cb-sheet-expand',
					'aria-expanded': 'false',
					html: icon('sliders') + '<span>' + esc(t('Expand')) + '</span>'
				});
				const dockCancelBtn = h('button', { type: 'button', class: 'cbi-button', text: t('Cancel') });
				const dockSaveBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-save', text: t('Save') });
				const dock = h('div', { class: 'cb-sheet-dock', role: 'region', 'aria-label': t('Customize dashboard'), inert: '' }, [
					expandBtn, dockCancelBtn, dockSaveBtn
				]);

				const presetItems = L.presets();
				const presetSeg = segmented(
					presetItems.map((p) => ({ value: p.id, label: t(p.label) })),
					L.matchPreset(draft),
					(id) => {
						const found = presetItems.find((p) => p.id === id);
						if (!found) return;
						const next = L.clone(found.layout);
						if (id === 'multi' && next.monitor.length >= 2 && next.monitor[1].type === 'traffic')
							next.monitor[1].source = secondaryDeviceFallback();
						Object.assign(draft, next);
						statusEl.textContent = '';
						applyDraft();
					},
					t('Preset')
				);

				const makeSwitch = (checked, disabled, label, onToggle) => {
					const input = h('input', { type: 'checkbox', 'aria-label': label });
					input.checked = !!checked;
					input.disabled = !!disabled;
					input.addEventListener('change', () => onToggle(input.checked));
					return h('div', { class: 'cbi-checkbox' }, [input, h('label')]);
				};
				const makeMoveBtn = (dir, disabled, label, onClick) => {
					const b = h('button', {
						type: 'button',
						class: 'cbi-button ' + (dir < 0 ? 'cbi-button-up' : 'cbi-button-down') + ' cb-sheet-ico-btn',
						title: label, 'aria-label': label, html: icon(dir < 0 ? 'chevup' : 'chevdown')
					});
					b.disabled = !!disabled;
					b.addEventListener('click', onClick);
					return b;
				};
				const swap = (arr, i, j) => { const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp; };
				const move = (arr, from, to) => arr.splice(to, 0, arr.splice(from, 1)[0]);
				const makeDragHandle = () => h('span', { class: 'cb-drag-handle', 'aria-hidden': 'true', html: icon('grip') });

				function cancelDrag() {
					if (pendingDrag) pendingDrag();
					if (activeDrag) activeDrag.cancel();
				}

				function bindDrag(handle, item, container, itemSel, reorder) {
					handle.addEventListener('pointerdown', (e) => {
						if (saving || collapsed || activeDrag || pendingDrag || e.isPrimary === false || e.button !== 0) return;
						e.preventDefault();
						const pointerId = e.pointerId;
						const startX = e.clientX, startY = e.clientY;
						const stopWait = () => {
							window.removeEventListener('pointermove', onMove, true);
							window.removeEventListener('pointerup', onUp, true);
							window.removeEventListener('pointercancel', onUp, true);
							pendingDrag = null;
						};
						const onUp = (ev) => { if (ev.pointerId === pointerId) stopWait(); };
						const onMove = (ev) => {
							if (ev.pointerId !== pointerId || Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
							stopWait();
							closeListboxes();
							const snapshot = L.clone(draft);
							activeDrag = startSortableDrag({
								item, pointerId, grabX: startX, grabY: startY,
								startX: ev.clientX, startY: ev.clientY,
								scrollEl: body,
								getContainers: () => [{ el: container, itemSel, group: 'dashboard' }],
								ghostClass: 'cb-drag-ghost-dashboard',
								onMove: (_fromGroup, from, _toGroup, to) => {
									reorder(from, to);
									statusEl.textContent = '';
									presetSeg._selectExact(L.matchPreset(draft));
									resetBtn.disabled = L.isDefault(draft);
									renderLayout(draft, true);
								},
								onFinish: () => { activeDrag = null; },
								onEnd: (_changed, cancelled) => {
									activeDrag = null;
									if (cancelled) Object.assign(draft, snapshot);
									// Refresh controls whose callbacks capture row indices and arrays.
									applyDraft(false);
								}
							});
						};
						pendingDrag = stopWait;
						window.addEventListener('pointermove', onMove, true);
						window.addEventListener('pointerup', onUp, true);
						window.addEventListener('pointercancel', onUp, true);
					});
				}

				function paintDrawer(animate) {
					if (activeDrag) return;
					if (pendingDrag) pendingDrag();
					const scrollTop = body.scrollTop;
					const doRowAnim = !!(animate && canWaapi() && !reducedMotion());
					const prevGroups = new Map();
					const prevRows = new Map();
					if (doRowAnim) {
						const br = body.getBoundingClientRect();
						body.querySelectorAll('[data-sec-key]').forEach((el) => {
							prevGroups.set(el.dataset.secKey, el.getBoundingClientRect().top - br.top + scrollTop);
						});
						body.querySelectorAll('[data-row-key]').forEach((el) => {
							prevRows.set(el.dataset.rowKey, el.getBoundingClientRect().top - br.top + scrollTop);
						});
					}
					closeListboxes();
					body.innerHTML = '';
					const onlyOne = visibleEnabledCount(draft) <= 1;
					const pickerInfo = buildTrafficPickerInfo();
					lastPickerKey = pickerInfo.key;

					/* presets */
					presetSeg._selectExact(L.matchPreset(draft));
					body.appendChild(h('div', { class: 'cb-sheet-presets' }, [
						h('span', { class: 'cb-sheet-label', text: t('Preset') }),
						presetSeg
					]));

					/* top banner toggle */
					body.appendChild(h('div', { class: 'cb-sheet-group' }, [
						h('div', { class: 'cb-sheet-row', 'data-row-key': 'hero' }, [
							h('span', { class: 'cb-ico', style: '--c:' + COLORS.indigo, html: icon('prism') }),
							h('span', { class: 'cb-sheet-name', text: t('Router overview') }),
							makeSwitch(draft.hero, draft.hero && onlyOne, t('Router overview'), (on) => {
								if (!on && visibleEnabledCount(draft) <= 1) { statusEl.textContent = t('Keep at least one panel visible.'); paintDrawer(false); return; }
								draft.hero = on;
								statusEl.textContent = '';
								applyDraft(true);
							})
						])
					]));

					/* reorderable tier sections (hide topology when topology.js is not loaded) */
					const visibleSections = draft.sections.filter((s) => topoAvailable || s !== 'topology');
					visibleSections.forEach((sec, visIdx) => {
						const rows = [];
						if (sec === 'topology') {
							rows.push(h('div', { class: 'cb-sheet-row' + (draft.topology ? '' : ' is-off'), 'data-row-key': 'topology' }, [
								h('span', { class: 'cb-ico', style: '--c:' + (draft.topology ? COLORS.blue : COLORS.gray), html: icon('nodes') }),
								h('span', { class: 'cb-sheet-name', text: t('Network topology') }),
								makeSwitch(draft.topology, draft.topology && onlyOne, t('Network topology'), (on) => {
									if (!on && visibleEnabledCount(draft) <= 1) { statusEl.textContent = t('Keep at least one panel visible.'); paintDrawer(false); return; }
									draft.topology = on;
									statusEl.textContent = '';
									applyDraft(true);
								})
							]));
						}
						else if (sec === 'monitor') {
							let tCount = 0;
							const seenSrc = Object.create(null);
							draft.monitor.forEach((m, idx) => {
								if (m.type === 'traffic') {
									tCount++;
									const src = m.source || 'auto';
									const occ = seenSrc[src] || 0;
									seenSrc[src] = occ + 1;
									const lb = listbox({
										options: pickerInfo.options, value: src,
										label: t('Traffic interface'), className: 'cb-sheet-select', matchWidth: true,
										onChange: (v) => { m.source = v; statusEl.textContent = ''; applyDraft(false); }
									});
									rowListboxes.push(lb);
									const rm = h('button', {
										type: 'button', class: 'cbi-button cbi-button-remove cb-sheet-ico-btn',
										title: t('Remove'), 'aria-label': t('Remove'), html: icon('close')
									});
									rm.disabled = onlyOne;
									rm.addEventListener('click', () => {
										if (visibleEnabledCount(draft) <= 1) { statusEl.textContent = t('Keep at least one panel visible.'); return; }
										draft.monitor.splice(idx, 1);
										statusEl.textContent = '';
										applyDraft(true);
									});
									rows.push(h('div', { class: 'cb-sheet-row cb-sheet-row-traffic', 'data-row-key': 'traffic:' + src + '#' + occ }, [
										h('span', { class: 'cb-ico', style: '--c:' + COLORS.blue, html: icon('chart') }),
										h('div', { class: 'cb-sheet-traffic-main' }, [
											h('span', { class: 'cb-sheet-name', text: t('Live Traffic') }),
											lb.el
										]),
										h('div', { class: 'cb-sheet-ctrl' }, [
											makeMoveBtn(-1, idx === 0, t('Move up'), () => { swap(draft.monitor, idx, idx - 1); applyDraft(true); }),
											makeMoveBtn(1, idx === draft.monitor.length - 1, t('Move down'), () => { swap(draft.monitor, idx, idx + 1); applyDraft(true); }),
											rm
										])
									]));
								}
								else {
									rows.push(h('div', { class: 'cb-sheet-row', 'data-row-key': 'resources' }, [
										h('span', { class: 'cb-ico', style: '--c:' + COLORS.purple, html: icon('cpu') }),
										h('span', { class: 'cb-sheet-name', text: t('Resources') }),
										h('div', { class: 'cb-sheet-ctrl' }, [
											makeMoveBtn(-1, idx === 0, t('Move up'), () => { swap(draft.monitor, idx, idx - 1); applyDraft(true); }),
											makeMoveBtn(1, idx === draft.monitor.length - 1, t('Move down'), () => { swap(draft.monitor, idx, idx + 1); applyDraft(true); }),
											makeSwitch(true, onlyOne, t('Resources'), (on) => {
												if (!on) {
													if (visibleEnabledCount(draft) <= 1) { statusEl.textContent = t('Keep at least one panel visible.'); paintDrawer(false); return; }
													draft.monitor.splice(idx, 1);
													statusEl.textContent = '';
													applyDraft(true);
												}
											})
										])
									]));
								}
							});
							if (!draft.monitor.some((m) => m.type === 'resources')) {
								rows.push(h('div', { class: 'cb-sheet-row is-off', 'data-row-key': 'resources' }, [
									h('span', { class: 'cb-ico', style: '--c:' + COLORS.gray, html: icon('cpu') }),
									h('span', { class: 'cb-sheet-name', text: t('Resources') }),
									makeSwitch(false, false, t('Resources'), (on) => {
										if (on) { draft.monitor.push({ type: 'resources' }); statusEl.textContent = ''; applyDraft(true); }
									})
								]));
							}
							const addBtn = h('button', {
								type: 'button', class: 'cbi-button cbi-button-add cb-sheet-add',
								html: icon('plus') + '<span>' + esc(t('Add live traffic')) + '</span>'
							});
							addBtn.disabled = tCount >= L.MAX_TRAFFIC;
							addBtn.addEventListener('click', () => {
								if (tCount >= L.MAX_TRAFFIC) return;
								const used = new Set(draft.monitor.filter((m) => m.type === 'traffic').map((m) => m.source));
								const nextSrc = used.has('auto') ? secondaryDeviceFallback() : 'auto';
								const resIdx = draft.monitor.findIndex((m) => m.type === 'resources');
								const entry = { type: 'traffic', source: nextSrc };
								if (resIdx >= 0) draft.monitor.splice(resIdx, 0, entry);
								else draft.monitor.push(entry);
								statusEl.textContent = '';
								applyDraft(true);
							});
							rows.push(h('div', { class: 'cb-sheet-add-row', 'data-row-key': 'monitor:add' }, [
								addBtn,
								h('span', { class: 'cb-sheet-count', text: tCount + ' / ' + L.MAX_TRAFFIC })
							]));
						}
						else {
							const active = sec === 'tiles' ? draft.tiles : draft.details;
							const catalog = sec === 'tiles' ? L.TILES : L.DETAILS;
							const metaMap = sec === 'tiles' ? TILE_META : DETAIL_META;
							active.forEach((k, idx) => {
								const m = metaMap[k];
								rows.push(h('div', { class: 'cb-sheet-row', 'data-row-key': sec + ':' + k }, [
									h('span', { class: 'cb-ico', style: '--c:' + COLORS[m.color], html: icon(m.icon) }),
									h('span', { class: 'cb-sheet-name', text: t(m.label) }),
									h('div', { class: 'cb-sheet-ctrl' }, [
										makeMoveBtn(-1, idx === 0, t('Move up'), () => { swap(active, idx, idx - 1); applyDraft(true); }),
										makeMoveBtn(1, idx === active.length - 1, t('Move down'), () => { swap(active, idx, idx + 1); applyDraft(true); }),
										makeSwitch(true, onlyOne, t(m.label), (on) => {
											if (!on) {
												if (visibleEnabledCount(draft) <= 1) { statusEl.textContent = t('Keep at least one panel visible.'); paintDrawer(false); return; }
												active.splice(idx, 1);
												statusEl.textContent = '';
												applyDraft(true);
											}
										})
									])
								]));
							});
							catalog.filter((k) => active.indexOf(k) < 0).forEach((k) => {
								const m = metaMap[k];
								rows.push(h('div', { class: 'cb-sheet-row is-off', 'data-row-key': sec + ':' + k }, [
									h('span', { class: 'cb-ico', style: '--c:' + COLORS.gray, html: icon(m.icon) }),
									h('span', { class: 'cb-sheet-name', text: t(m.label) }),
									makeSwitch(false, false, t(m.label), (on) => {
										if (on) { active.push(k); statusEl.textContent = ''; applyDraft(true); }
									})
								]));
							});
						}

						// Keep disabled modules and the add button outside the sortable list.
						const activeRows = sec === 'topology' ? [] : rows.splice(0, draft[sec].length);
						const sortable = h('div', { class: 'cb-sheet-list cb-sheet-sortable-list' }, activeRows);
						activeRows.forEach((row) => {
							const handle = makeDragHandle();
							row.classList.add('cb-sheet-row-sortable');
							row.insertBefore(handle, row.firstChild);
							bindDrag(handle, row, sortable, '.cb-sheet-row-sortable', (from, to) => move(draft[sec], from, to));
						});
						const groupHandle = makeDragHandle();
						const group = h('div', { class: 'cb-sheet-group', 'data-sec-key': sec }, [
							h('div', { class: 'cb-sheet-group-head' }, [
								groupHandle,
								h('span', { class: 'cb-sheet-group-title', text: t(SECTION_META[sec]) }),
								h('div', { class: 'cb-sheet-ctrl' }, [
									makeMoveBtn(-1, visIdx === 0, t('Move up'), () => {
										const a = draft.sections.indexOf(sec);
										const b = draft.sections.indexOf(visibleSections[visIdx - 1]);
										if (a >= 0 && b >= 0) { swap(draft.sections, a, b); applyDraft(true); }
									}),
									makeMoveBtn(1, visIdx === visibleSections.length - 1, t('Move down'), () => {
										const a = draft.sections.indexOf(sec);
										const b = draft.sections.indexOf(visibleSections[visIdx + 1]);
										if (a >= 0 && b >= 0) { swap(draft.sections, a, b); applyDraft(true); }
									})
								])
							]),
							h('div', { class: 'cb-sheet-list' }, activeRows.length ? [sortable].concat(rows) : rows)
						]);
						bindDrag(groupHandle, group, body, '.cb-sheet-group[data-sec-key]', (from, to) => {
							const order = draft.sections.filter((s) => topoAvailable || s !== 'topology');
							move(order, from, to);
							let i = 0;
							draft.sections = draft.sections.map((s) => topoAvailable || s !== 'topology' ? order[i++] : s);
						});
						body.appendChild(group);
					});

					resetBtn.disabled = saving || L.isDefault(draft);
					saveBtn.disabled = saving;
					cancelBtn.disabled = saving;
					closeBtn.disabled = saving;
					collapseBtn.disabled = saving;
					expandBtn.disabled = saving;
					dockCancelBtn.disabled = saving;
					dockSaveBtn.disabled = saving;
					if (saving) body.setAttribute('inert', '');
					else body.removeAttribute('inert');
					body.scrollTop = scrollTop;

					if (doRowAnim && prevRows.size) {
						const br = body.getBoundingClientRect();
						const groupShift = new Map();
						body.querySelectorAll('[data-sec-key]').forEach((el) => {
							const sk = el.dataset.secKey;
							const prevTop = prevGroups.get(sk);
							if (prevTop == null) return;
							const dy = prevTop - (el.getBoundingClientRect().top - br.top + body.scrollTop);
							if (Math.abs(dy) > 2 && Math.abs(dy) < 520) {
								groupShift.set(sk, dy);
								el.animate([
									{ transform: 'translate3d(0,' + dy + 'px,0)' },
									{ transform: 'translate3d(0,0,0)' }
								], { duration: 240, easing: EASE_OUT });
							}
						});
						body.querySelectorAll('[data-row-key]').forEach((el) => {
							const rk = el.dataset.rowKey;
							const prevTop = prevRows.get(rk);
							if (prevTop == null) {
								el.animate([
									{ opacity: 0, transform: 'translate3d(0,-6px,0) scale(0.97)' },
									{ opacity: 1, transform: 'translate3d(0,0,0) scale(1)' }
								], { duration: 200, easing: EASE_OUT });
								return;
							}
							const parentGroup = el.closest('[data-sec-key]');
							const gDy = parentGroup ? (groupShift.get(parentGroup.dataset.secKey) || 0) : 0;
							const dy = (prevTop - (el.getBoundingClientRect().top - br.top + body.scrollTop)) - gDy;
							if (Math.abs(dy) > 2 && Math.abs(dy) < 360) {
								el.animate([
									{ transform: 'translate3d(0,' + dy + 'px,0)' },
									{ transform: 'translate3d(0,0,0)' }
								], { duration: 220, easing: EASE_OUT });
							}
						});
					}
				}

				function applyDraft(animate) {
					const anim = animate !== false;
					renderLayout(draft, anim);
					ensureFreshForLayout();
					paintDrawer(anim);
				}

				function setCollapsed(on) {
					on = !!on;
					if (collapsed === on) return;
					cancelDrag();
					collapsed = on;
					if (drawer) drawer.collapsed = on;
					closeListboxes();
					scrim.classList.toggle('show', !on);
					sheet.classList.toggle('show', !on);
					sheet.classList.toggle('collapsed', on);
					dock.classList.toggle('show', on);
					collapseBtn.setAttribute('aria-expanded', on ? 'false' : 'true');
					expandBtn.setAttribute('aria-expanded', on ? 'false' : 'true');
					if (on) {
						sheet.setAttribute('inert', '');
						sheet.setAttribute('aria-hidden', 'true');
						dock.removeAttribute('inert');
						if (appEl) appEl.removeAttribute('inert');
						expandBtn.focus({ preventScroll: true });
					}
					else {
						sheet.removeAttribute('inert');
						sheet.removeAttribute('aria-hidden');
						dock.setAttribute('inert', '');
						if (appEl) appEl.setAttribute('inert', '');
						paintDrawer(false);
						collapseBtn.focus({ preventScroll: true });
					}
				}

				function close(commit) {
					if (!drawer) return;
					cancelDrag();
					closeListboxes();
					window.removeEventListener('blur', cancelDrag);
					document.removeEventListener('keydown', onKey);
					scrim.remove();
					sheet.remove();
					dock.remove();
					document.body.classList.remove('cb-sheet-open');
					if (appEl) appEl.removeAttribute('inert');
					drawer = null;
					if (!commit) {
						renderLayout(savedLayout, true);
						ensureFreshForLayout();
					}
					if (opener && opener.offsetParent !== null) opener.focus({ preventScroll: true });
				}

				async function doSave() {
					if (saving) return;
					cancelDrag();
					saving = true;
					statusEl.textContent = t('Saving…');
					paintDrawer();
					try {
						await persistLayout(draft);
						saving = false;
						close(true);
					}
					catch (err) {
						saving = false;
						statusEl.textContent = (err && err.code === 'denied')
							? t('Permission denied. Log out and log in again once after updating Prism, then retry.')
							: (err && err.code === 'invalid_dashboard' ? t('Invalid dashboard layout.') : t('Failed to save layout.'));
						if (collapsed) setCollapsed(false);
						else paintDrawer();
					}
				}

				const onKey = (e) => {
					if (e.key === 'Escape' && !saving && !collapsed) { e.preventDefault(); close(false); }
				};

				resetBtn.addEventListener('click', () => {
					if (saving) return;
					cancelDrag();
					Object.assign(draft, L.defaultLayout());
					statusEl.textContent = '';
					applyDraft();
				});
				collapseBtn.addEventListener('click', () => { if (!saving) setCollapsed(true); });
				expandBtn.addEventListener('click', () => { if (!saving) setCollapsed(false); });
				cancelBtn.addEventListener('click', () => { if (!saving) close(false); });
				dockCancelBtn.addEventListener('click', () => { if (!saving) close(false); });
				closeBtn.addEventListener('click', () => { if (!saving) close(false); });
				scrim.addEventListener('click', () => { if (!saving) setCollapsed(true); });
				saveBtn.addEventListener('click', doSave);
				dockSaveBtn.addEventListener('click', doSave);

				drawer = {
					draft: draft,
					collapsed: false,
					isSaving: () => saving,
					expand: () => setCollapsed(false),
					sync: () => paintDrawer(false),
					refreshSources: () => {
						if (!drawer || saving || activeDrag) return;
						const info = buildTrafficPickerInfo();
						if (info.key === lastPickerKey) return;
						if (rowListboxes.some((lb) => lb.el.getAttribute('aria-expanded') === 'true')) return;
						lastPickerKey = info.key;
						const trafficItems = draft.monitor.filter((m) => m.type === 'traffic');
						rowListboxes.forEach((lb, i) => {
							const src = trafficItems[i] ? trafficItems[i].source : 'auto';
							const pick = info.groups.find((g) => g.dev === src) || info.devices.find((d) => d.dev === src);
							lb.setOptions(info.options, pick ? pick.dev : 'auto');
						});
					}
				};
				paintDrawer();
				document.body.appendChild(scrim);
				document.body.appendChild(sheet);
				document.body.appendChild(dock);
				document.body.classList.add('cb-sheet-open');
				if (appEl) appEl.setAttribute('inert', '');
				document.addEventListener('keydown', onKey);
				window.addEventListener('blur', cancelDrag);
				requestAnimationFrame(() => {
					scrim.classList.add('show');
					sheet.classList.add('show');
					closeBtn.focus({ preventScroll: true });
				});
			}

			host._cbCustomize = openCustomizer;
			renderLayout(activeLayout);

			/* poll with setTimeout chains; pause while the tab is hidden */
			const loop = (fn, ms) => {
				const run = () => {
					const p = document.hidden ? Promise.resolve() : fn().catch((e) => { if (window.console) console.warn('[prism]', e); });
					p.then(() => setTimeout(run, ms));
				};
				run();
			};

			if (computeNeeds(activeLayout).board) safe(P.board).then((b) => { if (b) { st.board = b; paintBoard(); paintTopology(); } });
			slow().then(() => {
				loop(fast, 2000);
				setTimeout(() => loop(slow, 10000), 10000);
			});
			loop(pollTopologyBackend, 10000);
			loop(mid, 5000);
			if (typeof P.deviceTraffic === 'function') loop(readDeviceRates, 5000);

			if (window.location && window.location.hash === '#customize') {
				if (window.history && window.history.replaceState)
					window.history.replaceState(null, '', window.location.pathname + window.location.search);
				setTimeout(() => openCustomizer(host.querySelector('.cb-customize-btn')), 0);
			}

			return dash;
		}
	};

	/* Details toggle (LuCI's original status widgets live below) */
	C.detailsToggle = function (host, defaultOpen, onToggle) {
		const body = document.body;
		const saved = store.get('carbon.details', '');
		const open = saved ? saved === '1' : !!defaultOpen;
		const btn = h('button', { type: 'button', class: 'cb-details-btn', 'aria-controls': 'view' });
		const sync = (on) => {
			body.classList.toggle('cb-show-details', on);
			btn.setAttribute('aria-expanded', on ? 'true' : 'false');
			btn.innerHTML = esc(on ? t('Hide detailed status') : t('Show detailed status')) + icon('chevdown');
			if (typeof onToggle === 'function') onToggle(on);
		};
		btn.addEventListener('click', () => {
			const on = !body.classList.contains('cb-show-details');
			store.set('carbon.details', on ? '1' : '0');
			sync(on);
		});
		body.classList.add('cb-has-dash');
		sync(open);
		const items = [btn];
		if (host && typeof host._cbCustomize === 'function') {
			const customBtn = h('button', {
				type: 'button',
				class: 'cb-details-btn cb-customize-btn',
				html: icon('sliders') + '<span>' + esc(t('Customize')) + '</span>'
			});
			customBtn.addEventListener('click', () => host._cbCustomize(customBtn));
			items.push(customBtn);
		}
		const bar = h('div', { class: 'cb-details-bar' }, items);
		host.appendChild(bar);
		return bar;
	};

	/* ------------------------------------------------------------------
	 * Liquid Glass login page. Progressive enhancement only: the server
	 * renders the card chrome around LuCI's own sysauth form, and this
	 * module moves LuCI's real inputs/buttons into glass wraps. The
	 * form element, its method/action and every field (including any
	 * hidden token) stay exactly as LuCI rendered them; nothing here
	 * submits or fakes a login. Without JS the page still logs in.
	 * ------------------------------------------------------------------ */
	const LOGIN_I18N = {
		zh: {
			firmware: '固件版本：',
			account: '用户名（默认 root）', password: '管理员密码',
			signIn: '登录', signingIn: '正在登录...',
			auto: '自动（跟随系统）', light: '浅色模式', dark: '深色模式',
			clear: '清除用户名', showPw: '显示密码', hidePw: '隐藏密码',
			weekdays: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
			local: '本地', clearSky: '晴朗', cloudy: '多云', rain: '小雨', snow: '小雪'
		},
		en: {
			firmware: 'Firmware: ',
			account: 'Username (default: root)', password: 'Administrator Password',
			signIn: 'Sign In', signingIn: 'Signing in...',
			auto: 'Auto (System)', light: 'Light Mode', dark: 'Dark Mode',
			clear: 'Clear username', showPw: 'Show password', hidePw: 'Hide password',
			weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
			local: 'Local', clearSky: 'Clear', cloudy: 'Cloudy', rain: 'Rain', snow: 'Snow'
		}
	};
	const LOGIN_ICONS = {
		user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
		lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
		clear: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm5 13.59L15.59 17 12 13.41 8.41 17 7 15.59 10.59 12 7 8.41 8.41 7 12 10.59 15.59 7 17 8.41 13.41 12 17 15.59z"/></svg>',
		eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
		eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
		chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
		spinner: '<svg class="cb-lg-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" opacity=".25"/><path d="M4 12a8 8 0 0 1 8-8v3a5 5 0 0 0-5 5H4z" fill="currentColor" opacity=".85"/></svg>',
		sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
		rain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M8 19v2M12 17v2M16 19v2"/></svg>',
		snow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07"/></svg>',
		cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>'
	};

	function initLoginPage() {
		const card = document.getElementById('maincontent');
		if (!card || !document.body.classList.contains('cb-login')) return;
		document.body.classList.add('cb-lg-enhanced');
		const wrap = card.parentElement;

		/* --- thick-glass edge refraction (Chromium enhancement) ---
		   Approved preview parameters: an SVG feDisplacementMap bends
		   the card's own backdrop in the outer 32px bevel band only,
		   R/G/B scales 56/54/52 for a whisper of chromatic fringe,
		   centre undistorted. The displacement map encodes the
		   rounded-rect SDF edge normal (full strength at/outside the
		   rim, pow(t, 1.4) falloff), generated locally at 2x and
		   regenerated on resize (left-panel mode, rotation) and load.
		   Safari/iOS cannot do backdrop-filter: url() (and lie
		   about it in CSS.supports), so Chromium is gated on
		   navigator.userAgentData; other engines with a photo
		   background clone the wallpaper inside the card and
		   displace the clone element itself, and silk mode keeps
		   the ultra-clear CSS lens. Without JS nothing breaks. The
		   filter is opacity-independent: refraction survives at
		   card opacity 0. */
		const setupRefraction = () => {
			/* Engine gate: Safari parses backdrop-filter: url() (so
			   CSS.supports says true) but never renders it (WebKit
			   bug 245510); trusting that added .cb-lg-refract-on on
			   iPad, which swapped in the non-lens alpha and made
			   Safari drop the whole backdrop declaration, blur
			   included. navigator.userAgentData exists only in
			   Chromium, so it is the real-refraction signal;
			   CSS.supports + the computed-style re-check below stay
			   as belt and braces. Non-Chromium engines with a photo
			   background get the clone pseudo-refraction instead;
			   silk mode keeps the CSS lens. */
			/* userAgentData is a SecureContext API: on the plain-http
			   LAN login page (http://192.168.x.x) desktop Chrome does
			   not expose it, which wrongly sent Windows Chrome down
			   the clone path. Fall back to the UA token, excluding
			   the iOS browsers (CriOS/EdgiOS/OPiOS/FxiOS are WebKit
			   underneath despite the brand). */
			const ua = navigator.userAgent || '';
			const isChromium = !!navigator.userAgentData ||
				(/(?:Chrome|Chromium|Edg|OPR)\//.test(ua) &&
					!/(?:CriOS|EdgiOS|OPiOS|FxiOS)\//.test(ua));
			const bgImg = document.querySelector('.cb-login-bg-img');
			const bgUrl = bgImg && bgImg.getAttribute('data-bg-url');
			const useBackdrop = isChromium && window.CSS && CSS.supports &&
				CSS.supports('backdrop-filter', 'url(#liquidGlassFilter)');
			if (!useBackdrop && !bgUrl) return;
			const NS = 'http://www.w3.org/2000/svg';
			let svg = document.createElementNS(NS, 'svg');
			svg.setAttribute('width', '0');
			svg.setAttribute('height', '0');
			svg.setAttribute('aria-hidden', 'true');
			svg.style.cssText = 'position:fixed;pointer-events:none;opacity:0';
			const chan = (id, scale, matrix) =>
				'<feColorMatrix in="SourceGraphic" type="matrix" values="' + matrix +
				'" result="' + id + 'Src"/>' +
				'<feDisplacementMap in="' + id + 'Src" in2="dispMap" scale="' + scale +
				'" xChannelSelector="R" yChannelSelector="G" edgeMode="duplicate" result="' + id + 'Disp"/>';
			const filterId = 'liquidGlassFilter';
			svg.innerHTML =
				'<defs><filter id="' + filterId + '" filterUnits="objectBoundingBox" primitiveUnits="userSpaceOnUse" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">' +
				'<feImage id="cb-lg-refract-map" x="0" y="0" preserveAspectRatio="none" result="rawDispMap"/>' +
				'<feGaussianBlur in="rawDispMap" stdDeviation="1.0" result="dispMap"/>' +
				chan('red', 56, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0') +
				chan('green', 54, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0') +
				chan('blue', 52, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0') +
				'<feComposite in="redDisp" in2="greenDisp" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="rgDisp"/>' +
				'<feComposite in="rgDisp" in2="blueDisp" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="finalRefracted"/>' +
				'</filter></defs>';
			document.body.appendChild(svg);
			const feImage = svg.querySelector('#cb-lg-refract-map');
			let cloneEl = null;
			let lastW = 0, lastH = 0, timer = 0;
			/* Displacement map for a cssW×cssH surface whose card
			   rect (cardW×cardH) sits at offset (ox, oy) inside it:
			   the backdrop path passes the card itself, the clone
			   path passes the overscanned clone with the card inset
			   by the overscan, so edge samples reach real pixels
			   outside the card instead of edge-duplicated streaks. */
			const renderMap = (cssW, cssH, cardW, cardH, ox, oy) => {
				if (Math.abs(cssW - lastW) < 2 && Math.abs(cssH - lastH) < 2) return false;
				lastW = cssW; lastH = cssH;
				const dpr = 2, w = cssW * dpr, h = cssH * dpr;
				const radius = 32 * dpr, bevel = 32 * dpr;
				const c = document.createElement('canvas');
				c.width = w; c.height = h;
				const ctx = c.getContext('2d');
				const img = ctx.createImageData(w, h), data = img.data;
				const halfW = cardW * dpr / 2, halfH = cardH * dpr / 2;
				const ihw = halfW - radius, ihh = halfH - radius;
				for (let y = 0; y < h; y++) {
					const py = y + .5 - oy * dpr - halfH, qy = Math.abs(py) - ihh;
					for (let x = 0; x < w; x++) {
						const px = x + .5 - ox * dpr - halfW, qx = Math.abs(px) - ihw;
						const idx = (y * w + x) * 4;
						let sd = 0, nx = 0, ny = 0;
						if (qx > 0 && qy > 0) {
							const cd = Math.hypot(qx, qy);
							sd = radius - cd;
							if (cd > 1e-4) { nx = -(Math.sign(px) * qx) / cd; ny = -(Math.sign(py) * qy) / cd; }
						} else {
							const dx = halfW - Math.abs(px), dy = halfH - Math.abs(py);
							if (dx < dy) { sd = dx; nx = -Math.sign(px); }
							else { sd = dy; ny = -Math.sign(py); }
						}
						if (sd < bevel) {
							const t = sd <= 0 ? 1 : 1 - sd / bevel;
							const str = Math.pow(t, 1.4);
							data[idx] = Math.round(128 + nx * str * 127);
							data[idx + 1] = Math.round(128 + ny * str * 127);
						} else { data[idx] = 128; data[idx + 1] = 128; }
						data[idx + 2] = 128;
						data[idx + 3] = 255;
					}
				}
				ctx.putImageData(img, 0, 0);
				const mapUrl = c.toDataURL('image/png');
				if (useBackdrop) {
					feImage.setAttribute('width', cssW);
					feImage.setAttribute('height', cssH);
					feImage.setAttribute('href', mapUrl);
					feImage.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', mapUrl);
				}
				return true;
			};
			const cardSize = () => [
				Math.max(100, Math.round(card.offsetWidth)),
				Math.max(100, Math.round(card.offsetHeight))
			];
			if (useBackdrop) {
				const render = () => {
					const [cssW, cssH] = cardSize();
					renderMap(cssW, cssH, cssW, cssH, 0, 0);
					if (!card.classList.contains('cb-lg-refract-on')) {
						card.classList.add('cb-lg-refract-on');
						/* Some engines claim support but drop the value;
						   verify, else the CSS lens alone shows. */
						if (!/liquidGlassFilter/.test(getComputedStyle(card).backdropFilter || '')) {
							card.classList.remove('cb-lg-refract-on');
							svg.remove();
						}
					}
				};
				render();
				window.addEventListener('load', render);
				if (window.ResizeObserver) {
					new ResizeObserver(() => {
						clearTimeout(timer);
						timer = setTimeout(render, 150);
					}).observe(card);
				}
				return;
			}
			/* Pseudo-refraction (Safari/iOS, photo background): a
			   canvas clone of the wallpaper inside the card, aligned
			   pixel-for-pixel with the real fixed background and
			   displaced per-pixel in JS. The SVG feImage route was
			   abandoned after three rounds on real iPad hardware:
			   diagnostic grids showed WebKit either drops the
			   element filter entirely (seam continuous, no bend) or
			   applies it with an empty displacement map (whole card
			   shifted ~scale/2, rainbow fringe) depending on the
			   surrounding structure, and no markup variant bent the
			   edge. Canvas 2D sampling is deterministic in every
			   engine; the photo is same-origin (router-local file),
			   so the canvas is never tainted. Centre samples are
			   unshifted, only the 32px bevel band bends, sampling
			   up to 28px inward like the Chromium map (scale 56).
			   The tint above replicates the refraction alpha; the
			   faint silk waves over photos are not cloned (barely
			   visible). Any failure removes the clone and the CSS
			   lens underneath shows. */
			const OVERSCAN = 64;
			const clone = cloneEl = document.createElement('canvas');
			clone.className = 'cb-lg-pseudo-clone';
			clone.setAttribute('aria-hidden', 'true');
			const tint = document.createElement('div');
			tint.className = 'cb-lg-pseudo-tint';
			tint.setAttribute('aria-hidden', 'true');
			card.insertBefore(tint, card.firstChild);
			card.insertBefore(clone, card.firstChild);
			const teardown = () => {
				clone.remove(); tint.remove(); svg.remove();
				card.classList.remove('cb-lg-pseudo-on');
			};
			let naturalW = 0, naturalH = 0, raf = 0, alignTimer = 0, lastKey = '';
			const probe = new Image();
			/* Redraw the displaced clone. Geometry is measured from
			   the real fixed background box, not innerWidth/Height:
			   on iPad Safari the fixed box follows the layout
			   viewport (under the toolbar), so the visual viewport
			   size skews the cover scale and origin by tens of px. */
			const align = () => {
				if (!naturalW) return;
				const bgRect = bgImg.getBoundingClientRect();
				const vw = bgRect.width, vh = bgRect.height;
				if (!vw || !vh) return;
				const [cardW, cardH] = cardSize();
				const W = cardW + OVERSCAN * 2, H = cardH + OVERSCAN * 2;
				const rect = card.getBoundingClientRect();
				const dx = Math.round(rect.left - bgRect.left);
				const dy = Math.round(rect.top - bgRect.top);
				const key = [W, H, dx, dy, Math.round(vw), Math.round(vh)].join('x');
				if (key === lastKey) return;
				lastKey = key;
				const scale = Math.max(vw / naturalW, vh / naturalH);
				const bw = naturalW * scale, bh = naturalH * scale;
				/* Clone origin in displayed-photo coordinates, then
				   in source-image coordinates. */
				const srcX = (dx - OVERSCAN - (vw - bw) / 2) / scale;
				const srcY = (dy - OVERSCAN - (vh - bh) / 2) / scale;
				const srcW = W / scale, srcH = H / scale;
				const off = document.createElement('canvas');
				off.width = W; off.height = H;
				const octx = off.getContext('2d');
				const ctx = clone.getContext('2d');
				if (!octx || !ctx) { teardown(); return; }
				octx.drawImage(probe, srcX, srcY, srcW, srcH, 0, 0, W, H);
				let src, out;
				try {
					src = octx.getImageData(0, 0, W, H);
					out = ctx.createImageData(W, H);
				} catch (e) { teardown(); return; }
				const sd = src.data, od = out.data;
				const radius = 32, bevel = 32;
				const halfW = cardW / 2, halfH = cardH / 2;
				const ihw = halfW - radius, ihh = halfH - radius;
				for (let y = 0; y < H; y++) {
					const py = y + .5 - OVERSCAN - halfH, qy = Math.abs(py) - ihh;
					for (let x = 0; x < W; x++) {
						const px = x + .5 - OVERSCAN - halfW, qx = Math.abs(px) - ihw;
						let dist = 0, nx = 0, ny = 0;
						if (qx > 0 && qy > 0) {
							const cd = Math.hypot(qx, qy);
							dist = radius - cd;
							if (cd > 1e-4) { nx = -(Math.sign(px) * qx) / cd; ny = -(Math.sign(py) * qy) / cd; }
						} else {
							const ddx = halfW - Math.abs(px), ddy = halfH - Math.abs(py);
							if (ddx < ddy) { dist = ddx; nx = -Math.sign(px); }
							else { dist = ddy; ny = -Math.sign(py); }
						}
						let sx = x, sy = y;
						if (dist < bevel) {
							const t = dist <= 0 ? 1 : 1 - dist / bevel;
							const str = Math.pow(t, 1.4) * 28;
							sx = x + nx * str;
							sy = y + ny * str;
						}
						/* Bilinear sample, clamped to the overscan. */
						sx = Math.min(W - 1.001, Math.max(0, sx));
						sy = Math.min(H - 1.001, Math.max(0, sy));
						const x0 = Math.floor(sx), y0 = Math.floor(sy);
						const fx = sx - x0, fy = sy - y0;
						const i00 = (y0 * W + x0) * 4, i10 = i00 + 4;
						const i01 = i00 + W * 4, i11 = i01 + 4;
						const oi = (y * W + x) * 4;
						for (let ch = 0; ch < 4; ch++) {
							od[oi + ch] =
								sd[i00 + ch] * (1 - fx) * (1 - fy) +
								sd[i10 + ch] * fx * (1 - fy) +
								sd[i01 + ch] * (1 - fx) * fy +
								sd[i11 + ch] * fx * fy;
						}
					}
				}
				clone.width = W; clone.height = H;
				ctx.putImageData(out, 0, 0);
				/* Overlay gradient, same stops as .cb-login-bg-overlay
				   (its box is the viewport; the clone slice of it is
				   approximated over the clone height). */
				const grad = ctx.createLinearGradient(0, -dy + OVERSCAN, 0, -dy + OVERSCAN + vh);
				grad.addColorStop(0, 'rgba(10, 12, 24, .18)');
				grad.addColorStop(.4, 'rgba(10, 12, 24, .08)');
				grad.addColorStop(1, 'rgba(10, 12, 24, .32)');
				ctx.fillStyle = grad;
				ctx.fillRect(0, 0, W, H);
			};
			const render = align;
			const queueAlign = () => {
				if (raf) return;
				raf = requestAnimationFrame(() => { raf = 0; align(); });
			};
			probe.onload = () => {
				naturalW = probe.naturalWidth;
				naturalH = probe.naturalHeight;
				if (!naturalW || !naturalH) { teardown(); return; }
				align();
				if (!clone.isConnected) return;
				card.classList.add('cb-lg-pseudo-on');
				/* Rotation is the unreliable case: resize can fire
				   before layout settles and a centred card may not
				   change size, so listen to every viewport signal
				   and re-align once more after it settles. */
				const queueAlignSettled = () => {
					queueAlign();
					clearTimeout(alignTimer);
					alignTimer = setTimeout(align, 350);
				};
				window.addEventListener('scroll', queueAlign, { passive: true });
				window.addEventListener('resize', queueAlignSettled);
				window.addEventListener('orientationchange', queueAlignSettled);
				if (window.visualViewport) {
					window.visualViewport.addEventListener('resize', queueAlignSettled);
					window.visualViewport.addEventListener('scroll', queueAlign);
				}
				window.addEventListener('load', render);
				if (window.ResizeObserver) {
					new ResizeObserver(() => {
						queueAlign();
						clearTimeout(timer);
						timer = setTimeout(render, 150);
					}).observe(card);
				}
			};
			probe.onerror = teardown;
			probe.src = bgUrl;
		};
		const savedLang = store.get('carbon.login.lang', '');
		let lang = (savedLang === 'zh' || savedLang === 'en')
			? savedLang
			: (/^zh/i.test(document.documentElement.getAttribute('lang') || '') ? 'zh' : 'en');
		const L = () => LOGIN_I18N[lang];

		/* --- appearance capsule ---
		   Bound before refraction setup and guarded on its own, so
		   a refraction failure can never leave the capsule dead. */
		const capsule = document.getElementById('cb-lg-capsule');
		const syncCapsule = () => {
			if (!capsule) return;
			const mode = C.loginAppearance.get();
			capsule.setAttribute('data-mode', mode);
			capsule.querySelectorAll('[data-lg-mode]').forEach((btn) => {
				const m = btn.getAttribute('data-lg-mode');
				btn.classList.toggle('active', m === mode);
				btn.title = L()[m];
				btn.setAttribute('aria-label', L()[m]);
			});
		};
		try {
			if (capsule) capsule.querySelectorAll('[data-lg-mode]').forEach((btn) => {
				btn.addEventListener('click', () => {
					C.loginAppearance.set(btn.getAttribute('data-lg-mode'));
					syncCapsule();
				});
			});
		} catch (e) { /* capsule stays decorative */ }

		try { setupRefraction(); } catch (e) { /* CSS lens remains */ }

		/* --- restructure LuCI's own form fields --- */
		const form = card.querySelector('form');
		let userInput = null, passInput = null, submitBtn = null, clearBtn = null, eyeBtn = null;
		if (form) {
			/* Invisible post-login mark (no login-box change): LuCI
			   lands a fresh login on its default node (Overview),
			   and menu-prism uses this to send that landing to the
			   Prism dashboard when it is the chosen home page. */
			form.addEventListener('submit', () => {
				try { window.sessionStorage.setItem('prism.justLoggedIn', '1'); }
				catch (e) { /* storage unavailable: entry-URL rule only */ }
			});
			userInput = form.querySelector('input[name="luci_username"]')
				|| form.querySelector('input[type="text"], input:not([type])');
			passInput = form.querySelector('input[name="luci_password"]')
				|| form.querySelector('input[type="password"]');

			const wrapField = (input, icon, btn) => {
				const wrap = document.createElement('div');
				wrap.className = 'cb-lg-input-wrap';
				const iconEl = document.createElement('span');
				iconEl.className = 'cb-lg-input-icon';
				iconEl.innerHTML = icon;
				wrap.appendChild(iconEl);
				wrap.appendChild(input); /* moves LuCI's input, name/value intact */
				if (btn) wrap.appendChild(btn);
				return wrap;
			};
			const mkBtn = (html) => {
				const b = document.createElement('button');
				b.type = 'button';
				b.className = 'cb-lg-input-btn';
				b.innerHTML = html;
				return b;
			};

			if (userInput && passInput) {
				userInput.setAttribute('autocomplete', 'username');
				userInput.setAttribute('autocapitalize', 'none');
				userInput.setAttribute('autocorrect', 'off');
				userInput.setAttribute('spellcheck', 'false');
				passInput.setAttribute('autocomplete', 'current-password');

				if (!userInput.readOnly) {
					clearBtn = mkBtn(LOGIN_ICONS.clear);
					clearBtn.addEventListener('click', () => {
						userInput.value = '';
						userInput.focus();
						syncClear();
					});
					userInput.addEventListener('input', syncClear);
				}
				eyeBtn = mkBtn(LOGIN_ICONS.eye);
				eyeBtn.addEventListener('click', () => {
					const show = passInput.type === 'password';
					passInput.type = show ? 'text' : 'password';
					eyeBtn.innerHTML = show ? LOGIN_ICONS.eyeOff : LOGIN_ICONS.eye;
					eyeBtn.setAttribute('aria-label', show ? L().hidePw : L().showPw);
					passInput.focus();
				});

				const fields = document.createElement('div');
				fields.className = 'cb-lg-fields';
				fields.appendChild(wrapField(userInput, LOGIN_ICONS.user, clearBtn));
				fields.appendChild(wrapField(passInput, LOGIN_ICONS.lock, eyeBtn));

				/* LuCI's error alert (failed login) goes under the fields. */
				const alert = form.querySelector('.alert-message') || card.querySelector('.alert-message');
				const actions = form.querySelector('.cbi-page-actions');
				form.insertBefore(fields, form.firstChild);
				if (alert) {
					fields.appendChild(alert);
					if (wrap) wrap.classList.add('cb-lg-shake');
				}
				if (actions) form.appendChild(actions);
				card.classList.add('cb-lg-enhanced');
			}
			function syncClear() {
				if (clearBtn) clearBtn.classList.toggle('cb-lg-hidden', !userInput.value);
			}
			syncClear();

			/* Submit: keep LuCI's control; an <input> cannot hold the
			   chevron, so swap in a <button> with the same name/value. */
			const submit = form.querySelector('.cbi-page-actions input[type="submit"], .cbi-page-actions button[type="submit"], input[type="submit"], button[type="submit"]');
			if (submit) {
				if (submit.tagName === 'INPUT') {
					submitBtn = document.createElement('button');
					submitBtn.type = 'submit';
					if (submit.name) submitBtn.name = submit.name;
					if (submit.value) submitBtn.value = submit.value;
					submitBtn.className = submit.className + ' cb-lg-submit';
					submit.parentNode.replaceChild(submitBtn, submit);
				} else {
					submitBtn = submit;
					submitBtn.classList.add('cb-lg-submit');
				}
				let submitted = false;
				form.addEventListener('submit', (e) => {
					if (submitted) { e.preventDefault(); return; }
					submitted = true;
					/* not disabled: a disabled submitter drops its name/value */
					submitBtn.classList.add('cb-lg-submitting');
					submitBtn.innerHTML = LOGIN_ICONS.spinner + '<span>' + esc(L().signingIn) + '</span>';
				});
			}
		}

		/* --- clock / date / lunar --- */
		const el = (id) => document.getElementById(id);
		const lunarText = (date) => {
			try {
				const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
					year: 'numeric', month: 'long', day: 'numeric'
				}).formatToParts(date);
				const year = parseInt((parts.find((p) => p.type === 'relatedYear' || p.type === 'year') || {}).value, 10) || date.getFullYear();
				const month = (parts.find((p) => p.type === 'month') || {}).value || '';
				const day = parseInt((parts.find((p) => p.type === 'day') || {}).value, 10) || 1;
				const days = ['', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
					'十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
					'廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
				const stems = '甲乙丙丁戊己庚辛壬癸', branches = '子丑寅卯辰巳午未申酉戌亥';
				return stems[(year - 4) % 10] + branches[(year - 4) % 12] + '年' + month + (days[day] || day + '日');
			} catch (e) { return ''; }
		};
		const tickClock = () => {
			const now = new Date();
			const pad = (n) => String(n).padStart(2, '0');
			if (el('cb-lg-clock')) el('cb-lg-clock').textContent =
				pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
			if (el('cb-lg-weekday')) el('cb-lg-weekday').textContent = L().weekdays[now.getDay()];
			const solar = el('cb-lg-solar'), dot = el('cb-lg-date-dot'), lunar = el('cb-lg-lunar');
			if (lang === 'zh') {
				if (solar) solar.textContent = (now.getMonth() + 1) + '月' + now.getDate() + '日';
				const text = lunarText(now);
				if (dot) dot.style.display = text ? '' : 'none';
				if (lunar) { lunar.style.display = text ? '' : 'none'; lunar.textContent = text; }
			} else {
				if (solar) solar.textContent = now.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
				if (dot) dot.style.display = 'none';
				if (lunar) lunar.style.display = 'none';
			}
		};

		/* --- weather (best effort; never blocks or errors the login) --- */
		const weather = { temp: null, code: null, cityZh: '', cityEn: '' };
		const renderWeather = () => {
			const box = el('cb-lg-weather');
			if (!box || weather.temp == null) return;
			let key = 'cloudy', icon = 'cloud', cls = 'cb-lg-w-cloud';
			const code = weather.code;
			if (code === 0 || code === 1) { key = 'clearSky'; icon = 'sun'; cls = ''; }
			else if (code >= 71 && code <= 86) { key = 'snow'; icon = 'snow'; cls = 'cb-lg-w-snow'; }
			else if (code >= 51 && code <= 82) { key = 'rain'; icon = 'rain'; cls = 'cb-lg-w-rain'; }
			const iconEl = el('cb-lg-weather-icon');
			if (iconEl) { iconEl.className = 'cb-lg-weather-icon ' + cls; iconEl.innerHTML = LOGIN_ICONS[icon]; }
			if (el('cb-lg-weather-temp')) el('cb-lg-weather-temp').textContent = Math.round(weather.temp) + '°C';
			const city = lang === 'zh'
				? (weather.cityZh || weather.cityEn || L().local)
				: (weather.cityEn || weather.cityZh || L().local);
			if (el('cb-lg-weather-desc')) el('cb-lg-weather-desc').textContent = L()[key] + ' · ' + city;
			box.classList.add('cb-lg-weather-on');
		};
		const fetchJson = (url, ms) => {
			const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
			const timer = ctrl ? setTimeout(() => ctrl.abort(), ms || 4000) : null;
			return fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
				.then((r) => { if (timer) clearTimeout(timer); return r.ok ? r.json() : null; })
				.catch(() => { if (timer) clearTimeout(timer); return null; });
		};
		const weatherByCoords = (lat, lon, manual) => {
			fetchJson('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon + '&current_weather=true')
				.then((d) => {
					if (d && d.current_weather) {
						weather.temp = d.current_weather.temperature;
						weather.code = d.current_weather.weathercode;
						renderWeather();
					}
				});
			if (manual) return; /* configured city name already shown */
			[['zh-CN', 'cityZh'], ['en', 'cityEn']].forEach(([accept, field]) => {
				fetchJson('https://nominatim.openstreetmap.org/reverse?format=json&lat=' + lat + '&lon=' + lon + '&zoom=10&accept-language=' + accept, 3500)
					.then((d) => {
						const a = (d && d.address) || {};
						const city = a.city || a.town || a.county || a.state || a.country || '';
						if (city) { weather[field] = city.replace(/市$/, ''); renderWeather(); }
					});
			});
		};
		const fetchWeather = () => {
			if (typeof fetch !== 'function') return;
			/* Static preview / local dev: no external requests (also keeps
			   browser tests hermetic). A real router is reached by LAN IP
			   or hostname, never loopback. */
			if (!/^https?:$/.test(location.protocol) ||
			    /^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\])$/.test(location.hostname)) return;
			/* Manual city from theme settings wins over IP lookup, which
			   reports the proxy exit location when one is in use. */
			const box = el('cb-lg-weather');
			const mLat = box && box.getAttribute('data-weather-lat');
			const mLon = box && box.getAttribute('data-weather-lon');
			if (mLat && mLon && /^-?\d{1,3}(\.\d+)?$/.test(mLat) && /^-?\d{1,3}(\.\d+)?$/.test(mLon)) {
				weather.cityZh = weather.cityEn = box.getAttribute('data-weather-city') || '';
				weatherByCoords(mLat, mLon, true);
				return;
			}
			/* GPS only exists in secure contexts; on plain http LAN the
			   IP lookup below is the path that works. */
			if (window.isSecureContext && navigator.geolocation) {
				navigator.geolocation.getCurrentPosition(
					(pos) => weatherByCoords(pos.coords.latitude, pos.coords.longitude),
					() => {}, { timeout: 3500, maximumAge: 600000 });
			}
			fetchJson('https://ipwho.is/').then((d) => {
				if (d && d.success !== false && d.latitude && d.longitude) {
					if (!weather.cityEn) weather.cityEn = d.city || d.region || '';
					weatherByCoords(d.latitude, d.longitude);
					return;
				}
				return fetchJson('https://ipapi.co/json/').then((g) => {
					if (g && g.latitude && g.longitude) {
						if (!weather.cityEn) weather.cityEn = g.city || g.region || '';
						weatherByCoords(g.latitude, g.longitude);
					}
				});
			}).catch(() => {});
		};

		/* --- language segment (login page copy only) --- */
		const applyLang = () => {
			const seg = el('cb-lg-lang');
			if (seg) {
				seg.setAttribute('data-lang', lang);
				seg.querySelectorAll('[data-lg-lang]').forEach((btn) =>
					btn.classList.toggle('active', btn.getAttribute('data-lg-lang') === lang));
			}
			const arch = el('cb-lg-arch');
			if (arch) arch.textContent = arch.getAttribute('data-arch');
			const fw = el('cb-lg-firmware');
			if (fw) fw.textContent = L().firmware + fw.getAttribute('data-firmware');
			if (userInput) userInput.placeholder = L().account;
			if (passInput) passInput.placeholder = L().password;
			if (clearBtn) clearBtn.setAttribute('aria-label', L().clear);
			if (eyeBtn) eyeBtn.setAttribute('aria-label',
				passInput && passInput.type === 'text' ? L().hidePw : L().showPw);
			if (submitBtn && !submitBtn.classList.contains('cb-lg-submitting'))
				submitBtn.innerHTML = '<span>' + esc(L().signIn) + '</span>' + LOGIN_ICONS.chev;
			syncCapsule();
			tickClock();
			renderWeather();
		};
		const seg = el('cb-lg-lang');
		if (seg) seg.querySelectorAll('[data-lg-lang]').forEach((btn) => {
			btn.addEventListener('click', () => {
				lang = btn.getAttribute('data-lg-lang');
				store.set('carbon.login.lang', lang);
				applyLang();
			});
		});

		/* --- glare + subtle 3D tilt (desktop, motion permitting) --- */
		if (!reducedMotion()) {
			card.addEventListener('mousemove', (e) => {
				if (window.innerWidth < 768) return;
				const rect = card.getBoundingClientRect();
				const x = e.clientX - rect.left, y = e.clientY - rect.top;
				card.style.setProperty('--mx', x + 'px');
				card.style.setProperty('--my', y + 'px');
				const rotateY = ((x / rect.width) - .5) * 4;
				const rotateX = ((y / rect.height) - .5) * -4;
				/* Tilt the wrap so card refraction follows. */
				if (wrap) wrap.style.transform = 'perspective(1100px) rotateX(' + rotateX.toFixed(2) + 'deg) rotateY(' + rotateY.toFixed(2) + 'deg)';
			});
			card.addEventListener('mouseleave', () => {
				if (wrap) wrap.style.transform = 'perspective(1100px) rotateX(0deg) rotateY(0deg)';
			});
		}

		applyLang();
		setInterval(tickClock, 1000);
		fetchWeather();
		if (passInput && userInput && userInput.value && window.innerWidth >= 768) passInput.focus();
	}
	if (isLoginPage) {
		if (document.readyState === 'loading')
			document.addEventListener('DOMContentLoaded', initLoginPage);
		else
			initLoginPage();
	}

})(window, document);
