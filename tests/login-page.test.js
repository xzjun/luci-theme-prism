'use strict';

// Liquid Glass login page: template structure, no external assets, the
// JS enhancement keeps LuCI's real form, and login appearance/language
// stay isolated from the post-login settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const header = fs.readFileSync('ucode/template/themes/prism/header.ut', 'utf8');
const footer = fs.readFileSync('ucode/template/themes/prism/footer.ut', 'utf8');
const css = fs.readFileSync('styles/04-login.css', 'utf8');
const js = fs.readFileSync('htdocs/luci-static/prism/prism.js', 'utf8');
const settings = fs.readFileSync('htdocs/luci-static/resources/prism/settings.js', 'utf8');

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
	assert.match(header, /cb-lg-avatar-inner"><img class="cb-login-logo" src="\{\{ prism_logo \}\}"/);
	assert.ok(header.includes("prism_custom ? ' data-custom'"));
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
	assert.match(css, /body\.cb-login-bg \.cb-lg-wallpaper \{ z-index: 1; \}/);
	/* light silk over a photo drops its pastel base (no white fog),
	   waves stay faint; dark silk keeps the .22 tint */
	assert.match(css, /body\.cb-login-bg \.cb-lg-wallpaper-light \{ background: none; opacity: 1; \}/);
	assert.match(css, /body\.cb-login-bg \.cb-lg-wallpaper-light \.cb-lg-wave \{ opacity: \.12; \}/);
	assert.match(css, /html\.dark body\.cb-login-bg \.cb-lg-wallpaper-dark \{ opacity: \.22; \}/);
});

test('no external CDN or web font anywhere on the login page', () => {
	for (const src of [header, footer, css])
		assert.ok(!/https?:\/\//.test(src.replace(/https:\/\/github\.com\/openwrt\/luci/g, '')), 'no external URL');
	assert.ok(!/cdn\.tailwindcss|fonts\.googleapis/i.test(header + footer + css + js));
});

test('glass card metrics match the design', () => {
	assert.match(css, /border-radius: 32px/);
	/* preview point (~0.2): light blur 2.5px (text clarity over busy
	   photos), dark keeps .35px; saturate 150%, contrast 108% */
	assert.match(css, /--lg-blur: calc\(2\.5px \* var\(--lg-low\) \+ 21\.5px \* var\(--lg-high\)\);/);
	assert.match(css, /html\.dark body\.cb-login \{[\s\S]*?--lg-blur: calc\(\.35px \* var\(--lg-low\) \+ 23\.65px \* var\(--lg-high\)\);/);
	assert.match(css, /--lg-saturate: calc\(100% \+ 50% \* var\(--lg-low\) \+ 35% \* var\(--lg-high\)\);/);
	assert.match(css, /-webkit-backdrop-filter: blur\(var\(--lg-lens-blur\)\)/);
	assert.match(css, /\.cb-login-card\.cb-lg-refract-on \{\s*background: var\(--lg-card-bg\);\s*backdrop-filter: url\(#liquidGlassFilter\) blur\(var\(--lg-refract-blur\)\) saturate\(var\(--lg-saturate\)\) contrast\(var\(--lg-contrast\)\);/);
	/* refraction blur caps at 7px at opacity 1 (24px averaged the
	   bevel bend away); lens blur/alpha endpoints rise instead so
	   iPad Safari matches the Windows solid-frost look at 1 */
	assert.match(css, /--lg-refract-blur: calc\(2\.5px \* var\(--lg-low\) \+ 4\.5px \* var\(--lg-high\)\);/);
	assert.match(css, /html\.dark body\.cb-login \{[\s\S]*?--lg-refract-blur: calc\(\.35px \* var\(--lg-low\) \+ 6\.65px \* var\(--lg-high\)\);/);
	assert.match(css, /--lg-lens-blur: calc\(2\.5px \* var\(--lg-low\) \+ 39\.5px \* var\(--lg-high\)\);/);
	assert.match(css, /html\.dark body\.cb-login \{[\s\S]*?--lg-lens-blur: calc\(\.6px \* var\(--lg-low\) \+ 41\.4px \* var\(--lg-high\)\);/);
	assert.match(css, /--lg-lens-saturate: calc\(100% \+ 65% \* var\(--lg-low\) - 5% \* var\(--lg-high\)\);/);
	assert.match(css, /--lg-card-bg-lens: linear-gradient\(155deg,\s*rgba\(255, 255, 255, calc\(\.34 \* var\(--lg-low\) \+ \.56 \* var\(--lg-high\)\)\),\s*rgba\(255, 255, 255, calc\(\.28 \* var\(--lg-low\) \+ \.56 \* var\(--lg-high\)\)\) 50%,\s*rgba\(255, 255, 255, calc\(\.32 \* var\(--lg-low\) \+ \.52 \* var\(--lg-high\)\)\)\);/);
	assert.match(css, /html\.dark body\.cb-login \{[\s\S]*?--lg-card-bg-lens: linear-gradient\(155deg,\s*rgba\(8, 12, 24, calc\(\.10 \* var\(--lg-low\) \+ \.70 \* var\(--lg-high\)\)\),\s*rgba\(5, 8, 18, calc\(\.07 \* var\(--lg-low\) \+ \.67 \* var\(--lg-high\)\)\) 50%,\s*rgba\(10, 14, 28, calc\(\.09 \* var\(--lg-low\) \+ \.65 \* var\(--lg-high\)\)\)\);/);
	assert.match(css, /\.cb-login-card \{[\s\S]*?background: var\(--lg-card-bg-lens\);/);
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
	/* login appearance is router-side (data-login-appearance), the
	   old per-browser key is only removed; language keeps its key */
	assert.ok(js.includes("removeItem('carbon.login.appearance')"));
	assert.ok(!js.includes("store.set('carbon.login.appearance'"));
	assert.ok(js.includes("getAttribute('data-carbon-appearance')"));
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
	/* regression: musl-safe parsing (no split limit, no regex escapes
	   that silently failed and fell back to x86_64 on the router) */
	assert.ok(header.includes("index(line, ':')"), 'colon index parsing');
	assert.ok(!header.includes("split(line, ':', 2)"));
	assert.ok(header.includes('/^[A-Za-z0-9][A-Za-z0-9 ().,/_+-]*$/'), 'POSIX-safe model whitelist');
	/* near-real N150 cpuinfo sample through the same rules */
	const sample = Array.from({ length: 4 }, (_, i) =>
		`processor\t: ${i}\nmodel name\t: Intel(R) N150\ncpu cores\t: 4\nsiblings\t: 4\n`).join('\n');
	let model = '', threads = 0, cores = 0, siblings = 0;
	for (const line of sample.split('\n')) {
		const colon = line.indexOf(':');
		if (colon < 0) continue;
		const key = line.slice(0, colon).trim(), val = line.slice(colon + 1).trim();
		if (key === 'processor') threads++;
		else if (key === 'model name' && !model) model = val;
		else if (key === 'cpu cores' && !cores) cores = parseInt(val);
		else if (key === 'siblings' && !siblings) siblings = parseInt(val);
	}
	model = model.split('@')[0].trim();
	assert.match(model, /^[A-Za-z0-9][A-Za-z0-9 ().,/_+-]*$/);
	const totalCores = cores * (threads / siblings);
	assert.equal(`${model} x ${totalCores}C ${threads}T`, 'Intel(R) N150 x 4C 4T');
	/* autofill must not paint the password field solid white */
	assert.match(css, /input:-webkit-autofill,[\s\S]*?-webkit-text-fill-color: var\(--lg-text\);/);
	assert.match(css, /transition: background-color 999999s ease-in-out 0s/);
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
	/* CSS: slider mapping 0 = transparent, ~0.2 = ultra-clear
	   preview alphas, 1 = fuller frost (blur capped below old 42px) */
	assert.match(css, /--lg-card-opacity: 1;/);
	assert.match(css, /--lg-low: clamp\(0, calc\(var\(--lg-card-opacity\) \* 5\), 1\);/);
	assert.match(css, /--lg-high: clamp\(0, calc\(\(var\(--lg-card-opacity\) - \.2\) \* 1\.25\), 1\);/);
	assert.match(css, /rgba\(255, 255, 255, calc\(\.34 \* var\(--lg-low\) \+ \.48 \* var\(--lg-high\)\)\)/);
	assert.match(css, /rgba\(255, 255, 255, calc\(\.28 \* var\(--lg-low\)/);
	/* dark travel is wider: near-black alphas over a photo read as
	   solid early, so ~0.2 must be genuinely clear (.10/.07/.09)
	   and 1 a fuller frost (.66/.58/.58) or the slider looks dead */
	assert.match(css, /html\.dark body\.cb-login \{[\s\S]*?rgba\(8, 12, 24, calc\(\.10 \* var\(--lg-low\) \+ \.56 \* var\(--lg-high\)\)\)/);
	assert.match(css, /rgba\(5, 8, 18, calc\(\.07 \* var\(--lg-low\) \+ \.51 \* var\(--lg-high\)\)\)/);
	assert.match(css, /rgba\(10, 14, 28, calc\(\.09 \* var\(--lg-low\) \+ \.49 \* var\(--lg-high\)\)\)/);
	/* dark shadow scales away at opacity 0 too */
	assert.match(css, /rgba\(0, 0, 0, calc\(\.58 \* var\(--lg-low\)\)\)/);
	/* 0.75px hairline edge at full strength at every opacity */
	assert.match(css, /--lg-card-edge: linear-gradient\(145deg,\s*rgba\(255, 255, 255, \.92\), rgba\(255, 255, 255, \.35\) 40%/);
	assert.match(css, /\.cb-login-card::before \{[\s\S]*?padding: \.75px;/);
	/* controls: preview alphas .30 light / .162 dark at ~0.2,
	   readability floor at 0 */
	assert.match(css, /--lg-field-bg: rgba\(255, 255, 255, calc\(\.06 \+ \.24 \* var\(--lg-low\)/);
	assert.match(css, /--lg-field-bg: rgba\(6, 10, 20, calc\(\.04 \+ \.04 \* var\(--lg-low\) \+ \.30 \* var\(--lg-high\)\)\);/);
	/* translucent glass submit, dark text in light mode */
	assert.match(css, /--lg-btn-bg: linear-gradient\(180deg, rgba\(255, 255, 255, \.72\), rgba\(255, 255, 255, \.48\)\);/);
	/* iPad Safari drops a backdrop-filter whose filter functions
	   contain calc() after var() substitution, so the opacity
	   tokens are @property-registered (compute to plain values)
	   and no calc() appears literally in a backdrop declaration */
	for (const [name, syntax] of [['--lg-card-opacity', '<number>'], ['--lg-low', '<number>'],
		['--lg-high', '<number>'], ['--lg-blur', '<length>'], ['--lg-lens-blur', '<length>'],
		['--lg-saturate', '<percentage>'], ['--lg-lens-saturate', '<percentage>'],
		['--lg-refract-blur', '<length>']])
		assert.ok(css.includes('@property ' + name + ' { syntax: "' + syntax + '";'),
			name + ' registered for Safari');
	assert.ok(css.includes('-webkit-backdrop-filter: blur(var(--lg-lens-blur)) saturate(var(--lg-lens-saturate)) contrast(var(--lg-lens-contrast));'));
	for (const line of css.split('\n'))
		if (line.includes('backdrop-filter:'))
			assert.ok(!line.includes('calc('), 'no calc() in backdrop-filter: ' + line.trim());
	assert.match(css, /--lg-btn-color: #060911;/);
});

test('liquid-glass edge refraction: SVG displacement, no rainbow ring', () => {
	/* v1.2.9 chromatic conic ring is gone everywhere */
	assert.ok(!css.includes('conic-gradient'), 'no conic dispersion ring');
	assert.ok(!css.includes('cb-lg-refraction'), 'no sibling overlay layer');
	assert.ok(!js.includes('cb-lg-refraction'));
	/* refraction applies to the card backdrop itself, only once JS
	   has generated the map; base card keeps the Safari CSS lens */
	assert.match(css, /\.cb-login-card \{[\s\S]*?-webkit-backdrop-filter: blur\(var\(--lg-lens-blur\)\)/);
	const login = js.slice(js.indexOf('initLoginPage'));
	assert.ok(login.includes("CSS.supports('backdrop-filter', 'url(#liquidGlassFilter)')"));
	assert.ok(login.includes("card.classList.add('cb-lg-refract-on')"));
	/* approved preview filter: gaussian 1.0, R/G/B 56/54/52,
	   edgeMode duplicate, colour-matrix channel split */
	assert.ok(login.includes('stdDeviation="1.0"'));
	for (const scale of [56, 54, 52])
		assert.ok(login.includes("chan('" + ['red', 'green', 'blue'][[56, 54, 52].indexOf(scale)] + "', " + scale + ','),
			'displacement scale ' + scale);
	assert.ok(login.includes('edgeMode="duplicate"'));
	assert.ok(login.includes('feColorMatrix') && login.includes('feDisplacementMap'));
	/* SDF normal map: 32px bevel, pow(t,1.4), full normal at rim,
	   2x supersampling, regenerated on load + resize */
	assert.ok(login.includes('const radius = 32 * dpr, bevel = 32 * dpr;'));
	assert.ok(login.includes('const t = sd <= 0 ? 1 : 1 - sd / bevel;'));
	assert.ok(login.includes('Math.pow(t, 1.4)'));
	assert.ok(login.includes("c.toDataURL('image/png')"), 'map generated locally, no external asset');
	assert.ok(login.includes("window.addEventListener('load', render)"));
	assert.ok(login.includes('ResizeObserver'));
	/* engines that lie about support lose the class again */
	assert.ok(login.includes("card.classList.remove('cb-lg-refract-on')"));
	/* tilt/shake move the wrap so card refraction follows */
	assert.ok(login.includes('wrap.style.transform'));
	assert.ok(login.includes("wrap.classList.add('cb-lg-shake')"));
	assert.match(css, /\.cb-login-wrap\.cb-lg-shake \{ animation: cb-lg-shake/);
});

test('light text clarity halo and bare CPU line', () => {
	/* multi-layer white halo, deepened secondary text (light only) */
	assert.match(css, /--lg-text-shadow: 0 1px 14px rgba\(255, 255, 255, \.95\), 0 0 3px rgba\(255, 255, 255, \.95\), 0 0 10px rgba\(255, 255, 255, \.9\), 0 1px 2px rgba\(255, 255, 255, \.9\);/);
	assert.match(css, /--lg-text-shadow-2: 0 1px 12px rgba\(255, 255, 255, \.95\), 0 0 3px rgba\(255, 255, 255, \.95\), 0 0 8px rgba\(255, 255, 255, \.9\);/);
	assert.match(css, /--lg-input-shadow: 0 1px 10px rgba\(255, 255, 255, \.9\), 0 0 3px rgba\(255, 255, 255, \.9\);/);
	assert.match(css, /--lg-text-2: #020617;/);
	assert.match(css, /--lg-text-3: #0f172a;/);
	assert.match(css, /html:not\(\.dark\) \.cb-lg-arch,[\s\S]*?font-weight: 600;/);
	/* dark halo unchanged */
	assert.match(css, /html\.dark body\.cb-login \{[\s\S]*?--lg-text-shadow: 0 1px 14px rgba\(0, 0, 0,/);
	/* CPU line shows the value bare, no Arch prefix in either lang */
	assert.ok(!header.includes('架构：') && !header.includes('Arch: '));
	assert.ok(header.includes('data-arch="{{ entityencode(login_arch, true) }}">{{ entityencode(login_arch) }}'));
	assert.ok(!js.includes('L().arch'));
	assert.ok(js.includes("arch.textContent = arch.getAttribute('data-arch')"));
});

test('appearance syncs toolbar capsule <-> login page via UCI', () => {
	const menu = fs.readFileSync('htdocs/luci-static/resources/menu-prism.js', 'utf8');
	/* one shared UCI value, injected by the header on both pages */
	assert.ok(header.includes('data-carbon-appearance="{{ prism_appearance }}"'));
	assert.ok(header.includes("prism_uci('appearance', 'mode')"), 'authenticated pages read UCI');
	assert.ok(header.includes("trim(bg_lines[9] ?? '')"), 'login page reads state line 10');
	assert.ok(header.includes('data-mode="{{ prism_appearance }}"'));
	/* toolbar capsule persists through the backend hook */
	assert.ok(menu.includes("callSetAppearance('set_appearance', v, '', '')"));
	assert.ok(menu.includes('saveAppearance:'));
	assert.ok(js.includes('C.appearance.save = opts.saveAppearance'));
	assert.ok(js.includes('C.appearance.save(appearanceMode)'));
	/* no localStorage persistence for either capsule */
	assert.ok(!js.includes("store.set('carbon.appearance'"));
	assert.ok(!js.includes("store.set('carbon.login.appearance'"));
	assert.ok(js.includes("removeItem('carbon.appearance')"));
	/* no duplicate settings-page entry */
	assert.ok(!settings.includes('loginAppearanceSection'));
	const seg = js.slice(js.indexOf('C.loginAppearance ='), js.indexOf('C.loginAppearance.apply();', js.indexOf('C.loginAppearance =')));
	assert.ok(!seg.includes('save'), 'login capsule cannot write UCI directly');
	/* login-page pick stashes pending, initShell persists after login */
	assert.ok(js.includes("store.set('carbon.login.pendingAppearance', loginAppearanceMode)"));
	assert.ok(js.includes("store.get('carbon.login.pendingAppearance', '')"));
	assert.ok(js.includes("removeItem('carbon.login.pendingAppearance')"));
	assert.ok(js.includes('C.appearance.set(pendingAppearance)'));
	/* save failures surface instead of silently staying session-only */
	assert.ok(js.includes("t('Failed to save appearance.')"));
	/* every later L.require (menu-prism AND the Prism view modules)
	   carries the theme version in its cache key, and it is not
	   restored: restoring it left view/prism/dashboard.js cached
	   across theme upgrades, so capsule switch fixes never arrived */
	const footer = fs.readFileSync('ucode/template/themes/prism/footer.ut', 'utf8');
	assert.ok(footer.includes("if (rv.indexOf('{{ prism_version }}') < 0) L.env.resource_version = (rv ? rv + '-' : '') + '{{ prism_version }}'; L.require('menu-prism')"));
	/* footer alone raced the async ui load (r14 still stale on the
	   router): prism.js must bust the key when L is assigned */
	assert.ok(js.includes('bustRequireCache'));
	assert.ok(js.includes("Object.defineProperty(window, 'L'"));
	assert.ok(!footer.includes('L.env.resource_version = rv'));
	/* footer reads the version file itself, so it must import readfile
	   (ucode has no global readfile; header.ut imports it the same way) */
	assert.ok(footer.includes("import { readfile } from 'fs';"));
});

test('Safari refraction gate and photo clone pseudo-refraction', () => {
	const login = js.slice(js.indexOf('initLoginPage'));
	/* Chromium gate: Safari lies in CSS.supports (WebKit 245510) */
	assert.ok(login.includes('!!navigator.userAgentData ||'));
	/* userAgentData is SecureContext-only: http LAN Chrome needs the
	   UA fallback, iOS browsers excluded (WebKit underneath) */
	assert.ok(login.includes('(?:Chrome|Chromium|Edg|OPR)'));
	assert.ok(login.includes('(?:CriOS|EdgiOS|OPiOS|FxiOS)'));
	assert.ok(login.includes('const useBackdrop = isChromium'));
	/* unprefixed backdrop line uses lens tokens (Safari 18+ override) */
	assert.ok(css.includes('backdrop-filter: blur(var(--lg-lens-blur)) saturate(var(--lg-lens-saturate)) contrast(var(--lg-lens-contrast));'));
	assert.ok(!css.includes('backdrop-filter: blur(var(--lg-blur))'));
	/* clone: overscan, element filter, tint, alignment, fallback */
	assert.ok(login.includes("clone.className = 'cb-lg-pseudo-clone'"));
	assert.ok(login.includes('const OVERSCAN = 64;'));
	assert.ok(login.includes("getAttribute('data-bg-url')"));
	assert.ok(header.includes('data-bg-url="{{ login_bg_url }}"'));
	assert.ok(login.includes("addEventListener('scroll', queueAlign"));
	assert.ok(login.includes('probe.onerror = teardown'));
	assert.match(css, /\.cb-lg-pseudo-clone \{[\s\S]*?inset: -64px;[\s\S]*?filter: blur\(var\(--lg-refract-blur\)\) saturate\(var\(--lg-lens-saturate\)\)/);
	assert.match(css, /\.cb-lg-pseudo-tint \{[\s\S]*?background: var\(--lg-card-bg\);/);
	assert.match(css, /\.cb-login-card\.cb-lg-pseudo-on \{[\s\S]*?overflow: hidden;/);
	/* clone is a canvas displaced per-pixel in JS: the SVG feImage
	   route never bent the edge on real WebKit (filter dropped or
	   empty map = uniform shift), canvas sampling is deterministic */
	assert.ok(login.includes("document.createElement('canvas')"));
	assert.ok(login.includes('octx.drawImage(probe, srcX, srcY, srcW, srcH, 0, 0, W, H)'));
	assert.ok(login.includes('ctx.putImageData(out, 0, 0)'));
	assert.ok(!login.includes('liquidGlassCloneFilter'));
	/* alignment measures the fixed background box, rotation-safe */
	assert.ok(login.includes('bgImg.getBoundingClientRect()'));
	assert.ok(!login.includes('window.innerWidth, vh = window.innerHeight'));
	assert.ok(login.includes("addEventListener('orientationchange', queueAlignSettled)"));
	assert.ok(login.includes('window.visualViewport.addEventListener'));
	assert.ok(login.includes('setTimeout(align, 350)'));
	/* capsule binds before refraction setup, independently guarded */
	assert.ok(login.indexOf("getElementById('cb-lg-capsule')") < login.indexOf('try { setupRefraction(); }'));
});

test('version is 1.4.2-r23 everywhere', () => {
	assert.match(fs.readFileSync('Makefile', 'utf8'), /^PKG_VERSION:=1\.4\.2$/m);
	assert.match(fs.readFileSync('Makefile', 'utf8'), /^PKG_RELEASE:=23$/m);
	assert.equal(fs.readFileSync('root/usr/share/prism/version', 'utf8').trim(), '1.4.2-r23');
	assert.ok(fs.existsSync('docs/releases/v1.4.2.md'));
	/* provides of the old name conflicts with installed carbon on apk */
	assert.doesNotMatch(fs.readFileSync('Makefile', 'utf8'), /^PKG_PROVIDES:=/m);
	assert.doesNotMatch(fs.readFileSync('scripts/build-ipk.sh', 'utf8'), /^Provides:/m);
	/* the v1.2.14 carbon updater never removes itself: uci-defaults
	   schedules a detached cleanup of the old package (nested delete
	   would fight the running apk/opkg transaction lock) */
	const defaults = fs.readFileSync('root/etc/uci-defaults/30_luci-theme-prism', 'utf8');
	assert.ok(defaults.includes('apk del luci-theme-carbon'));
	assert.ok(defaults.includes('opkg remove luci-theme-carbon'));
	assert.ok(defaults.includes('</dev/null >/dev/null 2>&1 &'));
	assert.ok(!defaults.includes('apk del luci-theme-prism'));
	assert.ok(!defaults.includes('opkg remove luci-theme-prism'));
	/* rpcd sessions live in memory: install scripts must reload
	   (SIGHUP, sessions preserved), never restart, or an online
	   upgrade logs the user out before "Reload page" */
	for (const f of ['root/etc/uci-defaults/30_luci-theme-prism',
		'scripts/build-ipk.sh', 'scripts/installer-head.sh']) {
		const src = fs.readFileSync(f, 'utf8');
		assert.ok(!src.includes('rpcd restart'), f + ' must not restart rpcd');
		assert.ok(src.includes('rpcd reload'), f + ' reloads rpcd');
	}
});

test('sidebar/dashboard subtitle: model, else CPU/arch, never DMI placeholder', () => {
	assert.ok(header.includes('model_placeholder'), 'placeholder filter in template');
	assert.ok(header.includes('default string|unknown|not specified'), 'Default string filtered');
	assert.ok(header.includes('const device_label = model || login_arch;'));
	assert.ok(header.includes('if (is_login || !model)'), 'arch computed for subtitle too');
	assert.ok(header.includes('data-device-label='), 'label passed to dashboard');
	assert.ok(header.includes('{{ entityencode(device_label) }}'), 'sidebar uses device_label');
	assert.ok(js.includes('C.deviceLabel'), 'dashboard fallback helper');
	assert.ok(js.includes('opts.deviceLabel || C.deviceLabel(st.board)'));
});
