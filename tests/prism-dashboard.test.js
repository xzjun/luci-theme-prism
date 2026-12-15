'use strict';

// Prism dashboard page (admin/prism/dashboard): menu registration, the old
// overview dashboard staying untouched, and honesty constraints on the new
// dashboard script/styles — no CDN or external resource loads, no fabricated
// NAT-type / app-identification copy, no hover animation on the big cards.
// The one allowed external URL is the NAT test button's link, which the user
// opens in a new window; it is an anchor href, not a loaded resource.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const NAT_TEST_URL = 'https://ai.koolcenter.com/nat/';

function read(rel) {
	assert.ok(fs.existsSync(rel), rel + ' must exist');
	return fs.readFileSync(rel, 'utf8');
}

test('menu registers admin/prism/dashboard without overriding status/overview', () => {
	const menu = JSON.parse(read('root/usr/share/luci/menu.d/luci-theme-prism.json'));
	const entry = menu['admin/prism/dashboard'];
	assert.ok(entry, 'menu json must contain admin/prism/dashboard');
	assert.ok(entry.title, 'dashboard menu entry needs a title');
	assert.equal(entry.action && entry.action.type, 'view');
	assert.match(String(entry.action.path || ''), /dashboard/);
	/* the native overview keeps its own registration; Prism must not
	   shadow it, and the existing settings page stays registered */
	assert.ok(!('admin/status/overview' in menu), 'menu json must not override admin/status/overview');
	assert.ok(menu['admin/system/prism-update'], 'existing prism-update entry must remain');
});

test('menu-prism still mounts the old dashboard only on status/overview', () => {
	const source = read('htdocs/luci-static/resources/menu-prism.js');
	const calls = source.match(/this\.mountDashboard\(/g) || [];
	assert.equal(calls.length, 1, 'exactly one mountDashboard call site');
	assert.match(source,
		/if\s*\(\s*dp\.join\('\/'\)\s*===\s*root\.name\s*\+\s*'\/status\/overview'\s*\)\s*this\.mountDashboard\(/,
		'mountDashboard must stay guarded by the status/overview dispatch path');
	assert.doesNotMatch(source, /prism\/dashboard/,
		'the new dashboard page must not be wired through menu-prism');
});

test('dashboard.js loads no CDN or external resources; only the NAT test link is external', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /PrismDashboard/, 'dashboard.js must expose window.PrismDashboard');
	assert.match(source, /mount/, 'dashboard.js must provide mount(el, provider)');

	/* the NAT button links out to a real test instead of faking a result,
	   and opens in a new window */
	assert.ok(source.includes(NAT_TEST_URL), 'NAT button must link to ' + NAT_TEST_URL);
	assert.match(source, /target\s*[:=]\s*['"]_blank['"]|window\.open\([^)]*['"]_blank['"]/,
		'NAT test link must open in a new window');

	/* that href is the sole external URL allowed; everything else must be
	   same-origin theme code, never a CDN or other http(s) resource */
	const withoutNatLink = source.split(NAT_TEST_URL).join('').split('http://www.w3.org/2000/svg').join('');
	assert.doesNotMatch(withoutNatLink, /https?:\/\//,
		'no http(s) URLs besides the NAT test link');
	assert.doesNotMatch(source, /unpkg|jsdelivr|cdnjs|\bcdn\./i, 'no CDN hosts');
	assert.doesNotMatch(source, /<(?:script|link|img|iframe)[^>]+(?:src|href)\s*=\s*['"]https?:\/\//i,
		'no external script/style/image/frame resources');
	assert.doesNotMatch(source, /@import\s+(?:url\()?['"]?https?:/i, 'no external @import');
	assert.doesNotMatch(source, /\bimport\s*\(\s*['"]https?:/i, 'no external dynamic import');
	assert.doesNotMatch(source, /\bfetch\s*\(\s*['"]https?:/i, 'no external fetch');
});

test('dashboard.js carries no fabricated NAT-type or app-identification copy', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	/* a "检测 NAT 类型" button linking to the external test above is fine;
	   claiming a cone/symmetric result, or identifying apps, is not —
	   the router has no such data source */
	assert.doesNotMatch(source, /锥形|对称型|对称\s*NAT|full[-\s]?cone|restricted\s+cone|symmetric\s+nat/i,
		'no fabricated NAT type results');
	assert.doesNotMatch(source.replace(/No DPI data source[^']*/g, ''), /应用识别|应用流量|流量识别|深度包检测|\bDPI\b|app(?:lication)?\s+identification/i,
		'no app-identification claims');
});

test('styles/20 dashboard cards have no hover animation', () => {
	const files = fs.readdirSync('styles').filter((f) => /^20-.*\.css$/.test(f));
	assert.ok(files.length >= 1, 'styles/20-*.css must exist');
	const css = files.map((f) => read('styles/' + f)).join('\n');
	assert.ok(css.trim().length > 0, 'styles/20-*.css must not be empty');

	const rules = [];
	for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
		rules.push({ selector: m[1].trim(), body: m[2] });
	assert.ok(rules.length > 0, 'styles/20-*.css must contain rules');

	/* big cards must not lift/scale/animate on hover; small controls
	   (buttons, links, tabs, rows…) may keep their own hover feedback */
	const smallControl = /btn|button|link|tab|chip|nav|menu|item|row|toggle|switch|pd-hover|pd-node|pd-leaf|pd-tile|pd-port|pd-client/i;
	for (const { selector, body } of rules) {
		if (!selector.includes(':hover') || smallControl.test(selector))
			continue;
		assert.doesNotMatch(body, /\b(?:transform|animation|transition|scale|translate|rotate)\s*:/,
			'hover rule must not animate: ' + selector);
	}
	/* nor may a card base rule arm a transform transition for hover */
	for (const { selector, body } of rules) {
		if (!/card/i.test(selector) || selector.includes(':hover'))
			continue;
		assert.doesNotMatch(body, /\btransition\s*:[^;]*(?:transform|scale|translate|\ball\b)/,
			'card rule must not transition transform: ' + selector);
	}
});

test('preview/dashboard.html mounts the dashboard with clearly-labelled mock data', () => {
	const html = read('preview/dashboard.html');
	assert.match(html, /\.\.\/htdocs\/luci-static\/prism\/prism\.css/, 'preview must use the theme stylesheet');
	assert.match(html, /\.\.\/htdocs\/luci-static\/prism\/dashboard\.js/, 'preview must load dashboard.js');
	assert.match(html, /模拟数据/, 'preview must label its data as simulated');
	assert.match(html, /mock/i, 'preview must use a mock provider');
	assert.match(html, /PrismDashboard\.mount\(/, 'preview must mount via window.PrismDashboard.mount(el, provider)');
	assert.match(html, /data-darkmode/, 'preview theme toggle must flip the theme dark-mode attribute');
	assert.doesNotMatch(html, /https?:\/\//, 'preview must not reference external resources');
});
