'use strict';

// Liquid Glass login page: template structure, no external assets, the
// JS enhancement keeps LuCI's real form, and login appearance/language
// stay isolated from the post-login settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const header = fs.readFileSync('ucode/template/themes/carbon/header.ut', 'utf8');
const footer = fs.readFileSync('ucode/template/themes/carbon/footer.ut', 'utf8');
const css = fs.readFileSync('styles/04-login.css', 'utf8');
const js = fs.readFileSync('htdocs/luci-static/carbon/carbon.js', 'utf8');
const settings = fs.readFileSync('htdocs/luci-static/resources/view/system/carbon-update.js', 'utf8');

test('login template renders the liquid glass chrome around LuCI form', () => {
	for (const marker of [
		'cb-lg-wallpaper-light', 'cb-lg-wallpaper-dark', 'cb-lg-wave-1',
		'cb-lg-glare', 'cb-lg-capsule', 'data-lg-mode="auto"',
		'data-lg-mode="light"', 'data-lg-mode="dark"',
		'cb-lg-avatar-inner', 'cb-lg-infobar', 'cb-lg-clock', 'cb-lg-lunar',
		'cb-lg-weather', 'data-login="1"', 'id="maincontent" class="cb-login-card"'
	]) assert.ok(header.includes(marker), 'header has ' + marker);
	for (const marker of ['cb-lg-lang', 'data-lg-lang="zh"', 'data-lg-lang="en"',
		'By Jensen', 'cb-lg-firmware', 'data-firmware='])
		assert.ok(footer.includes(marker), 'footer has ' + marker);
	/* avatar is the theme logo (custom logo included), not a stock image */
	assert.match(header, /cb-lg-avatar-inner"><img class="cb-login-logo" src="\{\{ carbon_logo \}\}"/);
	assert.ok(header.includes("carbon_custom ? ' data-custom'"));
	/* hostname / arch / firmware come from the router, never hardcoded */
	assert.ok(header.includes('{{ hostname }}'));
	assert.ok(header.includes('DISTRIB_ARCH'));
	assert.ok(footer.includes('version.distname'));
	assert.ok(!/25\.12\.2|r38135/.test(header + footer), 'no hardcoded firmware version');
});

test('login background and card position state are read with a whitelist', () => {
	assert.ok(header.includes('cb-login-bg-img'));
	assert.ok(header.includes('cb-login-credit'));
	assert.ok(header.includes("trim(bg_lines[4] ?? '') == 'left'"));
	assert.ok(header.includes('cb-login-left'));
	assert.match(css, /body\.cb-login-left \{[^}]*justify-content: flex-start/);
	assert.match(css, /@media \(max-width: 720px\) \{\s*body\.cb-login-left \{ justify-content: center/);
	/* image background under silk, credit above */
	assert.match(css, /body\.cb-login-bg \.cb-lg-wallpaper \{ z-index: 1; opacity: \.22; \}/);
});

test('no external CDN or web font anywhere on the login page', () => {
	for (const src of [header, footer, css])
		assert.ok(!/https?:\/\//.test(src.replace(/https:\/\/github\.com\/openwrt\/luci/g, '')), 'no external URL');
	assert.ok(!/cdn\.tailwindcss|fonts\.googleapis/i.test(header + footer + css + js));
});

test('glass card metrics match the design', () => {
	assert.match(css, /border-radius: 32px/);
	assert.match(css, /backdrop-filter: blur\(calc\(42px \* var\(--lg-card-opacity\)\)\) saturate\(calc\(100% \+ 85% \* var\(--lg-card-opacity\)\)\)/);
	assert.match(css, /html\.dark body\.cb-login/);
	assert.match(css, /@keyframes cb-lg-silk/);
	assert.match(css, /prefers-reduced-motion/);
});

test('JS enhances LuCI own form instead of faking a login', () => {
	assert.ok(js.includes('input[name="luci_username"]'));
	assert.ok(js.includes('input[name="luci_password"]'));
	assert.ok(js.includes('wrap.appendChild(input)'), 'moves the real input');
	assert.ok(js.includes('submitBtn.name = submit.name'), 'keeps submit name/value');
	assert.ok(!/fetch\([^)]*login|XMLHttpRequest/.test(js.slice(js.indexOf('initLoginPage'))),
		'no fake login request');
	/* login appearance/language use their own storage keys */
	assert.ok(js.includes("carbon.login.appearance"));
	assert.ok(js.includes("carbon.login.lang"));
	assert.ok(js.includes("rootEl.classList.toggle('dark', dark)"));
	/* weather is best-effort and geolocation is secure-context only */
	assert.ok(js.includes('api.open-meteo.com'));
	assert.ok(js.includes('window.isSecureContext && navigator.geolocation'));
});

test('settings page exposes login card position next to login background', () => {
	assert.ok(settings.includes('function loginPositionSection(data)'));
	assert.ok(settings.includes("setLoginBackground('set_position', next, '', '')"));
	assert.ok(settings.includes('loginBgSection(data), loginPositionSection(data)'));
	assert.ok(settings.includes("tr('Login card position')"));
	assert.ok(settings.includes("tr('Center')") && settings.includes("tr('Left')"));
});

test('manual weather city, tall left card and CPU model line', () => {
	/* settings: weather city row next to card position, errors surfaced */
	assert.ok(settings.includes('function weatherSection(data)'));
	assert.ok(settings.includes('loginPositionSection(data), loginOpacitySection(data), weatherSection(data)'));
	assert.ok(settings.includes("setLoginBackground('set_weather', '', next, '')"));
	assert.ok(settings.includes('weather_city_not_found') && settings.includes('weather_network'));
	/* template: coords from state lines 6-8, whitelist-validated */
	assert.ok(header.includes('bg_lines[5]') && header.includes('bg_lines[7]'));
	assert.ok(header.includes('data-weather-lat=') && header.includes('data-weather-city='));
	/* JS: manual coords win over IP lookup, loopback guard stays first */
	const login = js.slice(js.indexOf('initLoginPage'));
	assert.ok(login.includes("getAttribute('data-weather-lat')"));
	assert.ok(login.indexOf('127') < login.indexOf("getAttribute('data-weather-lat')"),
		'loopback weather guard runs before manual coords');
	assert.ok(login.indexOf("getAttribute('data-weather-lat')") < login.indexOf('ipwho.is'),
		'manual city checked before IP lookup');
	/* left card stretches near full height, content centered */
	assert.match(css, /@media \(min-width: 721px\) \{[\s\S]*?body\.cb-login-left \.cb-login-card \{[^}]*min-height: calc\(100dvh - 64px\)/);
	assert.match(css, /body\.cb-login-left \.cb-login-card \{[^}]*justify-content: center/);
	/* CPU model + cores/threads from cpuinfo, arch fallback kept */
	assert.ok(header.includes("readfile('/proc/cpuinfo')"));
	assert.ok(header.includes("'model name'") && header.includes("'cpu cores'") && header.includes("'siblings'"));
	assert.ok(header.includes('C ${cpu_threads}T'));
	assert.ok(header.includes('DISTRIB_ARCH'), 'fallback for platforms without a model name');
});

test('segment controls are clipped and button-paint-proof on iOS Safari', () => {
	/* both pills clip the sliding thumb to the rounded container */
	assert.match(css, /\.cb-lg-capsule \{[\s\S]*?overflow: hidden;/);
	assert.match(css, /\.cb-lg-lang \{[\s\S]*?overflow: hidden;/);
	/* native button appearance/tap painting fully reset */
	for (const btn of ['cb-lg-capsule-btn', 'cb-lg-lang-btn'])
		assert.match(css, new RegExp('\\.' + btn + ' \\{[\\s\\S]*?-webkit-appearance: none;[\\s\\S]*?\\}'));
	assert.ok(css.includes('-webkit-tap-highlight-color: transparent'));
	/* gentler overshoot, composited thumb */
	assert.ok(!css.includes('cubic-bezier(.34, 1.45, .64, 1)'), 'no strong elastic overshoot');
	assert.ok(css.includes('translate3d(100%, 0, 0)'));
	/* firmware line: inline flow keeps the icon with wrapped text */
	assert.match(css, /\.cb-login-foot \{[\s\S]*?display: block;/);
	assert.match(css, /\.cb-login-foot svg \{[\s\S]*?display: inline-block;/);
});

test('login card opacity setting scales the glass, fields keep a floor', () => {
	/* settings: slider 0..1 step 0.05 with numeric readout, next to position */
	assert.ok(settings.includes('function loginOpacitySection(data)'));
	assert.ok(settings.includes("tr('Login card opacity')"));
	assert.ok(settings.includes("'type': 'range'") && settings.includes("'min': '0'") &&
		settings.includes("'max': '1'") && settings.includes("'step': '0.05'"));
	assert.ok(settings.includes("setLoginBackground('set_opacity', '', '', next.toFixed(2))"));
	assert.ok(settings.includes("call('set_login_background', [ 'action', 'mode', 'city', 'opacity' ])"));
	/* template: state line 9 whitelist-validated into the CSS variable */
	assert.ok(header.includes('bg_lines[8]'));
	assert.ok(header.includes('style="--lg-card-opacity:{{ login_opacity }}"'));
	assert.ok(header.includes('/^(0(\\.[0-9]{1,2})?|1(\\.0{1,2})?)$/'), 'opacity whitelist regex');
	/* CSS: default 1 (current look), card alphas scale with the variable */
	assert.match(css, /--lg-card-opacity: 1;/);
	assert.match(css, /--lg-card-bg: linear-gradient\(165deg, rgba\(255, 255, 255, calc\(\.82 \* var\(--lg-card-opacity\)\)\)/);
	assert.match(css, /html\.dark body\.cb-login \{[\s\S]*?--lg-card-bg: linear-gradient\(165deg, rgba\(30, 38, 66, calc\(\.54 \* var\(--lg-card-opacity\)\)\)/);
	assert.match(css, /--lg-card-edge: linear-gradient\(145deg, rgba\(255, 255, 255, calc\(\.98 \* var\(--lg-card-opacity\)\)\)/);
	/* fields/segments keep a readability floor instead of going invisible */
	assert.match(css, /--lg-field-scale: calc\(\.4 \+ \.6 \* var\(--lg-card-opacity\)\);/);
	assert.match(css, /--lg-field-bg: rgba\(255, 255, 255, calc\(\.72 \* var\(--lg-field-scale\)\)\);/);
	assert.match(css, /--lg-seg-scale: calc\(\.35 \+ \.65 \* var\(--lg-card-opacity\)\);/);
});

test('version is 1.2.9-r1 everywhere', () => {
	assert.match(fs.readFileSync('Makefile', 'utf8'), /^PKG_VERSION:=1\.2\.9$/m);
	assert.equal(fs.readFileSync('root/usr/share/carbon/version', 'utf8').trim(), '1.2.9-r1');
	assert.ok(fs.existsSync('docs/releases/v1.2.9.md'));
});
