'use strict';

// Prism dashboard page (admin/status/prism-dashboard): menu registration, the
// stock overview staying panel-free, and honesty constraints on the new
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

test('menu registers admin/status/prism-dashboard without overriding status/overview', () => {
	const menu = JSON.parse(read('root/usr/share/luci/menu.d/luci-theme-prism.json'));
	const entry = menu['admin/status/prism-dashboard'];
	assert.ok(entry, 'menu json must contain admin/status/prism-dashboard');
	assert.ok(!('admin/prism' in menu) && !('admin/prism/dashboard' in menu),
		'no standalone Prism category');
	assert.ok(Number.isInteger(entry.order) && entry.order < 1,
		'dashboard is first in Status, above Overview (order 1); ' +
		'LuCI dispatcher only accepts integer orders — a fractional ' +
		'order is dropped and the entry sinks to the bottom');
	const menuJs = read('htdocs/luci-static/resources/menu-prism.js');
	assert.match(menuJs, /prism-dashboard[\s\S]{0,200}unshift/,
		'sidebar pins the dashboard first in Status regardless of menu cache');
	assert.ok(entry.title, 'dashboard menu entry needs a title');
	assert.equal(entry.action && entry.action.type, 'view');
	assert.match(String(entry.action.path || ''), /dashboard/);
	/* the native overview keeps its own registration; Prism must not
	   shadow it, and the existing settings page stays registered */
	assert.ok(!('admin/status/overview' in menu), 'menu json must not override admin/status/overview');
	assert.ok(menu['admin/system/prism-update'], 'existing prism-update entry must remain');
});

test('device label: real model wins, DMI placeholder falls back to CPU line', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const board = { model: 'Default string Default string', release: { target: 'x86/64' } };
	assert.equal(internals.deviceLabel(board, 'Intel(R) N150 x 4C 4T'),
		'Intel(R) N150 x 4C 4T');
	assert.equal(internals.deviceLabel(board, ''), 'x86/64');
	assert.equal(internals.deviceLabel({ model: 'Xiaomi Redmi Router AX6000' },
		'Intel(R) N150 x 4C 4T'), 'Xiaomi Redmi Router AX6000');
	assert.equal(internals.deviceLabel({ model: 'To be filled by O.E.M.' }, ''), null);
	const model = internals.buildModel({ board }, { deviceLabel: 'Intel(R) N150 x 4C 4T' });
	assert.equal(model.model, 'Intel(R) N150 x 4C 4T',
		'hero/topology model must match the sidebar label');
	const view = read('htdocs/luci-static/resources/view/prism/dashboard.js');
	assert.match(view, /dataset\.deviceLabel/,
		'view passes the template device label to the renderer');
});

test('topology branches are LAN and Wi-Fi, split by real access kind', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const lease = (hostname, ipaddr, macaddr) => ({ hostname, ipaddr, macaddr, expires: 3600 });
	const model = internals.buildModel({
		board: { hostname: 'ImmortalWrt', model: 'Default string Default string',
			release: { target: 'x86/64' } },
		interfaces: [
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan',
				'ipv4-address': [{ address: '192.168.100.1', mask: 24 }] },
			{ interface: 'wan', up: true, proto: 'pppoe', device: 'eth0', l3_device: 'pppoe-wan',
				'ipv4-address': [{ address: '10.4.0.149', mask: 32 }] }
		],
		devices: { 'br-lan': { type: 'bridge', 'bridge-members': ['eth1', 'eth2', 'phy0-ap0'] } },
		leases: { dhcp_leases: [
			lease('iPhone-15', '192.168.100.23', 'a6:83:e7:2c:91:0f'),   /* Wi-Fi, Apple */
			lease('zhimi-airpurifier', '192.168.100.110', '8c:d0:b2:8a:2f:01'), /* Wi-Fi, Xiaomi */
			lease('DESKTOP-7Q2K', '192.168.100.20', 'e4:c7:67:12:7d:c4'), /* wired, PC */
			lease('MacBook-Air', '192.168.100.31', 'f0:ee:7a:91:aa:12'),  /* unknown, Apple */
			lease('container', '172.17.0.2', '02:42:ac:11:00:02'),       /* Docker: filtered */
			lease('old-phone', '192.168.100.44', 'a6:83:e7:2c:91:99')    /* inactive lease */
		] },
		stations: [
			{ ifname: 'phy1-ap0', mac: 'a6:83:e7:2c:91:0f', signal: -48 },
			{ ifname: 'phy0-ap0', mac: '8c:d0:b2:8a:2f:01', signal: -71 }
		],
		topologyWired: { hosts: [{ mac: 'e4:c7:67:12:7d:c4', port: 'eth1', seen: 12 }] },
		neighbors: 'IP address       HW type     Flags       HW address            Mask     Device\n' +
			'192.168.100.31   0x1         0x2         f0:ee:7a:91:aa:12     *        br-lan\n' +
			'172.17.0.2       0x1         0x2         02:42:ac:11:00:02     *        docker0\n',
		wireless: {
			radio0: { up: true, config: { band: '2g', channel: '6' }, interfaces: [
				{ ifname: 'phy0-ap0', config: { mode: 'ap', ssid: 'Home' } } ] },
			radio1: { up: true, config: { band: '5g', channel: '149' }, interfaces: [
				{ ifname: 'phy1-ap0', config: { mode: 'ap', ssid: 'Home-5G' } } ] }
		},
		openclash: { present: true, running: true, mode: 'rule', node: 'HK-01', delay: 247 }
	}, { deviceLabel: 'Intel(R) N150 x 4C 4T' });
	assert.equal(model.model, 'Intel(R) N150 x 4C 4T',
		'core node label falls back to the CPU line, never Default string');

	assert.equal(model.clients.length, 5, 'Docker container is not a LAN client');
	assert.equal(model.clients.filter((c) => c.active).length, 4,
		'bare lease without station/FDB/ARP evidence is inactive');
	const branches = internals.topologyBranches(model);
	assert.equal(branches.map((b) => b.title).join(','), 'LAN,Wi-Fi',
		'topology shows LAN and Wi-Fi branches only, no OpenClash node');
	assert.ok(!JSON.stringify(branches).includes('OpenClash'));
	const [lan, wifi] = branches;
	assert.equal(lan.badge, '1 devices', 'LAN badge counts wired active clients');
	assert.equal(lan.lines.length, 0, 'LAN node shows name + badge only, no detail lines');
	assert.equal(wifi.badge, '2 devices', 'Wi-Fi counts assoclist-confirmed clients');
	assert.equal(wifi.lines.length, 0, 'Wi-Fi node shows name + badge only, no SSID/band lines');
	assert.ok(!JSON.stringify(branches).includes('br-lan') &&
		!JSON.stringify(branches).includes('Home'),
		'branch nodes carry no bridge/SSID detail');
	/* one merged brand-leaf group generated from the brands actually
	 * present among active clients (here Apple + Xiaomi; the unbranded
	 * desktop aggregates into "Other devices", always last), with
	 * total counts over the same active clients as the online list,
	 * regardless of access kind (inactive old-phone excluded;
	 * unknown-access MacBook counted in its brand total, matching the
	 * rows the leaf click filter shows). Branches themselves carry no
	 * leaves; both link into the same group. */
	assert.ok(!('leaves' in lan) && !('leaves' in wifi),
		'branches carry no per-branch leaves');
	const leaves = internals.topologyLeaves(model);
	assert.equal(leaves.map((l) => [l.title, l.group, l.access, l.sub].join('|')).join(','),
		'Apple ecosystem|apple|online|2 devices \u2192,' +
		'Xiaomi smart home|xiaomi|online|1 devices \u2192,' +
		'Other devices|other|online|1 devices \u2192');
	/* dynamic brands: whatever brands the active clients have get a
	 * leaf (Samsung / OPPO / Huawei here, with their glyphs), sorted
	 * by count, unknown aggregated last, inactive brands absent; the
	 * leaf key is exactly what the client-list filter matches on */
	const dynClients = [
		{ active: true, group: 'pc', brand: 'Samsung', brandKey: 'samsung', brandGlyph: { m: 'S', bg: '#1428A0' } },
		{ active: true, group: 'pc', brand: 'Samsung', brandKey: 'samsung', brandGlyph: { m: 'S', bg: '#1428A0' } },
		{ active: true, group: 'pc', brand: 'OPPO', brandKey: 'oppo', brandGlyph: { m: 'O', bg: '#2D683D' } },
		{ active: true, group: 'pc', brand: 'Huawei', brandKey: 'huawei', brandGlyph: { p: 'M0 0h24v24H0z', bg: '#FF0000' } },
		{ active: true, group: 'apple', brand: null, brandKey: null, brandGlyph: null },
		{ active: true, group: 'pc', brand: null, brandKey: null, brandGlyph: null },
		{ active: true, group: 'pc', brand: null, brandKey: null, brandGlyph: null },
		{ active: false, group: 'pc', brand: 'vivo', brandKey: 'vivo', brandGlyph: { m: 'v' } }
	];
	const dynLeaves = internals.topologyLeaves({ clients: dynClients });
	assert.equal(dynLeaves.map((l) => [l.title, l.group, l.sub].join('|')).join(','),
		'Samsung|samsung|2 devices \u2192,' +
		'Apple ecosystem|apple|1 devices \u2192,' +
		'Huawei|huawei|1 devices \u2192,' +
		'OPPO|oppo|1 devices \u2192,' +
		'Other devices|other|2 devices \u2192',
		'leaves follow the actual active brands, other last, inactive excluded');
	assert.equal(dynLeaves[0].glyph.m, 'S', 'leaf carries the brand glyph for its icon');
	assert.equal(dynLeaves[2].glyph.bg, '#FF0000');
	dynLeaves.forEach((leaf) => {
		const rows = dynClients.filter((c) => c.active &&
			internals.clientBrandKey(c) === leaf.group).length;
		assert.equal(leaf.sub, rows + ' devices \u2192',
			'leaf count matches the rows its click filter shows: ' + leaf.title);
	});
	assert.equal(internals.topologyLeaves({ clients: [] })[0].group, 'other',
		'no active clients still shows a single other-devices leaf');
	/* brand leaves fold by default: many brands show only the
	 * first few, a list barely over the limit stays whole, and
	 * expanding reveals every leaf */
	const manyLeaves = Array.from({ length: 11 }, (_, i) => ({ group: 'b' + i }));
	const folded = internals.visibleTopologyLeaves(manyLeaves, false);
	assert.equal(folded.leaves.length, 4, 'folded leaves show the first few brands');
	assert.equal(folded.hidden, 7, 'folded leaves count the hidden brands');
	assert.equal(folded.collapsible, true);
	const unfolded = internals.visibleTopologyLeaves(manyLeaves, true);
	assert.equal(unfolded.leaves.length, 11, 'expanded leaves show every brand');
	assert.equal(unfolded.hidden, 0);
	assert.equal(unfolded.collapsible, true, 'expanded list can fold back');
	assert.equal(internals.visibleTopologyLeaves(manyLeaves.slice(0, 5), false).collapsible,
		false, 'five brands are shown whole, no toggle hiding one leaf');
	assert.equal(internals.visibleTopologyLeaves(manyLeaves.slice(0, 5), false).leaves.length, 5);
	assert.equal(internals.visibleTopologyLeaves(manyLeaves.slice(0, 3), false).collapsible, false);
	assert.ok(!JSON.stringify(branches).match(/Wired clients|Wireless clients/),
		'no wired/wireless terminal leaves in the topology');
	/* client header: title is Clients, an online/offline capsule
	 * sits right after it (offline lists the inactive devices),
	 * and all/wired/wireless access tabs stay on the right with
	 * search; leaf clicks set the internal brand filter on the
	 * online tab, tab clicks clear it */
	const dashSource = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(dashSource, /\['online', 'offline'\]/,
		'status capsule is online/offline');
	assert.match(dashSource, /\['all', 'wired', 'wifi'\]/,
		'access tabs are all/wired/wireless');
	assert.match(dashSource, /pd-clients-card', t\('Clients'\)/,
		'clients card title is Clients');
	assert.match(dashSource, /insertBefore\(statusBar/,
		'status capsule sits right after the title');
	assert.match(dashSource, /state\.clientAccess !== 'all'/,
		'access tabs filter the client list');
	assert.match(dashSource, /offlineClients = allClients \? allClients\.filter\(function \(c\) \{\s*return !isActiveClient\(c\);/,
		'offline tab shows the inactive devices');
	assert.match(dashSource, /state\.clientTab = access \|\| 'online'/,
		'leaf click lands on the online tab');
	assert.match(dashSource, /state\.clientBrand = key/,
		'leaf click filters clients by brand');
	assert.match(dashSource, /clientBrandKey\(c\) !== state\.clientBrand/,
		'client list filters on the dynamic brand key, not the fixed group');
	assert.match(dashSource, /glyphAvatar\(leaf\.glyph/,
		'topology leaves show the brand icon');
	/* mainstream brands carry real glyph paths, not letter monograms */
	const brandData = JSON.parse(read('htdocs/luci-static/prism/brands.js')
		.match(/C\.BRAND_DATA = (\{.*\});/)[1]);
	for (const key of ['samsung', 'oppo', 'vivo', 'honor', 'sony',
		'lenovo', 'asus', 'synology', 'roku'])
		assert.ok(brandData.brands[key].p && !brandData.brands[key].m,
			key + ' uses its brand glyph, not a letter');
	assert.match(dashSource, /topoLeavesExpanded: false/,
		'brand leaves start folded');
	assert.match(dashSource, /visibleTopologyLeaves\(\s*topologyLeaves\(model, isActiveClient\), state\.topoLeavesExpanded\)/,
		'painted leaves go through the fold helper');
	assert.doesNotMatch(dashSource, /Collapse branches|Expand branches|topoCollapsed|pd-leaf-toggle/,
		'no collapse-branches button or expand row under the leaves');
	assert.match(dashSource, /connCapsule, natCapsule, leavesToggleBtn/,
		'leaf expand/collapse control sits at the topology header right');
	assert.match(dashSource, /leavesToggleBtn\.hidden = !collapsible/,
		'leaf toggle hides when there is nothing to fold');
	assert.match(dashSource, /t\('Expand'\) \+ ' \\u00b7 ' \+ t\('\+\%d more', leafView\.hidden\)/,
		'folded toggle label shows how many brands are hidden');
	assert.match(dashSource, /'\\u25b4 ' \+ t\('Show less'\)/,
		'expanded toggle label collapses the leaves');
	assert.match(dashSource, /state\.clientBrand = null/,
		'tab click clears the brand filter');
	assert.match(dashSource, /topoNodes\.leaves\.forEach/,
		'both branches draw flow links into the same merged leaves');
	assert.match(dashSource, /class: 'pd-link-dot'[^}]*opacity: 0/,
		'flow dots start invisible so a not-yet-started SMIL motion leaves no blob at the canvas origin');
	assert.match(dashSource, /attributeName: 'opacity', values: '0;1;1'/,
		'flow dots fade in via SMIL in lockstep with their motion');
	/* USB icon is the standard trident (circle/arrow/square) */
	assert.match(dashSource, /standard USB trident/);
	/* LAN / Wi-Fi nodes: name + badge row vertically centered */
	const dashCss = read('styles/20-prism-dashboard.css');
	assert.match(dashCss, /\.pd-node-slot \{ flex: 1; display: flex;/,
		'branch slots fill the column height');
	assert.match(dashCss, /\.pd-node-lan \.pd-node-head, \.pd-node-wifi \.pd-node-head \{ margin-bottom: 0; \}/,
		'LAN/Wi-Fi head has no bottom margin offsetting the centering');

	/* no wireless hardware/data: Wi-Fi branch says so instead of inventing */
	const bare = internals.buildModel({ leases: { dhcp_leases: [] } });
	const bareBranches = internals.topologyBranches(bare);
	assert.equal(bareBranches.map((b) => b.title).join(','), 'LAN,Wi-Fi');
	assert.equal(bareBranches[1].badge, 'No built-in Wi-Fi',
		'no own AP: branch says so, without implying no Wi-Fi clients');
	assert.equal(bareBranches[1].lines.length, 0, 'no detail line even without wireless');
	/* soft router with no wireless of its own + downstream AP:
	 * FDB/ARP clients are NOT labelled wired — wired and
	 * downstream-AP Wi-Fi cannot be told apart from the LAN side */
	const apModel = internals.buildModel({
		interfaces: [
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan',
				'ipv4-address': [{ address: '192.168.100.1', mask: 24 }] },
			{ interface: 'wan', up: true, proto: 'pppoe', device: 'eth0', l3_device: 'pppoe-wan',
				'ipv4-address': [{ address: '10.4.0.149', mask: 32 }] }
		],
		leases: { dhcp_leases: [
			lease('iPhone-15', '192.168.100.23', 'a6:83:e7:2c:91:0f'),
			lease('DESKTOP-7Q2K', '192.168.100.20', 'e4:c7:67:12:7d:c4')
		] },
		topologyWired: { hosts: [
			{ mac: 'a6:83:e7:2c:91:0f', port: 'eth1', seen: 5 },
			{ mac: 'e4:c7:67:12:7d:c4', port: 'eth1', seen: 5 }
		] },
		neighbors: 'IP address       HW type     Flags       HW address            Mask     Device\n' +
			'192.168.100.23   0x1         0x2         a6:83:e7:2c:91:0f     *        br-lan\n'
	}, { deviceLabel: 'Intel(R) N150 x 4C 4T' });
	assert.ok(apModel.clients.every((c) => c.access.kind === 'unknown' &&
		c.access.label === 'Unknown / via AP'),
		'no own AP: LAN-side clients are unknown/via AP, never wired');
	const apBranches = internals.topologyBranches(apModel);
	assert.equal(apBranches[0].badge, '2 devices',
		'LAN badge counts every LAN-side client when there is no own AP');
	assert.equal(apBranches[1].badge, 'No built-in Wi-Fi');
	/* downstream AP report: reported station is Wi-Fi with SSID/band/
	 * signal/AP name; the LAN-side client absent from the fresh
	 * report is wired; topology counts split LAN vs Wi-Fi */
	const reportedModel = internals.buildModel({
		interfaces: [
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan',
				'ipv4-address': [{ address: '192.168.100.1', mask: 24 }] }
		],
		leases: { dhcp_leases: [
			lease('iPhone-15', '192.168.100.23', 'a6:83:e7:2c:91:0f'),
			lease('DESKTOP-7Q2K', '192.168.100.20', 'e4:c7:67:12:7d:c4')
		] },
		neighbors: 'IP address       HW type     Flags       HW address            Mask     Device\n' +
			'192.168.100.23   0x1         0x2         a6:83:e7:2c:91:0f     *        br-lan\n' +
			'192.168.100.20   0x1         0x2         e4:c7:67:12:7d:c4     *        br-lan\n',
		apStations: { available: true, aps: [{ name: 'xiaomi-ap', age: 7, stations: [
			{ mac: 'a6:83:e7:2c:91:0f', ssid: 'Home-5G', band: '5g', signal: -58 }
		] }] }
	});
	const iphone = reportedModel.clients.find((c) => c.name === 'iPhone-15');
	const desktop = reportedModel.clients.find((c) => c.name === 'DESKTOP-7Q2K');
	assert.equal(iphone.access.kind, 'wifi', 'AP-reported station is Wi-Fi');
	assert.match(iphone.access.label, /5 GHz/, 'Wi-Fi label carries the band');
	assert.match(iphone.access.sub, /Home-5G.*-58 dBm.*xiaomi-ap/,
		'Wi-Fi sub carries SSID, signal and AP name');
	assert.equal(iphone.active, true, 'AP-reported station counts as active');
	assert.equal(desktop.access.kind, 'wired',
		'LAN-side client absent from a fresh AP report is wired');
	const reportedBranches = internals.topologyBranches(reportedModel);
	assert.equal(reportedBranches[0].badge, '1 devices', 'LAN badge counts wired only');
	assert.equal(reportedBranches[1].badge, '1 devices', 'Wi-Fi badge counts reported');
	/* stale report (>180 s) is ignored: back to unknown/via AP */
	assert.equal(internals.normalizeApStations(
		{ aps: [{ name: 'xiaomi-ap', age: 999, stations: [] }] }), null,
		'stale AP report dropped');
	assert.equal(internals.normalizeApStations({ available: false, aps: [] }), null,
		'no report: null, not an empty Wi-Fi list');
	/* DPI honesty: empty apps without a read connection list is
	 * no-source (null), not "DPI 0 apps" */
	assert.equal(internals.normalizeOpenClash(
		{ present: true, available: false, error: 'unreachable', apps: [] }).apps,
		null, 'unreachable controller: apps null, not zero');
	const zeroApps = internals.normalizeOpenClash(
		{ present: true, available: true, connections_available: true, apps: [] }).apps;
	assert.ok(Array.isArray(zeroApps) && zeroApps.length === 0,
		'connection list read and empty: honest zero');
});

test('live traffic tabs are WAN/LAN only and the legend carries the chart peak', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /\[\['wan', 'WAN'\], \['lan', 'LAN'\]\]/,
		'traffic tabs must be WAN and LAN only');
	assert.doesNotMatch(source, /'clash', 'OpenClash'/,
		'no OpenClash traffic tab');
	assert.match(source, /pd-legend-peak/, 'upload legend has a peak annotation');
	assert.match(source, /pd-legend-peak/, 'peak legend item present');
});

test('overview keeps only the stock detailed status; no old panel mounts there', () => {
	const source = read('htdocs/luci-static/resources/menu-prism.js');
	assert.doesNotMatch(source, /this\.mountDashboard\(/,
		'menu-prism must not mount the old dashboard panel on any page');
	assert.match(source, /status\/prism-dashboard/,
		'default home / logo target the Prism dashboard page');
	const settings = read('htdocs/luci-static/resources/view/system/prism-update.js');
	assert.doesNotMatch(settings, /dashboardSection|Customize on Overview/,
		'settings no longer offers the removed overview panel layout');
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

test('dashboard.js carries no fabricated NAT-type copy; DPI is honest about its source', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	/* a "检测 NAT 类型" button linking to the external test above is fine;
	   claiming a cone/symmetric result is not. The DPI card is allowed
	   only with its honest source labelling: OpenClash host aggregates,
	   inferred categories, and an explicit no-source state. */
	assert.doesNotMatch(source, /锥形|对称型|对称\s*NAT|full[-\s]?cone|restricted\s+cone|symmetric\s+nat/i,
		'no fabricated NAT type results');
	assert.match(source, /Recognised applications only, aggregated by host from OpenClash connections/,
		'DPI card names its real data source');
	assert.match(source, /No application traffic source/,
		'DPI card has an explicit no-source state');
	assert.doesNotMatch(source, /深度包检测|app(?:lication)?\s+identification/i,
		'no deep-packet-inspection claims');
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

test('DPI hosts aggregate into named apps with icons, never bare domains', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const apps = internals.normalizeApps([
		{ host: 'www.youtube.com', down: 100, up: 10, connections: 5, clients: 2 },
		{ host: 'rr1---sn.googlevideo.com', down: 50, up: 5, connections: 3, clients: 3 },
		{ host: 'weixin.qq.com', down: 20, up: 20, connections: 9, clients: 4 },
		{ host: 'servicewechat.com', down: 5, up: 5, connections: 2, clients: 4 },
		{ host: 'api.github.com', down: 10, up: 10, connections: 2, clients: 1 },
		{ host: 'store.steampowered.com', down: 30, up: 1, connections: 1, clients: 1 },
		{ host: 'api.telegram.org', down: 8, up: 8, connections: 4, clients: 2 }
	]);
	assert.equal(apps.map((a) => a.name).join(','),
		'YouTube,\u5fae\u4fe1,Steam,GitHub,Telegram');
	const yt = apps[0];
	assert.equal(yt.down, 150, 'googlevideo folds into YouTube');
	assert.equal(yt.connections, 8);
	assert.equal(yt.hosts.length, 2);
	assert.ok(yt.bg && yt.mono, 'app carries a brand colour + monogram icon');
	/* DPI apps carry real brand glyphs (APP_DATA in brands.js), with
	   the monogram only as fallback for apps without a glyph */
	const brandsJs = fs.readFileSync('htdocs/luci-static/prism/brands.js', 'utf8');
	for (const key of ['steam', 'github', 'telegram', 'youtube', 'wechat'])
		assert.match(brandsJs, new RegExp('"' + key + '":\\{"p":"M'),
			key + ' has a real glyph path in APP_DATA');
	/* glyph paths are the full upstream paths, never precision-
	   trimmed: compact path data packs numbers like ".125.004"
	   with no separator, and a regex rounding pass reads that as
	   one number, amputating Steam/GitHub/WeChat/Telegram */
	const appData = JSON.parse(brandsJs.match(/C\.APP_DATA = (\{.*\});/)[1]);
	assert.ok(appData.steam.p.includes('.125.004.188.006'),
		'Steam glyph keeps its packed decimal coordinates intact');
	assert.ok(appData.wechat.p.includes('.969.44.969.982'),
		'WeChat glyph keeps its packed decimal coordinates intact');
	assert.ok(appData.github.p.length > 700 && appData.telegram.p.length > 600 &&
		appData.steam.p.length > 900 && appData.wechat.p.length > 1200,
		'glyph paths are full-length, not trimmed fragments');
	assert.doesNotMatch(read('scripts/gen-brands.py'), /round_path/,
		'gen-brands must not precision-trim glyph paths');
	assert.match(read('htdocs/luci-static/prism/dashboard.js'), /appGlyphPath/, 'dashboard renders DPI glyphs');
	assert.match(read('htdocs/luci-static/prism/dashboard.js'), /pd-app-logo/, 'DPI glyph svg class');
	assert.equal(apps.find((a) => a.key === 'wechat').hosts.length, 2);
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /pd-app-brand/, 'app tiles render the brand icon');
	assert.doesNotMatch(source, /'pd-app-name', text: a\.host/,
		'app tile title is the app name, not the bare domain');
});

test('DPI: only recognised apps, system/CDN/IP noise filtered, glyphs official', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const apps = internals.normalizeApps([
		{ host: 'www.google.com', down: 100, up: 1, connections: 1, clients: 1 },
		{ host: 'www.google.com.hk', down: 50, up: 1, connections: 1, clients: 1 },
		{ host: 'www.google.cn', down: 40, up: 1, connections: 1, clients: 1 },
		{ host: 'googleads.g.doubleclick.net', down: 30, up: 1, connections: 1, clients: 1 },
		{ host: 'www.googletagmanager.com', down: 20, up: 1, connections: 1, clients: 1 },
		{ host: 'ctldl.windowsupdate.com', down: 90, up: 1, connections: 1, clients: 1 },
		{ host: 'settings-win.data.microsoft.com', down: 10, up: 1, connections: 1, clients: 1 },
		{ host: 'blob.core.windows.net', down: 5, up: 1, connections: 1, clients: 1 },
		{ host: 'outlook.office.com', down: 60, up: 1, connections: 1, clients: 1 },
		{ host: 'onedrive.live.com', down: 40, up: 1, connections: 1, clients: 1 },
		{ host: 'msedge.b.tlu.dl.delivery.mp.microsoft.com', down: 99, up: 1, connections: 1, clients: 1 },
		{ host: 'assets.msedge.net', down: 98, up: 1, connections: 1, clients: 1 },
		{ host: 'r3---sn-abc.gvt2.com', down: 97, up: 1, connections: 1, clients: 1 },
		{ host: '203.0.113.9', down: 96, up: 1, connections: 1, clients: 1 },
		{ host: 'a123.akamaihd.net', down: 95, up: 1, connections: 1, clients: 1 },
		{ host: 'd123.cloudfront.net', down: 94, up: 1, connections: 1, clients: 1 },
		{ host: 'ocsp.apple.com', down: 93, up: 1, connections: 1, clients: 1 },
		{ host: 'www.telustvplus.com', down: 80, up: 1, connections: 1, clients: 1 },
		{ host: 'gateway.icloud.com', down: 70, up: 1, connections: 1, clients: 1 },
		{ host: 'music.apple.com', down: 60, up: 1, connections: 1, clients: 1 },
		{ host: 'api.snapchat.com', down: 3, up: 1, connections: 1, clients: 1 },
		{ host: 'cdn.someunknownbrand.example.com', down: 2, up: 1, connections: 1, clients: 1 }
	]);
	const byKey = Object.fromEntries(apps.map((a) => [a.key, a]));
	assert.equal(apps.filter((a) => a.name === 'Google').length, 1,
		'no duplicate Google tile');
	assert.equal(byKey.google.hosts.length, 3,
		'google.com/.com.hk/.cn merge; DoubleClick/Tag Manager filtered as ads');
	assert.equal(byKey.microsoft.name, 'Microsoft 365');
	assert.equal(byKey.microsoft.hosts.length, 2,
		'Office/OneDrive merge; Windows Update/system hosts filtered');
	assert.equal(byKey.telustvplus.name, 'Telus TV+');
	assert.equal(byKey.telustvplus.bg, '#4b286d', 'Telus purple, not grey');
	assert.equal(byKey.applemusic.name, 'Apple Music',
		'music.apple.com is not swallowed by the Apple rule');
	assert.equal(byKey.snapchat.fg, '#000000',
		'light brand background carries a dark glyph colour');
	assert.ok(!apps.some((a) => a.key.startsWith('host:') || a.key === 'ip-only'),
		'unknown and IP-only hosts never become app tiles');
	assert.deepEqual(Object.keys(byKey).sort(),
		['apple', 'applemusic', 'google', 'microsoft', 'snapchat', 'telustvplus'],
		'only recognised applications remain (Msedge/Gvt2/Windows system/CDN/IP filtered)');
	/* official glyphs: Font Awesome brands for the ones Simple Icons
	   dropped, Simple Icons for the rest; shared device-brand keys
	   reuse BRAND_DATA instead of duplicating the path */
	const brandsJs = read('htdocs/luci-static/prism/brands.js');
	for (const key of ['microsoft', 'xbox', 'slack', 'amazon', 'linkedin',
		'skype', 'linode', 'akamai', 'weibo', 'xiaohongshu', 'kuaishou',
		'roblox', 'mihoyo', 'alipay', 'taobao', 'samsung' in byKey ? 'samsung' : 'notion'])
		assert.match(brandsJs, new RegExp('"' + key + '":\\{"p":"M'),
			key + ' has a real glyph path');
	assert.match(brandsJs, /"microsoft":\{"p":"M[^"]+","v":"0 0 448 512"\}/,
		'Microsoft glyph carries its Font Awesome viewBox');
	assert.doesNotMatch(brandsJs, /"google":\{"p":"M/,
		'Google glyph is not duplicated in APP_DATA (BRAND_DATA reuse)');
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /BRAND_DATA\.brands/,
		'app glyph falls back to the device-brand glyph table');
	assert.match(source, /viewBox: g\.v \|\| '0 0 24 24'/,
		'FA glyphs render with their own viewBox');
});

test('USB ports are numbered per version, companions folded, empty shown', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const devices = internals.normalizeUsb([
		{ path: '2-1', product: 'USB LAN', idVendor: '0bda', idProduct: '8153', speed: '5000', netDev: 'eth4' },
		{ path: '1-3', product: 'Keyboard', idVendor: '046d', idProduct: 'c31c', speed: '12' },
		{ path: '1-5', product: 'Bluetooth', idVendor: '8087', idProduct: '0026', speed: '12' }
	]);
	const info = internals.normalizeUsbPorts([
		{ bus: 2, port: 1, speed: '5000', removable: 'removable', connectType: 'hotplug' },
		{ bus: 2, port: 2, speed: '5000', removable: 'removable', connectType: 'hotplug' },
		{ bus: 1, port: 1, speed: '480', removable: 'removable', companionBus: 2, companionPort: 1 },
		{ bus: 1, port: 2, speed: '480', removable: 'removable', companionBus: 2, companionPort: 2 },
		{ bus: 1, port: 3, speed: '480', removable: 'removable' },
		{ bus: 1, port: 4, speed: '480', removable: 'removable' },
		{ bus: 1, port: 5, speed: '480', removable: 'fixed', connectType: 'hardwired' }
	], devices);
	assert.equal(info.tiles.map((t) => t.label + ':' + t.connected).join(','),
		'USB3.0-1:true,USB3.0-2:false,USB2.0-1:true,USB2.0-2:false',
		'one tile per physical socket, USB2 companions folded into USB3');
	assert.equal(info.tiles[0].devices[0].name, 'USB LAN');
	assert.equal(info.tiles[2].devices[0].name, 'Keyboard');
	assert.equal(info.unassigned.map((d) => d.name).join(','), 'Bluetooth',
		'fixed internal devices stay plain rows, not port tiles');
	const view = read('htdocs/luci-static/resources/view/prism/dashboard.js');
	assert.match(view, /usbPorts/, 'view enumerates physical USB ports');
	assert.match(view, /connect_type/, 'view reads the hotplug flag');
});

test('traffic peak matches upload/download style, no y-axis peak label', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /pd-legend-dot pd-peak-dot/,
		'peak carries a blue block marker like upload/download');
	assert.match(source, /pd-legend-value pd-peak-value/,
		'peak value uses the legend value style');
	assert.doesNotMatch(source, /chartMax|pd-chart-max/,
		'no right-side y-axis peak scale on WAN/LAN charts');
	const css = read('styles/20-prism-dashboard.css');
	assert.match(css, /\.pd-peak-dot \{ background: var\(--cb-blue/,
		'peak marker is blue');
	assert.doesNotMatch(css, /pd-chart-max/);
});

test('module switches/order live in Prism Theme Settings, not on the dashboard hero', () => {
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	assert.doesNotMatch(dash, /pd-customize|customizeBtn|customizePanel/,
		'no customize button or panel on the dashboard page');
	assert.match(dash, /prism\.dashboard\.modules\.v1/,
		'dashboard still applies the saved module layout');
	const settings = read('htdocs/luci-static/resources/view/system/prism-update.js');
	assert.match(settings, /dashboardModulesSection\(\)/,
		'settings page renders the module switches/order section');
	assert.match(settings, /group\(tr\('Customize'\), \[dashboardModulesSection\(\), simpleMenuSection\(data\), apReportSection\(data\)\]\)/,
		'module section sits in the Customize group');
	assert.match(settings, /prism\.dashboard\.modules\.v1/,
		'settings writes the same layout key the dashboard reads');
	assert.match(settings, /cb-dashmod-row/, 'module rows render in settings');
	const css = read('styles/20-prism-dashboard.css');
	assert.doesNotMatch(css, /pd-customize/, 'customize panel styles removed');
	assert.match(read('styles/17-update-page.css'), /\.cb-dashmod-list/,
		'settings module list styles present');
});

test('app drawer icon is a node, not a stringified array', () => {
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	/* appIconContent must return one node: the drawer passes it to
	 * setChildren directly, an array there rendered as
	 * "[object SVGSVGElement]" */
	assert.match(dash, /function appIconContent\(a\) \{[\s\S]*?return svg;\s*\}/);
	assert.doesNotMatch(dash, /return \[svg\];|return \[h\('b', \{ class: 'pd-app-mono'/);
	assert.match(dash, /setChildren\(drawerIcon, appIconContent\(a\)\)/);
	assert.match(dash, /\[appIconContent\(a\)\]/, 'card wraps the node in children');
});

test('client search focus shows one frame (the pill), no inner ring', () => {
	/* 06-forms.css gives every input height/padding/shadow and
	 * input:focus a 4px ring; the search input inside the pill
	 * must reset all of it or focusing draws a second inner
	 * frame overflowing the pill. */
	const css = read('styles/20-prism-dashboard.css');
	const base = /\.pd-search-input \{([^}]*)\}/.exec(css);
	assert.ok(base, 'search input rule present');
	for (const decl of [/box-shadow:\s*none/, /height:\s*auto/,
		/min-height:\s*0/, /padding:\s*0/, /border:\s*0/])
		assert.match(base[1], decl, 'search input resets ' + decl);
	assert.match(css,
		/\.pd-search \.pd-search-input:focus[^{]*\{[^}]*box-shadow:\s*none/,
		'focused search input has no inner ring');
	assert.match(css, /\.pd-search:focus-within \{[^}]*box-shadow:/,
		'focus ring lives on the pill');
});
