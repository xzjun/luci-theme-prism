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
	assert.match(css, /backdrop-filter: blur\(42px\) saturate\(185%\)/);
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
	assert.ok(settings.includes("setLoginBackground('set_position', next)"));
	assert.ok(settings.includes('loginBgSection(data), loginPositionSection(data)'));
	assert.ok(settings.includes("tr('Login card position')"));
	assert.ok(settings.includes("tr('Center')") && settings.includes("tr('Left')"));
});

test('version is 1.2.7-r1 everywhere', () => {
	assert.match(fs.readFileSync('Makefile', 'utf8'), /^PKG_VERSION:=1\.2\.7$/m);
	assert.equal(fs.readFileSync('root/usr/share/carbon/version', 'utf8').trim(), '1.2.7-r1');
	assert.ok(fs.existsSync('docs/releases/v1.2.7.md'));
});
