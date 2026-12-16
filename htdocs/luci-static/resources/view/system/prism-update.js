'use strict';
'require view';
'require rpc';
'require poll';
'require ui';
'require request';
'require prism.markdown as markdown';
'require prism.home as home';

/*
 * System → Prism Theme Settings. Every section talks to the
 * luci.prism_update rpcd backend; status() returns what all of them show.
 */
const call = (method, params) => rpc.declare({ object: 'luci.prism_update', method: method, params: params, expect: { '': {} }, reject: true });
const status = call('status');
const check = call('check');
const upgrade = call('upgrade', [ 'version' ]);
const configure = call('configure', [ 'mirror' ]);
const setDefaultHome = call('set_default_home', [ 'enabled' ]);
const setContentWidth = call('set_content_width', [ 'width' ]);
const setSimpleMenu = call('set_simple_menu', [ 'action', 'common', 'system' ]);
const setLogo = call('logo', [ 'action' ]);
const setLoginBackground = call('set_login_background', [ 'action', 'mode', 'city', 'opacity' ]);
const setApReport = call('set_ap_report', [ 'action' ]);

/* Must match the rpcd backend and its ACL (the only file cgi-upload may write). */
const LOGO_UPLOAD = '/tmp/prism-logo.upload';
const LOGO_MAX = 262144;
/* fixed path: this page also works while another theme is active */
const LOGO_DEFAULT = '/luci-static/prism/logo.svg';
const LOGO_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;
const LOGO_NAMES = /\.(png|jpe?g|gif|webp|svg)$/i;
const LOGIN_BG_UPLOAD = '/tmp/prism-login-bg.upload';
const LOGIN_BG_MAX = 8388608;
const LOGIN_BG_TYPES = /^image\/(png|jpeg|gif|webp)$/;
const LOGIN_BG_NAMES = /\.(png|jpe?g|gif|webp)$/i;
const MIRROR_RE = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?(\/[A-Za-z0-9._~%+-]+)*\/?$/;

/* Theme strings: Prism's bundled catalogue when the theme is active, otherwise
   LuCI's (luci-i18n-prism-* packages built from po/). */
const N_ = s => s;
const tr = (s, ...args) => (window.Carbon && typeof window.Carbon.t === 'function') ?
	window.Carbon.t(s, ...args) : (args.length ? _(s).format(...args) : _(s));
/* backend error codes → messages */
const errors = {
	/* updates */
	network: N_('Download failed. Check internet access, DNS, router time and GitHub availability.'),
	metadata: N_('Release metadata or package version is invalid. Nothing was installed.'),
	checksum: N_('The downloaded file failed its size or SHA-256 check. Nothing was installed.'),
	signature: N_('APK signature verification failed. Nothing was installed; signature checks remain enabled.'),
	install: N_('The package manager could not finish installation. See the log below.'),
	version: N_('The installed version does not match the release. Check the installation log.'),
	settings: N_('The package was installed, but restoring theme preferences failed. Check System → Language and Style.'),
	interrupted: N_('The update was interrupted. Check the installed version before trying again.'),
	stale: N_('The release changed, expired, or is no longer newer. Check for updates again.'),
	invalid: N_('Invalid update request.'),
	busy: N_('Another update operation is running.'),
	dependencies: N_('Install curl, ca-bundle and flock, and restore the Prism public key if missing.'),
	manual_install: N_('apk/opkg has no record of this Prism install (for example, it was copied by an older prism-install.sh). Run the latest prism-install.sh once, or install the APK/IPK package, to enable online upgrades.'),
	space: N_('Not enough temporary storage or unable to create update files.'),
	state: N_('Unable to access update state storage.'),
	invalid_home: N_('Invalid homepage setting.'),
	invalid_width: N_('Invalid content width setting.'),
	invalid_dashboard: N_('Invalid dashboard layout.'),
	invalid_simple_menu: N_('Invalid simple menu configuration.'),
	invalid_ap_report: N_('Invalid AP reporting request.'),
	invalid_mirror: N_('Enter an HTTPS mirror prefix such as https://mirror.example.com/ (letters, digits and . _ ~ % + - only).'),
	/* logo */
	logo_missing: N_('The uploaded file did not reach the router. Try again.'),
	logo_size: N_('The logo must be at most 256 KB.'),
	logo_type: N_('Unsupported file. Use a PNG, JPEG, WebP, GIF or SVG image.'),
	logo_unsafe: N_('This SVG contains scripts, event handlers, links or embedded documents and was rejected. Save it as a plain SVG or PNG.'),
	logo_denied: N_('Permission denied. Log out and log in again once after updating Prism, then retry.'),
	/* login background */
	login_bg_missing: N_('The uploaded file did not reach the router. Try again.'),
	login_bg_size: N_('The login background image must be at most 8 MB.'),
	login_bg_type: N_('Unsupported file. Use a PNG, JPEG, WebP or GIF image.'),
	invalid_login_bg: N_('Invalid login background setting.'),
	weather_city_not_found: N_('City not found. Check the name and try again; the previous weather location was kept.'),
	weather_network: N_('Could not look up the city. Check internet access, DNS and router time; the previous weather location was kept.'),
	bing_network: N_('Could not download the Bing wallpaper. Check internet access, DNS and router time; it will retry automatically.')
};
const message = code => errors[code] ? tr(errors[code]) : String(code || '');
const sameVersion = (a, b) => !!a && !!b && String(a).replace(/-r?(\d+)$/, '-r$1') === String(b).replace(/-r?(\d+)$/, '-r$1');
const writable = () => L.hasViewPermission();

/* LuCI's E() renders a null array item as the text "null": never pass one */
/* Settings are grouped like a system preferences pane: a small heading over a
   card of rows. Each row is a title (with an optional "?" tip holding the long
   explanation), one short status line, and its controls on the right. */
const group = (title, rows) => E('div', { 'class': 'cb-set-group' }, [
	E('h3', { 'class': 'cb-set-heading' }, [title]),
	E('div', { 'class': 'cb-set-card' }, rows)
]);
const note = () => E('p', { 'class': 'cb-update-note cb-set-sub', 'role': 'status', 'aria-live': 'polite' });
function row({ title, labelFor, tip, status, control, extra, cls }) {
	const heading = E('h3', {}, [labelFor ? E('label', { 'for': labelFor }, [title]) : title].concat(tip ? [hint(tip)] : []));
	return E('section', { 'class': 'cbi-section cb-set-row' + (cls ? ' ' + cls : '') }, [
		E('div', { 'class': 'cb-set-label' }, [heading].concat(status ? [status] : []))
	].concat(control ? [E('div', { 'class': 'cb-set-control' }, [control])] : [], extra || []));
}
/* a collapsible row (release notes, installation log) */
const foldRow = (title, open, children) => E('details', Object.assign({ 'class': 'cb-set-row cb-set-fold' }, open ? { 'open': '' } : {}),
	[E('summary', {}, [title])].concat(children));
/* "?" toggletip: hover or keyboard focus shows the text, a click or tap pins it,
   Esc or a click elsewhere closes it. Keeps long explanations off the page. */
let hintSeq = 0;
function hint(text) {
	const id = 'cb-hint-' + (++hintSeq);
	let wrap = null;
	const outside = (e) => { if (!wrap.contains(e.target)) setOpen(false); };
	const setOpen = (on) => {
		wrap.classList.toggle('open', on);
		button.setAttribute('aria-expanded', on ? 'true' : 'false');
		if (on) document.addEventListener('pointerdown', outside, true);
		else document.removeEventListener('pointerdown', outside, true);
	};
	const button = E('button', {
		'type': 'button', 'class': 'cb-hint-btn', 'aria-label': tr('About this setting'),
		'aria-describedby': id, 'aria-expanded': 'false',
		'click': () => setOpen(!wrap.classList.contains('open')),
		'keydown': (e) => { if (e.key === 'Escape') setOpen(false); }
	}, ['?']);
	wrap = E('span', { 'class': 'cb-hint' }, [button, E('span', { 'class': 'cb-hint-bubble', 'id': id, 'role': 'tooltip' }, [text])]);
	return wrap;
}
const actions = (children) => E('div', { 'class': 'cb-update-actions' }, children);
const external = (href, text) => E('a', { 'href': href, 'target': '_blank', 'rel': 'noopener noreferrer' }, text);

/* ---- custom logo: preview, upload (cgi-upload → rpcd validation), restore default ---- */
function logoSection(data) {
	let logoUrl = data.logo || '';
	const preview = E('img', { 'class': 'cb-logo-preview', 'alt': tr('Current logo') });
	const state = note();
	const input = E('input', {
		'type': 'file', 'id': 'prism-logo-file', 'hidden': true,
		'accept': 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg',
		'change': () => {
			const file = input.files && input.files[0];
			input.value = '';
			if (!file) return;
			if (!LOGO_TYPES.test(file.type) && !LOGO_NAMES.test(file.name)) { state.textContent = message('logo_type'); return; }
			if (!file.size || file.size > LOGO_MAX) { state.textContent = message('logo_size'); return; }
			return apply(() => upload(file), tr('Logo saved.'));
		}
	});
	const uploadButton = E('button', { 'class': 'cbi-button cbi-button-action', 'click': () => input.click() }, tr('Upload logo…'));
	const resetButton = E('button', { 'class': 'cbi-button cbi-button-reset', 'click': () => apply(() => setLogo('reset'), tr('The default logo is restored.')) }, tr('Restore default'));

	const paint = () => {
		const src = logoUrl || LOGO_DEFAULT;
		preview.src = src;
		uploadButton.disabled = !writable();
		resetButton.disabled = !logoUrl || !writable();
		/* the rest of the page follows without a reload */
		document.querySelectorAll('.cb-brand-logo, .cb-hero-icon img').forEach((img) => {
			img.src = src;
			if (logoUrl) img.setAttribute('data-custom', ''); else img.removeAttribute('data-custom');
		});
		document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((link) => {
			link.href = src;
			if (logoUrl) link.removeAttribute('type');
		});
	};
	async function upload(file) {
		const form = new FormData();
		form.append('sessionid', rpc.getSessionID());
		form.append('filename', LOGO_UPLOAD);
		form.append('filedata', file);
		const res = await request.post(L.env.cgi_base + '/cgi-upload', form, { timeout: 0 });
		if (res.status === 403) return { error: 'logo_denied' };
		if (!res.ok) throw new Error(res.statusText || ('HTTP ' + res.status));
		return setLogo('set');
	}
	async function apply(action, done) {
		uploadButton.disabled = resetButton.disabled = true;
		state.textContent = tr('Saving…');
		try {
			const result = await action();
			if (result.error) state.textContent = message(result.error);
			else { logoUrl = result.logo || ''; state.textContent = done; }
		}
		catch (e) { state.textContent = e.message; }
		paint();
	}
	paint();

	return row({
		title: tr('Logo'), status: state,
		tip: tr('Shown in the sidebar, on the login page, on the overview and as the browser icon. PNG, JPEG, WebP, GIF or SVG up to 256 KB; a square image of at least 128 × 128 pixels looks best. The logo is kept across theme updates and firmware upgrades that keep settings.'),
		control: E('div', { 'class': 'cb-logo-row' }, [preview, E('div', { 'class': 'cb-logo-actions' }, [uploadButton, resetButton, input])])
	});
}

/* ---- login background: default gradient, custom upload, Bing daily ---- */
function loginBgSection(data) {
	let mode = [ 'custom', 'bing' ].includes(data.login_bg_mode) ? data.login_bg_mode : 'default';
	let url = data.login_bg_url || '';
	let customUrl = data.login_bg_custom_url || '';
	let bingTitle = data.login_bg_bing_title || '';
	let bingDate = data.login_bg_bing_date || '';
	const options = [
		{ value: 'default', label: tr('Default') },
		{ value: 'custom', label: tr('Custom image') },
		{ value: 'bing', label: tr('Bing daily wallpaper') }
	];
	const state = note();
	const info = note();
	const previewImg = E('img', { 'alt': tr('Current login background') });
	const preview = E('div', { 'class': 'cb-loginbg-preview' }, [previewImg]);
	const input = E('input', {
		'type': 'file', 'id': 'prism-login-bg-file', 'hidden': true,
		'accept': 'image/png,image/jpeg,image/webp,image/gif',
		'change': () => {
			const file = input.files && input.files[0];
			input.value = '';
			if (!file) return;
			if (!LOGIN_BG_TYPES.test(file.type) && !LOGIN_BG_NAMES.test(file.name)) { state.textContent = message('login_bg_type'); return; }
			if (!file.size || file.size > LOGIN_BG_MAX) { state.textContent = message('login_bg_size'); return; }
			return apply(() => upload(file), tr('Custom login background saved.'));
		}
	});
	const uploadButton = E('button', { 'class': 'cbi-button cbi-button-action', 'click': () => input.click() }, tr('Upload image…'));
	const refreshButton = E('button', { 'class': 'cbi-button cbi-button-action', 'click': () => apply(() => setLoginBackground('refresh', '', '', ''), tr('Bing wallpaper refreshed.')) }, tr('Refresh now'));
	const removeButton = E('button', { 'class': 'cbi-button cbi-button-reset', 'click': () => apply(() => setLoginBackground('remove_custom', '', '', ''), tr('Custom login background removed.')) }, tr('Remove custom image'));

	let pickerInput = null;
	const syncValue = () => {
		if (picker) picker.set(mode);
		if (pickerInput) pickerInput.value = mode;
	};
	const paint = () => {
		previewImg.hidden = !url;
		previewImg.src = url || '';
		refreshButton.hidden = mode !== 'bing';
		removeButton.hidden = !customUrl;
		uploadButton.disabled = refreshButton.disabled = removeButton.disabled = !writable();
		if (pickerInput) pickerInput.disabled = !writable();
		info.textContent = mode === 'bing' ?
			(bingTitle ? tr('Today\'s Bing wallpaper: %s', bingDate ? bingTitle + ' · ' + bingDate : bingTitle) : '') :
			mode === 'custom' && !customUrl ? tr('Upload an image to use it as the login background.') : '';
		syncValue();
	};
	async function upload(file) {
		const form = new FormData();
		form.append('sessionid', rpc.getSessionID());
		form.append('filename', LOGIN_BG_UPLOAD);
		form.append('filedata', file);
		const res = await request.post(L.env.cgi_base + '/cgi-upload', form, { timeout: 0 });
		if (res.status === 403) return { error: 'logo_denied' };
		if (!res.ok) throw new Error(res.statusText || ('HTTP ' + res.status));
		return setLoginBackground('upload', '', '', '');
	}
	async function apply(action, done) {
		uploadButton.disabled = refreshButton.disabled = removeButton.disabled = true;
		if (pickerInput) pickerInput.disabled = true;
		state.textContent = tr('Saving…');
		try {
			const result = await action();
			if (result.error) state.textContent = message(result.error);
			else {
				mode = [ 'custom', 'bing' ].includes(result.login_bg_mode) ? result.login_bg_mode : 'default';
				url = result.login_bg_url || '';
				customUrl = result.login_bg_custom_url || '';
				bingTitle = result.login_bg_bing_title || '';
				bingDate = result.login_bg_bing_date || '';
				state.textContent = result.warning ? message(result.warning) : done;
			}
		}
		catch (e) {
			state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
		}
		paint();
	}
	const onSelect = (next) => {
		if (!writable() || next === mode) { syncValue(); return; }
		return apply(() => setLoginBackground('set_mode', next, '', ''),
			next === 'bing' ? tr('Bing daily wallpaper enabled.') : tr('Login background saved.'));
	};
	const picker = window.Carbon && typeof window.Carbon.listbox === 'function' ? window.Carbon.listbox({
		options, value: mode, label: tr('Login background'), matchWidth: true,
		onChange: next => onSelect(next)
	}) : null;
	pickerInput = picker ? picker.el : E('select', {
		'id': 'prism-login-background', 'class': 'cbi-input-select',
		'change': () => onSelect(pickerInput.value)
	}, options.map(option => E('option', { 'value': option.value }, option.label)));
	pickerInput.id = 'prism-login-background';
	paint();

	return row({
		title: tr('Login background'), labelFor: 'prism-login-background', status: state,
		tip: tr('Shown behind the login card. Default keeps the current gradient. A custom image (PNG, JPEG, WebP or GIF up to 8 MB) is kept across upgrades. Bing daily wallpaper downloads the Bing image of the day and refreshes it automatically.'),
		control: E('div', { 'class': 'cb-loginbg-row' }, [
			preview,
			E('div', { 'class': 'cb-loginbg-actions' }, [
				pickerInput,
				E('div', { 'class': 'cb-loginbg-buttons' }, [uploadButton, refreshButton, removeButton, input]),
				info
			])
		])
	});
}

/* ---- login card position: centered or left (mobile always centers) ---- */
function loginPositionSection(data) {
	let position = data.login_position === 'left' ? 'left' : 'center';
	const options = [
		{ value: 'center', label: tr('Center') },
		{ value: 'left', label: tr('Left') }
	];
	const state = note();
	let input = null;
	const syncValue = (next) => {
		if (picker) picker.set(next);
		if (input) input.value = next;
	};
	const onSelect = async (next) => {
		if (!writable() || input.disabled || next === position) return;
		input.disabled = true;
		state.textContent = tr('Saving…');
		try {
			const result = await setLoginBackground('set_position', next, '', '');
			if (result && result.error) state.textContent = message(result.error);
			else {
				position = result && result.login_position === 'left' ? 'left' : 'center';
				state.textContent = tr('Saved.');
			}
		}
		catch (e) {
			state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
		}
		finally {
			syncValue(position);
			input.disabled = !writable();
		}
	};
	const picker = window.Carbon && typeof window.Carbon.listbox === 'function' ? window.Carbon.listbox({
		options, value: position, label: tr('Login card position'), matchWidth: true,
		onChange: next => onSelect(next)
	}) : null;
	input = picker ? picker.el : E('select', {
		'id': 'prism-login-position', 'class': 'cbi-input-select',
		'change': () => onSelect(input.value)
	}, options.map(option => E('option', { 'value': option.value }, option.label)));
	input.id = 'prism-login-position';
	input.value = position;
	input.disabled = !writable();
	return row({
		title: tr('Login card position'), labelFor: 'prism-login-position', status: state,
		tip: tr('Where the login card sits on the login page. On narrow screens it always stays centered.'),
		control: input
	});
}

/* ---- login card opacity: 0 fully transparent, 1 current glass look ---- */
function loginOpacitySection(data) {
	const clamp = (v) => {
		const n = parseFloat(v);
		return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
	};
	let opacity = clamp(data.login_opacity);
	const state = note();
	const value = E('output', { 'class': 'cb-opacity-value', 'for': 'prism-login-opacity' }, opacity.toFixed(2));
	const input = E('input', {
		'type': 'range', 'id': 'prism-login-opacity', 'class': 'cb-opacity-range',
		'min': '0', 'max': '1', 'step': '0.05', 'value': String(opacity),
		'aria-label': tr('Login card opacity'),
		'input': () => { value.textContent = clamp(input.value).toFixed(2); },
		'change': () => save()
	});
	async function save() {
		if (!writable() || input.disabled) return;
		const next = clamp(input.value);
		if (next === opacity) return;
		input.disabled = true;
		state.textContent = tr('Saving…');
		try {
			const result = await setLoginBackground('set_opacity', '', '', next.toFixed(2));
			if (result && result.error) state.textContent = message(result.error);
			else {
				opacity = clamp(result && result.login_opacity);
				state.textContent = tr('Saved.');
			}
		}
		catch (e) {
			state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
		}
		finally {
			input.value = String(opacity);
			value.textContent = opacity.toFixed(2);
			input.disabled = !writable();
		}
	}
	input.disabled = !writable();
	return row({
		title: tr('Login card opacity'), labelFor: 'prism-login-opacity', status: state,
		tip: tr('Transparency of the login card background. 1 keeps the current glass look; 0 makes the card fully transparent so only the text and controls float over the background.'),
		control: E('div', { 'class': 'cb-opacity-row' }, [input, value])
	});
}

/* ---- login weather location: manual city beats IP lookup (proxy exits) ---- */
function weatherSection(data) {
	let city = data.weather_city || '';
	let name = data.weather_name || '';
	const state = note();
	const paint = () => {
		state.textContent = name ?
			tr('Login page weather uses %s.', name) :
			tr('Automatic (by IP address).');
	};
	const input = E('input', {
		'type': 'text', 'id': 'prism-weather-city', 'class': 'cbi-input-text',
		'placeholder': tr('City name (empty = automatic)'),
		'maxlength': 80, 'autocomplete': 'off',
		'keydown': (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }
	});
	input.value = city;
	const saveButton = E('button', { 'class': 'cbi-button cbi-button-action', 'click': () => save() }, tr('Save'));
	async function save() {
		if (!writable() || input.disabled) return;
		const next = input.value.trim();
		input.disabled = saveButton.disabled = true;
		state.textContent = tr('Saving…');
		try {
			const result = await setLoginBackground('set_weather', '', next, '');
			if (result && result.error) {
				state.textContent = message(result.error);
				input.value = city;
			}
			else {
				city = (result && result.weather_city) || '';
				name = (result && result.weather_name) || '';
				input.value = city;
				paint();
				if (name) state.textContent = tr('Weather location saved: %s', name);
			}
		}
		catch (e) {
			state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
			input.value = city;
		}
		finally {
			input.disabled = saveButton.disabled = !writable();
		}
	}
	input.disabled = saveButton.disabled = !writable();
	paint();
	return row({
		title: tr('Weather location'), labelFor: 'prism-weather-city', status: state,
		tip: tr('City shown in the login page weather bar. Leave empty to locate automatically by IP address; set a city if a proxy makes the automatic location wrong.'),
		control: E('div', { 'class': 'cb-weather-row' }, [input, saveButton])
	});
}

/* The Prism dashboard is the default landing page; offer an override only
 * when the firmware actually selects another page as its home. */
function homeSection(data) {
	let enabled = data.default_home === true;
	const state = note();
	const input = E('input', {
		'type': 'checkbox', 'id': 'prism-default-home',
		'change': async () => {
			if (!writable() || input.disabled) return;
			const next = input.checked;
			input.disabled = true;
			state.textContent = tr('Saving…');
			try {
				const result = await setDefaultHome(next ? '1' : '0');
				if (result.error) state.textContent = message(result.error);
				else { enabled = result.default_home === true; state.textContent = tr('Saved.'); }
			}
			catch (e) { state.textContent = e.message; }
			finally { input.checked = enabled; input.disabled = !writable(); }
		}
	});
	input.checked = enabled;
	input.disabled = !writable();
	return row({
		title: tr('Use Prism as the homepage'), labelFor: 'prism-default-home', status: state,
		tip: tr('Off keeps the firmware homepage. On opens the Prism dashboard after login. The logo always opens the Prism dashboard.'),
		control: E('span', { 'class': 'cbi-checkbox' }, [input])
	});
}

function widthSection(data) {
	let width = data.content_width === 'full' ? 'full' : 'standard';
	const options = [
		{ value: 'standard', label: tr('Standard') },
		{ value: 'full', label: tr('Full width') }
	];
	const state = note();
	const applyDom = (next) => {
		if (window.Carbon && window.Carbon.contentWidth && typeof window.Carbon.contentWidth.set === 'function')
			window.Carbon.contentWidth.set(next);
		else if (document.documentElement) {
			if (next === 'full') document.documentElement.setAttribute('data-content-width', 'full');
			else document.documentElement.removeAttribute('data-content-width');
		}
	};
	let input = null;
	const syncValue = (next) => {
		if (picker) picker.set(next);
		if (input) input.value = next;
	};
	const onSelect = async (next) => {
		if (!writable() || input.disabled || next === width) return;
		input.disabled = true;
		state.textContent = tr('Saving…');
		try {
			const result = await setContentWidth(next);
			if (result && result.error) state.textContent = message(result.error);
			else {
				width = result && result.content_width === 'full' ? 'full' : 'standard';
				applyDom(width);
				state.textContent = tr('Saved.');
			}
		}
		catch (e) {
			state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
		}
		finally {
			syncValue(width);
			input.disabled = !writable();
		}
	};
	/* Reuse the theme picker; keep this page usable under other themes too. */
	const picker = window.Carbon && typeof window.Carbon.listbox === 'function' ? window.Carbon.listbox({
		options, value: width, label: tr('Content width'), matchWidth: true,
		onChange: next => onSelect(next)
	}) : null;
	input = picker ? picker.el : E('select', {
		'id': 'prism-content-width', 'class': 'cbi-input-select',
		'change': () => onSelect(input.value)
	}, options.map(option => E('option', { 'value': option.value }, option.label)));
	input.id = 'prism-content-width';
	input.value = width;
	input.disabled = !writable();
	return row({
		title: tr('Content width'), labelFor: 'prism-content-width', status: state,
		tip: tr('Standard keeps a consistent maximum width across pages (1240–1720 px by screen size). Full width fills the available screen width. Saved on this router across devices and firmware upgrades.'),
		control: input
	});
}

/* ---- Prism dashboard modules: switches + order (same browser-local
 * layout the dashboard page applies; key shared with dashboard.js) ---- */
function dashboardModulesSection() {
	const MODULES = [
		['hero', tr('Router overview')],
		['weather', tr('Weather & environment')],
		['internet', tr('Internet information')],
		['topology', tr('Network topology') + ' (LAN / Wi-Fi)'],
		['traffic', tr('Live Traffic') + ' (WAN / LAN)'],
		['resources', tr('System resources')],
		['apps', tr('Application traffic (DPI)')],
		['clients', tr('Clients')],
		['ports', tr('Physical interfaces') + ' / USB']
	];
	const KEY = 'prism.dashboard.modules.v1';
	const defaults = () => MODULES.map(m => ({ key: m[0], on: true }));
	const load = () => {
		try {
			const parsed = JSON.parse(window.localStorage.getItem(KEY) || 'null');
			if (!Array.isArray(parsed)) return defaults();
			const known = {}, seen = {}, out = [];
			MODULES.forEach(m => { known[m[0]] = true; });
			parsed.forEach(m => {
				if (m && known[m.key] && !seen[m.key]) {
					seen[m.key] = true;
					out.push({ key: m.key, on: m.on !== false });
				}
			});
			MODULES.forEach((m, idx) => { if (!seen[m[0]]) out.splice(Math.min(idx, out.length), 0, { key: m[0], on: true }); });
			return out.some(m => m.on) ? out : defaults();
		}
		catch (e) { return defaults(); }
	};
	let layout = load();
	const state = note();
	const list = E('div', { 'class': 'cb-dashmod-list' });
	const save = () => {
		try { window.localStorage.setItem(KEY, JSON.stringify(layout)); } catch (e) { /* private mode */ }
		state.textContent = tr('Saved.');
	};
	const resetButton = E('button', {
		'type': 'button', 'class': 'cbi-button cbi-button-reset',
		'click': () => {
			layout = defaults();
			try { window.localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
			paint();
			state.textContent = tr('Default dashboard layout restored.');
		}
	}, tr('Restore default'));
	function paint() {
		const labelOf = {};
		MODULES.forEach(m => { labelOf[m[0]] = m[1]; });
		const onCount = layout.filter(m => m.on).length;
		const rows = layout.map((m, idx) => {
			const input = E('input', {
				'type': 'checkbox', 'aria-label': labelOf[m.key],
				'change': () => {
					if (!input.checked && onCount <= 1) {
						input.checked = true;
						state.textContent = tr('Keep at least one panel visible.');
						return;
					}
					m.on = input.checked;
					save();
					paint();
				}
			});
			input.checked = m.on;
			input.disabled = !writable();
			const move = (dir) => {
				const j = idx + dir;
				if (j < 0 || j >= layout.length) return;
				[layout[idx], layout[j]] = [layout[j], layout[idx]];
				save();
				paint();
			};
			const up = E('button', {
				'type': 'button', 'class': 'cbi-button cb-dashmod-move',
				'aria-label': tr('Move up'), 'click': () => move(-1)
			}, '↑');
			const down = E('button', {
				'type': 'button', 'class': 'cbi-button cb-dashmod-move',
				'aria-label': tr('Move down'), 'click': () => move(1)
			}, '↓');
			up.disabled = idx === 0 || !writable();
			down.disabled = idx === layout.length - 1 || !writable();
			return E('div', { 'class': 'cb-dashmod-row' + (m.on ? '' : ' is-off') }, [
				E('span', { 'class': 'cb-dashmod-name' }, labelOf[m.key]),
				up, down,
				E('span', { 'class': 'cbi-checkbox' }, [input])
			]);
		});
		if (typeof list.replaceChildren === 'function') list.replaceChildren(...rows);
		else list.children = rows;
		resetButton.disabled = !writable();
	}
	paint();
	return row({
		title: tr('Prism dashboard modules'), status: state,
		tip: tr('Choose which modules appear on the Prism dashboard and arrange their order. Saved in this browser.'),
		control: actions([resetButton]),
		extra: [list]
	});
}

function simpleMenuSection(data) {
	let custom = !!data.simple_menu_custom;
	const canOpen = !!(window.Carbon && typeof window.Carbon.openSimpleMenuCustomizer === 'function');
	const state = note();
	const openButton = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-action',
		'click': () => {
			if (window.Carbon && typeof window.Carbon.openSimpleMenuCustomizer === 'function')
				window.Carbon.openSimpleMenuCustomizer(openButton);
		}
	}, tr('Customize simple menu'));
	const resetButton = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-reset',
		'click': async () => {
			openButton.disabled = resetButton.disabled = true;
			state.textContent = tr('Saving…');
			try {
				const result = await setSimpleMenu('reset', '', '');
				if (result && result.error) state.textContent = message(result.error);
				else {
					custom = false;
					if (window.Carbon && typeof window.Carbon.setSimpleMenuAttr === 'function')
						window.Carbon.setSimpleMenuAttr('');
					state.textContent = tr('Default simple menu restored.');
				}
			}
			catch (e) {
				state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
			}
			finally {
				openButton.disabled = !canOpen || !writable();
				resetButton.disabled = !custom || !writable();
			}
		}
	}, tr('Restore default'));
	const paintState = () => {
		state.textContent = !canOpen ? tr('Switch to Prism theme to customize the simple menu.') :
			(custom ? tr('Using a custom simple menu.') : tr('Using the default simple menu.'));
		openButton.disabled = !canOpen || !writable();
		resetButton.disabled = !custom || !writable();
	};
	if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
		document.addEventListener('carbon:simple-menu-change', (e) => {
			custom = !!(e && e.detail && e.detail.custom);
			paintState();
		});
	}
	paintState();
	return row({
		title: tr('Simple menu'), status: state,
		tip: tr('Choose which pages appear in the Simple sidebar and arrange their order. Saved on this router across devices and firmware upgrades.'),
		control: actions([openButton, resetButton])
	});
}

/* ---- downstream AP station reporting token ----
 * The AP runs prism-ap-report (served from /luci-static/prism/) and
 * POSTs its wireless stations to this router with this token, so the
 * dashboard can tell Wi-Fi clients behind the AP from wired ones.
 * No token = receiver off. See docs/ap-report.md. */
function apReportSection(data) {
	let token = typeof data.ap_report_token === 'string' ? data.ap_report_token : '';
	const state = note();
	const input = E('input', {
		'type': 'text', 'id': 'prism-ap-report-token', 'readonly': '',
		'class': 'cbi-input-text', 'autocomplete': 'off',
		'placeholder': tr('Not set — reporting is off')
	});
	const paint = () => {
		input.value = token;
		clearButton.disabled = !token || !writable();
		generateButton.disabled = !writable();
	};
	const run = async (action) => {
		generateButton.disabled = clearButton.disabled = true;
		state.classList.remove('cb-set-sub-error');
		state.textContent = tr('Saving…');
		try {
			const result = await setApReport(action);
			if (result && result.error) {
				state.classList.add('cb-set-sub-error');
				state.textContent = message(result.error);
			}
			else {
				token = typeof result.ap_report_token === 'string'
					? result.ap_report_token : '';
				state.textContent = token
					? tr('Token saved. Copy it into the AP script config.')
					: tr('Reporting turned off.');
			}
		}
		catch (e) {
			state.classList.add('cb-set-sub-error');
			state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
		}
		finally { paint(); }
	};
	const generateButton = E('button', {
		'type': 'button', 'class': 'cbi-button cbi-button-action',
		'click': () => run('generate')
	}, tr('Generate token'));
	const clearButton = E('button', {
		'type': 'button', 'class': 'cbi-button cbi-button-reset',
		'click': () => run('clear')
	}, tr('Turn off'));
	paint();
	return row({
		title: tr('AP station reporting'), labelFor: 'prism-ap-report-token',
		status: state,
		tip: tr('For a downstream AP (for example a Xiaomi router in AP mode behind this router): install prism-ap-report on the AP and put this token in its config. The AP then reports its Wi-Fi stations here, so the dashboard can tell wireless clients from wired ones. No token means reporting is off.'),
		control: E('div', { 'class': 'cb-weather-row' },
			[input, generateButton, clearButton])
	});
}

/* ---- download mirror for online updates ---- */
function mirrorSection(data) {
	const input = E('input', {
		'class': 'cbi-input-text', 'id': 'prism-mirror', 'type': 'url', 'inputmode': 'url', 'maxlength': '200',
		'placeholder': 'https://mirror.example.com/', 'spellcheck': 'false', 'autocomplete': 'off', 'value': data.mirror || ''
	});
	const state = note();
	const save = E('button', { 'class': 'cbi-button cbi-button-save', 'click': async () => {
		const value = input.value.trim();
		if (value && !MIRROR_RE.test(value)) { state.textContent = message('invalid_mirror'); return; }
		save.disabled = true;
		try {
			const result = await configure(value);
			if (result.error) state.textContent = message(result.error);
			else {
				input.value = result.mirror || '';
				state.textContent = result.mirror ? tr('Saved. Downloads try the mirror first, then GitHub.') : tr('Saved. Downloads use GitHub directly.');
			}
		}
		catch (e) { state.textContent = e.message; }
		finally { save.disabled = !writable(); }
	} }, tr('Save'));
	if (!writable()) { input.disabled = true; save.disabled = true; }

	return row({
		title: tr('Download mirror'), labelFor: 'prism-mirror', status: state, cls: 'cb-set-wide',
		tip: tr('Optional. If GitHub downloads are slow or blocked, enter an HTTPS prefix that proxies GitHub links, for example https://mirror.example.com/ for https://mirror.example.com/https://github.com/…. Release information is still read from GitHub, and the downloaded file must match the size and SHA-256 published there; GitHub is tried if the mirror fails.'),
		control: E('div', { 'class': 'cb-update-field' }, [input, save])
	});
}

/* ---- online updates: status polled every 2 s; returns the sections and the poll ---- */
function updateSections(data) {
	let current = data, pending = false, renderedNotes;
	const installedText = E('strong');
	const latestText = E('strong');
	const stateText = note();
	const errorText = E('p', { 'role': 'alert', 'class': 'alert-message warning cb-set-alert', 'hidden': true });
	const securityText = E('span');
	const notes = E('div', { 'class': 'cb-release-notes', 'tabindex': '0', 'role': 'region', 'aria-label': tr('Release notes') });
	const logs = E('pre', { 'style': 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:16rem;overflow:auto' });
	const refresh = E('button', { 'class': 'cbi-button cbi-button-action', 'click': () => {
		ui.menu.flushCache();
		window.location.reload();
	} }, tr('Reload page'));
	const checkButton = E('button', { 'class': 'cbi-button cbi-button-action', 'click': () => run(check) }, tr('Check for updates'));
	const updateButton = E('button', { 'class': 'cbi-button cbi-button-positive', 'click': () => {
		if (!current.can_upgrade || current.busy || pending || !writable()) return;
		const version = current.latest;
		ui.showModal(tr('Update Prism'), [
			E('p', {}, tr('Install version %s? Your theme preferences will be retained. Do not power off the router during installation.', version)),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, tr('Cancel')), ' ',
				E('button', { 'class': 'cbi-button cbi-button-positive', 'click': () => { ui.hideModal(); return run(() => upgrade(version)); } }, tr('Confirm update'))
			])
		]);
	} }, tr('Install update'));

	function paint(value) {
		current = value;
		installedText.textContent = value.current || tr('Unknown');
		latestText.textContent = value.latest || tr('Not checked');
		const labels = {
			checking: N_('Checking for updates…'), downloading: N_('Downloading update…'),
			verifying: N_('Verifying update…'), installing: N_('Installing update…'),
			success: N_('Update complete. Reload this page to use the new version.'),
			failed: N_('Update failed.')
		};
		stateText.textContent = labels[value.state] ? tr(labels[value.state]) :
			value.can_upgrade ? tr('A new version is available.') :
			sameVersion(value.current, value.latest) ? tr('You are using the latest version.') : tr('Check the latest stable Prism release.');
		const issue = value.error || value.reason;
		errorText.textContent = message(issue); errorText.hidden = !issue;
		securityText.textContent = value.manager === 'apk' ?
			tr('APK signature, SHA-256 and file size are verified before installation. Your signature checks remain enabled.') :
			tr('IPK updates are downloaded over HTTPS and checked against the release SHA-256 and file size.');
		// Keep selection, focus and scroll position while status polls every 2s.
		const nextNotes = value.notes || '';
		if (nextNotes !== renderedNotes) {
			if (nextNotes) notes.innerHTML = markdown.render(nextNotes);
			else notes.textContent = tr('Release notes will appear after checking.');
			renderedNotes = nextNotes;
		}
		logs.textContent = value.log || tr('No installation log yet.');
		checkButton.disabled = pending || value.busy || !!value.reason;
		updateButton.disabled = pending || value.busy || !value.can_upgrade || !writable();
		refresh.hidden = value.state !== 'success';
	}
	async function sync() {
		try { paint(await status()); }
		catch (e) {
			errorText.hidden = false;
			errorText.textContent = tr('Connection interrupted. Progress will resume when LuCI reconnects. %s', e.message);
			checkButton.disabled = true; updateButton.disabled = true;
		}
	}
	async function run(action) {
		if (pending) return;
		pending = true; paint(current);
		let issue;
		try { const result = await action(); if (result.error) issue = message(result.error); }
		catch (e) { issue = e.message; }
		finally { pending = false; await sync(); }
		if (issue) { errorText.textContent = issue; errorText.hidden = false; }
	}
	paint(data);

	return {
		sync: sync,
		main: row({
			title: E('span', { 'class': 'cb-update-versions' }, [
				E('span', {}, [tr('Installed version'), ' ', installedText]),
				E('span', {}, [tr('Latest stable version'), ' ', latestText])
			]),
			tip: securityText, status: stateText,
			control: actions([checkButton, updateButton, refresh]),
			extra: [errorText]
		}),
		/* open while there is something new to read */
		notes: foldRow(tr('Release notes'), !!data.can_upgrade, [
			notes,
			E('p', { 'class': 'cb-set-link' }, [external('https://github.com/xzjun/luci-theme-prism/releases', tr('View releases on GitHub'))])
		]),
		log: foldRow(tr('Installation log'), false, [logs])
	};
}

return view.extend({
	load() {
		return Promise.all([status(), ui.menu.load().catch(() => null)]).then(([data, tree]) =>
			Object.assign({}, data, { home_info: home.inspect(tree) }));
	},
	render(data) {
		const updates = updateSections(data);
		this.pollStatus = updates.sync;
		poll.add(updates.sync, 2);
		const customHome = data.home_info?.hasDashboard && data.home_info.path && data.home_info.path !== 'admin/status/prism-dashboard';
		return E('div', { 'class': 'cbi-map cb-update' }, [
			E('h2', {}, tr('Prism Theme Settings')),
			group(tr('Appearance'), [...(customHome ? [homeSection(data)] : []), logoSection(data), loginBgSection(data), loginPositionSection(data), loginOpacitySection(data), weatherSection(data), widthSection(data)]),
			group(tr('Customize'), [dashboardModulesSection(), simpleMenuSection(data), apReportSection(data)]),
			group(tr('Updates'), [updates.main, updates.notes, mirrorSection(data), updates.log])
		]);
	},
	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
