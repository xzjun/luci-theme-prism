'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('htdocs/luci-static/resources/menu-prism.js', 'utf8');

function fixture({ pathname, initialPath = pathname, dispatched = 'admin/dashboard', overview = true, enabled = false, base = '/cgi-bin/luci', justLoggedIn = false }) {
	const navigations = [], brand = { href: base + '/' };
	const sessionStore = new Map(justLoggedIn ? [['prism.justLoggedIn', '1']] : []);
	let mounted = 0, rendered = 0, title;
	const children = { dashboard: { name: 'dashboard', title: 'Dashboard' }, quickstart: { name: 'quickstart', title: 'QuickStart' } };
	if (overview) children.status = { name: 'status', title: 'Status', children: { 'prism-dashboard': { name: 'prism-dashboard', title: 'Prism Dashboard' }, overview: { name: 'overview', title: 'Overview' } } };
	const tree = { children: { admin: { name: 'admin', title: 'Admin', children } } };
	const subject = vm.runInNewContext('(function() {\n' + source + '\n})()', {
		baseclass: { extend: value => value }, session: {}, fs: {},
		rpc: { declare: () => () => {} },
		ui: { menu: { getChildren: node => Object.values(node.children || {}) } },
		L: { env: { requestpath: ['admin'], dispatchpath: dispatched.split('/') }, url: (...parts) => base + '/' + parts.join('/') },
		_: value => value,
		window: {
			sessionStorage: {
				getItem: k => sessionStore.has(k) ? sessionStore.get(k) : null,
				setItem: (k, v) => sessionStore.set(k, String(v)),
				removeItem: k => sessionStore.delete(k)
			},
			location: { pathname, replace: url => navigations.push(url) },
			Carbon: { initialPath, t: value => value, initShell() {}, setTitle(parts) { title = Array.from(parts).filter(Boolean).map(p => typeof p === 'string' ? p : p.title); }, renderNav() { rendered++; } }
		},
		document: {
			documentElement: { getAttribute: () => 'en' },
			querySelector: selector => selector === '.cb-brand' ? brand : selector === '.cb-app' ? { dataset: { defaultHome: enabled ? '1' : '0' } } : null
		}
	});
	subject.renderTabMenu = () => {};
	subject.mountDashboard = () => { mounted++; };
	subject.render(tree);
	return { navigations, brand, mounted, rendered, title, sessionStore };
}

test('Prism sends bare LuCI and admin entry URLs to its dashboard only when enabled despite firmware landing pages', () => {
	for (const dispatched of ['admin/dashboard', 'admin/quickstart']) {
		for (const pathname of ['/cgi-bin/luci', '/cgi-bin/luci/', '/cgi-bin/luci/admin', '/cgi-bin/luci/admin/']) {
			const f = fixture({ pathname, dispatched, enabled: true });
			assert.deepEqual(f.navigations, ['/cgi-bin/luci/admin/status/prism-dashboard'], pathname + ' -> ' + dispatched);
			assert.equal(f.rendered, 0, 'do not initialize the firmware landing page before navigation');
		}
	}
});

test('firmware dashboards, plugin deep links and category links remain directly accessible', () => {
	for (const pathname of ['/cgi-bin/luci/admin/dashboard', '/cgi-bin/luci/admin/quickstart/', '/cgi-bin/luci/admin/quickstart/network', '/cgi-bin/luci/admin/network/network', '/cgi-bin/luci/admin/status']) {
		const f = fixture({ pathname, enabled: true });
		assert.deepEqual(f.navigations, [], pathname);
		assert.equal(f.brand.href, '/cgi-bin/luci/', 'brand card is a sidebar toggle, menu must not turn it into a link');
		assert.equal(f.rendered, 1);
	}
});

test('a native overview entry shows stock status only, without a redirect loop', () => {
	for (const pathname of ['/cgi-bin/luci/', '/cgi-bin/luci/admin/status/overview']) {
		const f = fixture({ pathname, dispatched: 'admin/status/overview' });
		assert.deepEqual(f.navigations, []);
		assert.equal(f.mounted, 0);
		assert.equal(f.rendered, 1);
		assert.deepEqual(f.title, ['Status', 'Overview']);
	}
});

test('users without an accessible overview retain the firmware entry', () => {
	const f = fixture({ pathname: '/cgi-bin/luci/', overview: false, enabled: true });
	assert.deepEqual(f.navigations, []);
	assert.equal(f.brand.href, '/cgi-bin/luci/', 'brand href untouched');
	assert.equal(f.rendered, 1);
});

test('default entry matching respects custom LuCI prefixes and does not match neighbouring paths', () => {
	const f = fixture({ base: '/router/luci', pathname: '/router/luci/admin/', enabled: true });
	assert.deepEqual(f.navigations, ['/router/luci/admin/status/prism-dashboard']);
	for (const pathname of ['/router/lucifer/', '/router/luci/admin-extra'])
		assert.deepEqual(fixture({ base: '/router/luci', pathname }).navigations, []);
});

test('iStoreOS history rewriting does not hide a root entry or hijack explicit Quickstart navigation', () => {
	const f = fixture({ initialPath: '/cgi-bin/luci/', pathname: '/cgi-bin/luci/admin/quickstart', dispatched: 'admin/quickstart', enabled: true });
	assert.deepEqual(f.navigations, ['/cgi-bin/luci/admin/status/prism-dashboard']);
	const direct = fixture({ pathname: '/cgi-bin/luci/admin/quickstart', dispatched: 'admin/quickstart', enabled: true });
	assert.deepEqual(direct.navigations, []);
});

test('direct overview never mounts the old panel, whatever the homepage preference', () => {
	const f = fixture({ pathname: '/cgi-bin/luci/admin/status/overview', dispatched: 'admin/status/overview' });
	assert.deepEqual(f.navigations, []);
	assert.equal(f.mounted, 0);
	assert.equal(f.rendered, 1);
	assert.equal(f.brand.href, '/cgi-bin/luci/', 'brand card is a sidebar toggle, menu must not turn it into a link');
});

test('an explicit off preference preserves firmware homepages', () => {
	for (const dispatched of ['admin/dashboard', 'admin/quickstart']) {
		for (const pathname of ['/cgi-bin/luci/', '/cgi-bin/luci/admin/']) {
			const f = fixture({ pathname, dispatched });
			assert.deepEqual(f.navigations, []);
			assert.equal(f.brand.href, '/cgi-bin/luci/', 'brand card is a sidebar toggle, menu must not turn it into a link');
			assert.equal(f.rendered, 1);
			assert.equal(f.mounted, 0);
		}
	}
});

test('post-login landing on Overview goes to Prism; direct Overview and deep links stay', () => {
	/* iPad/iPhone: LuCI lands a fresh login on Overview, not the bare entry */
	const landed = fixture({ pathname: '/cgi-bin/luci/admin/status/overview', dispatched: 'admin/status/overview', enabled: true, justLoggedIn: true });
	assert.deepEqual(landed.navigations, ['/cgi-bin/luci/admin/status/prism-dashboard']);
	assert.equal(landed.sessionStore.has('prism.justLoggedIn'), false, 'login mark is consumed');
	/* same URL without the login mark is a direct visit: stay on Overview */
	const direct = fixture({ pathname: '/cgi-bin/luci/admin/status/overview', dispatched: 'admin/status/overview', enabled: true });
	assert.deepEqual(direct.navigations, []);
	/* a deep link requested before login is not hijacked */
	const deep = fixture({ pathname: '/cgi-bin/luci/admin/network/network', dispatched: 'admin/network/network', enabled: true, justLoggedIn: true });
	assert.deepEqual(deep.navigations, []);
	/* preference off: post-login Overview landing stays */
	const off = fixture({ pathname: '/cgi-bin/luci/admin/status/overview', dispatched: 'admin/status/overview', justLoggedIn: true });
	assert.deepEqual(off.navigations, []);
});
