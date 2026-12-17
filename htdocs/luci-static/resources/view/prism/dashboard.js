'use strict';
'require view';
'require rpc';
'require fs';
'require poll';
'require prism.traffic as traffic';

/*
 * The merged Prism page: Status → Prism Dashboard
 * (admin/status/prism-dashboard) is the only sidebar entry; the
 * theme settings live in the same view, switched in place by the
 * two-segment capsule beside the refresh indicator (no tab bar, no
 * System → Prism Theme entry; #dashboard / #settings in the URL
 * hash selects the pane).
 * Status → Overview keeps its own dashboard and widgets.
 *
 * This view is only the data layer and the mount point. All rendering
 * lives in /luci-static/prism/dashboard.js, which must define
 *
 *   window.PrismDashboard.mount(el, provider, opts)
 *
 * and may return a handle { update(snapshot), destroy() }.
 * Light/dark follows the active theme: neither this view nor the
 * renderer sets its own colour scheme.
 *
 * provider — every getter returns a Promise that resolves to the real
 * value, or to null when the source is unavailable (missing, denied or
 * malformed). Getters never reject and never invent data:
 *
 *   board()       ubus system.board                       → object | null
 *   info()        ubus system.info, memory/swap replaced  → object | null
 *                 by the /proc/meminfo view (see below)
 *   interfaces()  ubus network.interface dump             → array | null
 *   allDevices()  ubus network.device status (all)        → { name: {...} } | null
 *   device(name)  ubus network.device status (one)        → object | null
 *   leases()      luci-rpc getDHCPLeases                  → { dhcp_leases, dhcp6_leases } | null
 *   hostHints()   luci-rpc getHostHints                   → { mac: {...} } | null
 *   cpuStat()     contents of /proc/stat                  → string | null
 *   meminfo()     contents of /proc/meminfo               → string | null
 *   conntrack()   [nf_conntrack_count, nf_conntrack_max]  → [string, string|null] | null
 *   openclash()   uci get openclash                       → { present: true,
 *                     enable: string|null, mode: string|null } | null
 *                 (null = not installed, unreadable or unknown)
 *   wireless()    luci-rpc getWirelessDevices, falling    → object | null
 *                 back to network.wireless status
 *   stations()    iwinfo assoclist for every AP ifname    → [{ ifname, mac,
 *                 signal, … }] | null (null = unknown, [] = none)
 *   topologyWired() luci.prism_topology wired (FDB)       → { hosts, … } | null
 *   apStations()  rpcd … ap_stations (downstream AP       → { available,
 *                 station reports, docs/ap-report.md)       aps: [{ name,
 *                 age, stations }] } | null
 *   deviceTraffic() prism.traffic per-MAC counters        → { source,
 *                 interval, columns, data, sampledAt } | null
 *                 (nlbwmon first, existing nft counters as fallback;
 *                 re-read at most once per collector interval)
 *   temperatures() thermal-zone / hwmon sensors           → [{ name,
 *                 value (millidegrees) }] | null
 *   clientBlocks() rpcd luci.prism_dashboard block_list   → { blocked:
 *                 [mac, …], count } | null (null while backend absent)
 *   gatewayLatency() rpcd … gateway_latency (backend ping of the
 *                 default gateway, cached there; never estimated in
 *                 the browser)                            → raw reply | null
 *   egressIp()    rpcd … egress_ip (router-side public-egress probe
 *                 bound to the WAN device; non-blocking, last known
 *                 value or null while the first probe runs)
 *                                                         → raw reply | null
 *   remarks()     rpcd … remark_list                      → { remarks:
 *                 { mac: note }, count } | null
 *   openclash()   also merges rpcd … openclash_status (node, delay,
 *                 connection distribution; the controller secret
 *                 never leaves the router)
 *
 *   provider.setClientBlock(mac, blocked)  rpcd … block_set
 *                 { mac, blocked }; rejects on any failure so the
 *                 renderer can roll its switch back.
 *   provider.getClientBlocks()             block_list, uncached and
 *                 rejecting, for the renderer's initial read.
 *   provider.setRemark(mac, note)          rpcd … remark_set; rejects
 *                 on failure so the renderer can fall back to a
 *                 browser-local remark and say so.
 *
 *   provider.data          latest snapshot (null until first refresh)
 *   provider.refresh()     re-read every source, store and broadcast
 *                          the snapshot, resolve to it
 *   provider.subscribe(cb) cb(snapshot) after every refresh;
 *                          returns an unsubscribe function
 *
 * A snapshot is { timestamp, board, info, interfaces, devices, leases,
 * hostHints, cpuStat, meminfo, conntrack, openclash, wireless, stations,
 * topologyWired, deviceTraffic, temperatures, gatewayLatency,
 * egressIp, clientBlocks, remarks } with the shapes
 * above (devices = allDevices()). The view refreshes it via poll every
 * 2 s and then calls handle.update(snapshot) if mount returned one;
 * a renderer that subscribes instead must not also rely on update(),
 * or it will be notified twice per refresh.
 *
 * opts = { intervalMs: 0, data: <first snapshot>, urls: { overview,
 * network, wireless, devices, openclash, settings } }. urls.openclash
 * is only meaningful when snapshot.openclash is non-null.
 */

const callBoard = rpc.declare({ object: 'system', method: 'board', expect: { '': {} } });
const callInfo = rpc.declare({ object: 'system', method: 'info', expect: { '': {} } });
const callIfaces = rpc.declare({ object: 'network.interface', method: 'dump', expect: { 'interface': [] } });
const callDevice = rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ], expect: { '': {} }, reject: true });
const callAllDevices = rpc.declare({ object: 'network.device', method: 'status', expect: { '': {} } });
const callLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases', expect: { '': {} }, reject: true });
const callHostHints = rpc.declare({ object: 'luci-rpc', method: 'getHostHints', expect: { '': {} }, reject: true });
const callUciGet = rpc.declare({ object: 'uci', method: 'get', params: [ 'config' ], expect: { values: {} }, reject: true });
const callLuciWireless = rpc.declare({ object: 'luci-rpc', method: 'getWirelessDevices', reject: true });
const callWireless = rpc.declare({ object: 'network.wireless', method: 'status', reject: true });
const callAssoc = rpc.declare({ object: 'iwinfo', method: 'assoclist', params: [ 'device' ], expect: { results: [] }, reject: true });
const callTopoWired = rpc.declare({ object: 'luci.prism_topology', method: 'wired', expect: { '': {} }, reject: true, nobatch: true });
/* Backend contract (rpcd luci.prism_dashboard + its ACL entry, owned
 * by the backend side): block_list / block_set { mac, blocked },
 * gateway_latency, egress_ip, openclash_status, remark_list / remark_set
 * { mac, note }. */
const callBlockList = rpc.declare({ object: 'luci.prism_dashboard', method: 'block_list', expect: { '': {} }, reject: true, nobatch: true });
const callBlockSet = rpc.declare({ object: 'luci.prism_dashboard', method: 'block_set', params: [ 'mac', 'blocked' ], expect: { '': {} }, reject: true, nobatch: true });
const callGatewayLatency = rpc.declare({ object: 'luci.prism_dashboard', method: 'gateway_latency', expect: { '': {} }, reject: true, nobatch: true });
const callEgressIp = rpc.declare({ object: 'luci.prism_dashboard', method: 'egress_ip', expect: { '': {} }, reject: true, nobatch: true });
const callOpenClashStatus = rpc.declare({ object: 'luci.prism_dashboard', method: 'openclash_status', expect: { '': {} }, reject: true, nobatch: true });
const callRemarkList = rpc.declare({ object: 'luci.prism_dashboard', method: 'remark_list', expect: { '': {} }, reject: true, nobatch: true });
const callRemarkSet = rpc.declare({ object: 'luci.prism_dashboard', method: 'remark_set', params: [ 'mac', 'note' ], expect: { '': {} }, reject: true, nobatch: true });
const callApStations = rpc.declare({ object: 'luci.prism_dashboard', method: 'ap_stations', expect: { '': {} }, reject: true, nobatch: true });

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const orNull = (p) => Promise.resolve(p).catch(() => null);
const readOrNull = (path) => orNull(fs.read(path)).then((v) => (typeof v === 'string' && v) ? v : null);

/* system.info mixes sysinfo() and /proc/meminfo, which can describe
 * different memory limits under LXC/lxcfs. Keep all memory fields in
 * the proc view, exactly like the overview provider in menu-prism.js. */
function readMemoryInfo(text) {
	if (typeof text !== 'string') return null;
	const values = {};
	text.split('\n').forEach((line) => {
		const match = line.match(/^(MemTotal|MemFree|MemAvailable|Buffers|Cached|Shmem|SwapTotal|SwapFree):\s+(\d+)\s+kB\s*$/);
		if (!match) return;
		const bytes = Number(match[2]) * 1024;
		if (Number.isSafeInteger(bytes)) values[match[1]] = bytes;
	});
	if (!(values.MemTotal > 0) || values.MemFree == null) return null;
	const memory = {
		total: values.MemTotal,
		free: values.MemFree,
		buffered: values.Buffers || 0,
		cached: values.Cached || 0,
		shared: values.Shmem || 0
	};
	/* Leave available absent on older kernels so the renderer uses
	 * free + buffered + cached, rather than treating cache as used. */
	if (values.MemAvailable != null) memory.available = values.MemAvailable;
	const result = { memory: memory };
	if (values.SwapTotal != null && values.SwapFree != null)
		result.swap = { total: values.SwapTotal, free: values.SwapFree };
	return result;
}

/* Slow sources are cached so the 2 s UI refresh never turns into a
 * 2 s exec/ubus storm: assoclist, FDB, sensors and the per-MAC
 * collector each have their own cadence. */
function cached(ttlMs, fn, ttlForValue) {
	let at = 0, value = null, have = false, pending = null;
	return () => {
		const now = Date.now();
		const ttl = ttlForValue ? ttlForValue(value) : ttlMs;
		/* null results are cached too: an absent backend must not be
		 * retried on every 2 s refresh */
		if (have && now - at < ttl) return Promise.resolve(value);
		if (pending) return pending;
		pending = Promise.resolve().then(fn).then((result) => {
			pending = null;
			value = result != null ? result : (have ? value : null);
			have = true;
			at = Date.now();
			return value;
		}, () => { pending = null; return value; });
		return pending;
	};
}

function parseWireless(r) {
	if (r === 0) return {};
	return isObject(r) ? r : null;
}

function apIfnames(wireless) {
	const out = [];
	Object.keys(wireless || {}).forEach((radio) => {
		const r = wireless[radio] || {};
		if (!r.up || r.disabled) return;
		(Array.isArray(r.interfaces) ? r.interfaces : []).forEach((i) => {
			const ic = (i && i.config) || {};
			const mode = String(ic.mode || '').toLowerCase();
			if (ic.disabled) return;
			if (mode && !/^(ap(-wds)?|master)$/.test(mode)) return;
			const ifname = i.ifname || (i.iwinfo && i.iwinfo.ifname);
			if (ifname) out.push(ifname);
		});
	});
	return out;
}

/* Temperature sensors: thermal zones + first hwmon input per device,
 * same discovery/dedupe as menu-prism.js (the ACL already covers the
 * /sys/class and /sys/devices paths). Discovered once per page. */
let sensors = null;
const listEntries = (dir, pattern) => Promise.resolve(fs.list(dir)).catch(() => [])
	.then((entries) => (entries || []).filter((e) => e && pattern.test(e.name))
		.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
const readName = (path, fallback) => Promise.resolve(fs.read(path)).catch(() => '')
	.then((v) => String(v || '').trim() || fallback);
const sensorKey = (name) => String(name || '').toLowerCase()
	.replace(/[^a-z0-9]/g, '').replace(/thermal$/, '');
function findSensors() {
	const thermal = listEntries('/sys/class/thermal', /^thermal_zone\d+$/)
		.then((zones) => Promise.all(zones.slice(0, 8).map((z) =>
			readName('/sys/class/thermal/' + z.name + '/type', z.name)
				.then((name) => ({ name: name, path: '/sys/class/thermal/' + z.name + '/temp' })))));
	const hwmon = listEntries('/sys/class/hwmon', /^hwmon\d+$/)
		.then((devs) => Promise.all(devs.slice(0, 8).map((d) =>
			listEntries('/sys/class/hwmon/' + d.name, /^temp\d+_input$/)
				.then((inputs) => inputs.length
					? readName('/sys/class/hwmon/' + d.name + '/name', d.name)
						.then((name) => ({
							name: name,
							path: '/sys/class/hwmon/' + d.name + '/' + inputs[0].name,
							target: d.target || ''
						}))
					: null))));
	return Promise.all([ thermal, hwmon ]).then(([ zones, mons ]) => {
		const keptMons = mons.filter(Boolean).filter((s) =>
			!(zones.length && /(?:^|\/)virtual\/thermal(?:\/|$)/.test(s.target)));
		const seen = {}, list = [];
		zones.concat(keptMons).forEach((s) => {
			const key = sensorKey(s.name);
			if (key && !seen[key]) { seen[key] = true; list.push({ name: s.name, path: s.path }); }
		});
		return list.length ? list : [ { name: '', path: '/sys/class/thermal/thermal_zone0/temp' } ];
	});
}

let boardCache = null;
/* Egress probe state: the backend may spend a few seconds trying
 * echo endpoints, so the getter never blocks a snapshot — it
 * returns the last known reply (null at first) and refreshes in
 * the background at most once a minute; the 2 s poll picks the
 * result up when it lands. */
let egressCache = null, egressAttemptAt = 0, egressPending = null;
const provider = {
	data: null,

	board: () => boardCache ? Promise.resolve(boardCache) :
		orNull(callBoard()).then((r) => (isObject(r) && r.hostname) ? (boardCache = r) : null),
	info: () => Promise.all([ orNull(callInfo()), provider.meminfo() ]).then(([ r, text ]) => {
		if (!isObject(r) || !(r.memory || r.uptime != null)) return null;
		const meminfo = readMemoryInfo(text);
		return meminfo ? Object.assign({}, r, meminfo) : r;
	}),
	interfaces: () => orNull(callIfaces()).then((r) => (Array.isArray(r) && r.length) ? r : null),
	allDevices: () => orNull(callAllDevices()).then((r) =>
		(isObject(r) && Object.keys(r).length) ? r : null),
	device: (name) => name ? orNull(callDevice(name)).then((r) =>
		(isObject(r) && Object.keys(r).length) ? r : null) : Promise.resolve(null),
	leases: () => orNull(callLeases()).then((r) =>
		(isObject(r) && Array.isArray(r.dhcp_leases)) ? r : null),
	hostHints: () => orNull(callHostHints()).then((r) => isObject(r) ? r : null),
	cpuStat: () => readOrNull('/proc/stat'),
	meminfo: () => readOrNull('/proc/meminfo'),
	conntrack: () => Promise.all([
		readOrNull('/proc/sys/net/netfilter/nf_conntrack_count'),
		readOrNull('/proc/sys/net/netfilter/nf_conntrack_max')
	]).then(([ count, max ]) => count != null ? [ count, max ] : null),
	/* Existence only: never hand the whole OpenClash config (which can
	 * hold credentials) to the renderer. A missing config, a denied
	 * read and an empty config all read as null. */
	openclash: cached(10000, () => Promise.all([
		orNull(callUciGet('openclash')),
		orNull(callOpenClashStatus())
	]).then(([ values, status ]) => {
		if (isObject(status) && status.present != null) return status;
		if (!isObject(values) || !Object.keys(values).length) return null;
		const cfg = isObject(values.config) ? values.config : {};
		return {
			present: true,
			enable: cfg.enable != null ? String(cfg.enable) : null,
			mode: cfg.en_mode != null ? String(cfg.en_mode) : null
		};
	})),
	wireless: cached(5000, () => orNull(callLuciWireless()).then((r) => {
		const parsed = parseWireless(r);
		return parsed != null ? parsed
			: orNull(callWireless()).then(parseWireless);
	})),
	stations: cached(5000, () => provider.wireless().then((wireless) => {
		const ifnames = apIfnames(wireless);
		if (!ifnames.length) return wireless ? [] : null;
		return Promise.all(ifnames.map((dev) => orNull(callAssoc(dev))
			.then((list) => Array.isArray(list)
				? list.map((st) => Object.assign({ ifname: dev }, st)) : null)))
			.then((lists) => {
				/* every call refused: unknown, not "no stations" */
				if (lists.length && lists.every((l) => l === null)) return null;
				return [].concat.apply([], lists.filter(Boolean));
			});
	})),
	topologyWired: cached(10000, () => orNull(callTopoWired()).then((r) =>
		(isObject(r) && Array.isArray(r.hosts)) ? r : null)),
	apStations: cached(5000, () => orNull(callApStations()).then((r) =>
		(isObject(r) && Array.isArray(r.aps)) ? r : null)),
	/* Slow sampling: re-read the collector at most once per its own
	 * interval (nlbwmon refresh_interval, 5 s for nft counters);
	 * sampledAt lets the renderer diff only genuinely new samples. */
	deviceTraffic: cached(30000, () => orNull(traffic.read()).then((sample) =>
		sample ? Object.assign({ sampledAt: Date.now() }, sample) : null),
		(value) => value && value.interval
			? Math.min(120, Math.max(5, value.interval)) * 1000 : 30000),
	temperatures: cached(5000, () =>
		(sensors || (sensors = findSensors())).then((list) => Promise.all(list.map((s) =>
			orNull(fs.read(s.path)).then((v) => ({ name: s.name, value: parseInt(v, 10) })))))
			.then((r) => {
				const ok = r.filter((x) => x && x.value > -40000 && x.value < 200000);
				return ok.length ? ok : null;
			})),
	neighbors: cached(5000, () => readOrNull('/proc/net/arp')),
	/* USB devices from sysfs; netDev resolves a USB NIC's interface
	 * name via its interface directory (e.g. 1-2:1.0/net/eth4). */
	usbDevices: cached(15000, () =>
		listEntries('/sys/bus/usb/devices', /^\d+-\d+(\.\d+)*$/)
			.then((devs) => Promise.all(devs.slice(0, 32).map((d) => {
				const base = '/sys/bus/usb/devices/' + d.name;
				return Promise.all([
					readName(base + '/idVendor', ''), readName(base + '/idProduct', ''),
					readName(base + '/product', ''), readName(base + '/manufacturer', ''),
					readName(base + '/speed', ''),
					listEntries('/sys/bus/usb/devices', new RegExp('^' +
						d.name.replace(/\./g, '\\.') + ':\\d+\\.\\d+$'))
						.then((ifaces) => Promise.all(ifaces.map((i) =>
							listEntries('/sys/bus/usb/devices/' + i.name + '/net', /^.+$/)
								.then((nets) => nets.length ? nets[0].name : null))))
						.then((names) => names.filter(Boolean)[0] || null)
						.catch(() => null)
				]).then(([ vid, pid, product, manufacturer, speed, netDev ]) => ({
					path: d.name,
					idVendor: vid || null, idProduct: pid || null,
					product: product || null, manufacturer: manufacturer || null,
					speed: speed || null, netDev: netDev,
					hub: /root hub/i.test(product || '')
				}));
			}))).then((list) => list).catch(() => null)),
	/* Physical USB sockets: root-hub ports with removable /
	 * connect_type flags and the USB2 companion of a USB3 socket.
	 * The renderer labels them USB-1, USB-2, … and folds the
	 * companion entry into its USB3 tile. Sysfs layout (verified
	 * on the N150 box): /sys/bus/usb/devices holds usb1, usb2
	 * (root hubs) plus 1-0:1.0, 2-0:1.0 (their hub interfaces);
	 * the port directories usb1-portN live inside 1-0:1.0 —
	 * there is no usb1:1.0. */
	usbPorts: cached(15000, () =>
		listEntries('/sys/bus/usb/devices', /^usb\d+$/)
			.then((hubs) => Promise.all(hubs.slice(0, 8).map((hub) => {
				const bus = parseInt(hub.name.slice(3), 10);
				const base = '/sys/bus/usb/devices/' + hub.name;
				const iface = '/sys/bus/usb/devices/' + bus + '-0:1.0';
				return Promise.all([
					readName(base + '/speed', ''),
					listEntries(iface,
						new RegExp('^usb' + bus + '-port\\d+$'))
				]).then(([ speed, ports ]) => Promise.all(ports.map((p) => {
					const port = parseInt(p.name.split('-port')[1], 10);
					const pdir = iface + '/' + p.name;
					return Promise.all([
						readName(pdir + '/removable', ''),
						readName(pdir + '/connect_type', ''),
						listEntries(pdir, /^companion$/)
					]).then(([ removable, connectType, comp ]) => {
						const m = comp.length && comp[0].target
							? /usb(\d+)-port(\d+)/.exec(comp[0].target) : null;
						return {
							bus: bus, port: port, speed: speed || null,
							removable: removable || null,
							connectType: connectType || null,
							companionBus: m ? parseInt(m[1], 10) : null,
							companionPort: m ? parseInt(m[2], 10) : null
						};
					});
				})));
			}))).then((lists) => [].concat.apply([], lists))
			.catch(() => null)),
	clientBlocks: cached(10000, () => orNull(callBlockList())),
	gatewayLatency: cached(10000, () => orNull(callGatewayLatency())),
	egressIp: () => {
		const now = Date.now();
		if (!egressPending && now - egressAttemptAt >= 60000) {
			egressAttemptAt = now;
			egressPending = orNull(callEgressIp()).then((r) => {
				egressPending = null;
				if (isObject(r) && (r.ipv4 || !egressCache))
					egressCache = r;
			});
		}
		return Promise.resolve(egressCache);
	},
	remarks: cached(10000, () => orNull(callRemarkList())),

	/* actions for the renderer (not part of the snapshot) */
	getClientBlocks: () => callBlockList(),
	setClientBlock: (mac, blocked) => callBlockSet(mac, !!blocked)
		.then((res) => {
			if (res && res.error) throw new Error(String(res.error));
			return res;
		}),
	setRemark: (mac, note) => callRemarkSet(mac, String(note || ''))
		.then((res) => {
			if (res && res.error) throw new Error(String(res.error));
			return res;
		})
};

const subscribers = new Set();
let refreshing = null;
provider.subscribe = (cb) => {
	if (typeof cb !== 'function') return () => {};
	subscribers.add(cb);
	return () => subscribers.delete(cb);
};
provider.refresh = () => {
	if (refreshing) return refreshing;
	refreshing = Promise.all([
		provider.board(), provider.info(), provider.interfaces(),
		provider.allDevices(), provider.leases(), provider.hostHints(),
		provider.cpuStat(), provider.meminfo(), provider.conntrack(),
		provider.openclash(), provider.wireless(), provider.stations(),
		provider.topologyWired(), provider.deviceTraffic(),
		provider.temperatures(), provider.gatewayLatency(), provider.egressIp(),
		provider.clientBlocks(), provider.remarks(),
		provider.neighbors(), provider.usbDevices(), provider.usbPorts(),
		provider.apStations()
	]).then(([ board, info, interfaces, devices, leases, hostHints,
		cpuStat, meminfo, conntrack, openclash, wireless, stations,
		topologyWired, deviceTraffic, temperatures, gatewayLatency, egressIp,
		clientBlocks, remarks, neighbors, usbDevices, usbPorts,
		apStations ]) => {
		const snapshot = {
			timestamp: Date.now(),
			board, info, interfaces, devices, leases, hostHints,
			cpuStat, meminfo, conntrack, openclash, wireless, stations,
			topologyWired, deviceTraffic, temperatures, gatewayLatency, egressIp,
			clientBlocks, remarks, neighbors, usbDevices, usbPorts,
			apStations
		};
		provider.data = snapshot;
		subscribers.forEach((cb) => { try { cb(snapshot); } catch (e) { /* renderer error must not stop polling */ } });
		return snapshot;
	}).then((snapshot) => { refreshing = null; return snapshot; },
		() => { refreshing = null; return provider.data; });
	return refreshing;
};

/* fixed path, like the settings page: works while another theme is active */
const DASHBOARD_SCRIPT = '/luci-static/prism/dashboard.js';
const loadRenderer = () => {
	if (window.PrismDashboard && typeof window.PrismDashboard.mount === 'function')
		return Promise.resolve(true);
	return new Promise((resolve) => {
		const script = document.createElement('script');
		const version = window.Carbon && window.Carbon.version;
		script.src = DASHBOARD_SCRIPT + (version ? '?v=' + encodeURIComponent(version) : '');
		script.onload = () => resolve(!!(window.PrismDashboard &&
			typeof window.PrismDashboard.mount === 'function'));
		script.onerror = () => resolve(false);
		document.head.appendChild(script);
	});
};

/* Theme strings: Prism's bundled catalogue when the theme is active,
 * otherwise LuCI's, same as the settings page. */
const tr = (s, ...args) => (window.Carbon && typeof window.Carbon.t === 'function') ?
	window.Carbon.t(s, ...args) : (args.length ? _(s).format(...args) : _(s));

let firstRefresh = null, rendererReady = null;
return view.extend({
	load() {
		/* First paint must not wait for every data source: the
		 * slowest (per-MAC collector, gateway ping, USB sysfs
		 * walk) used to block render() for seconds. Start the
		 * refresh and the renderer download now so they overlap,
		 * but await neither: render() paints the shell (gear
		 * entry included) at once, the dashboard mounts when its
		 * script arrives and the snapshot lands via
		 * handle.update() when it is ready. */
		firstRefresh = provider.refresh();
		rendererReady = loadRenderer();
		return Promise.resolve({ snapshot: provider.data });
	},

	render(data) {
		const host = E('div', { 'id': 'prism-dashboard', 'class': 'prism-dashboard-page cb-merged-pane', 'aria-busy': 'true' });

		/* ---- merged page shell: dashboard / settings panes, capsule entry only ---- */
		const settingsPane = E('div', {
			'class': 'cb-merged-pane',
			'id': 'prism-merged-settings', 'aria-label': tr('Prism Theme Settings'),
			'hidden': true
		});
		const shell = E('div', { 'class': 'cb-merged-page' }, [ host, settingsPane ]);
		let activePane = 'dashboard';
		let settingsLoaded = false, settingsLoading = false;

		/* Settings pane: loaded lazily on first open from the shared
		 * prism.settings resource module, so LuCI's view loader never
		 * instantiates a second view over #view (that destroyed the
		 * dashboard pane — the capsule flipped but switching back had
		 * nothing to show). Lazy so the dashboard never pays for it,
		 * and a session without the update ACL only loses this pane. */
		const loadSettings = () => {
			if (settingsLoaded || settingsLoading) return;
			settingsLoading = true;
			settingsPane.setAttribute('aria-busy', 'true');
			L.require('prism.settings')
				.then((settings) => Promise.resolve(settings.load())
					.then((data) => settings.render(data, {
						isActive: () => shell.isConnected && activePane === 'settings'
					})))
				.then((el) => {
					settingsLoaded = true;
					settingsPane.textContent = '';
					settingsPane.appendChild(el);
				})
				.catch(() => {
					settingsPane.textContent = '';
					settingsPane.appendChild(E('p',
						{ 'class': 'alert-message warning', 'role': 'alert' },
						tr('Prism theme settings could not be loaded.')));
				})
				.then(() => {
					settingsLoading = false;
					settingsPane.removeAttribute('aria-busy');
				});
		};

		/* Two-segment capsule beside the refresh indicator, styled
		 * like the weather forecast tabs (grey pill track, white
		 * selected segment): owned by this shell and bound straight
		 * to the pane switch, so it flips dashboard ⇄ settings both
		 * ways regardless of the dashboard renderer's lifecycle. */
		const uiLang = (window.Carbon && window.Carbon.lang) ||
			(document.documentElement.getAttribute('lang') || '').split('-')[0].toLowerCase();
		const shortLabels = uiLang === 'en';
		const segBtns = {};
		/* sliding white thumb behind the selected segment */
		const segThumb = E('span', { 'class': 'cb-merged-seg-thumb', 'aria-hidden': 'true' });
		const seg = E('div', {
			'class': 'cb-merged-seg', 'role': 'tablist',
			'aria-label': tr('Prism Dashboard') + ' / ' + tr('Prism Theme Settings')
		}, [ segThumb ].concat([ 'dashboard', 'settings' ].map((key) => {
			const btn = E('button', {
				'type': 'button', 'class': 'cb-merged-seg-btn',
				'role': 'tab', 'aria-selected': 'false',
				'data-pane': key,
				'click': () => showPane(key)
			}, [
				/* English only gets the short labels (Dashboard /
				   Settings): the full English names pushed the gear
				   onto a third toolbar row on phones. Chinese (and
				   every other language) keeps the detailed full
				   names — Prism 仪表盘 / Prism 主题 — on desktop
				   and phones alike */
				E('span', { 'class': 'cb-merged-seg-label' },
					shortLabels
						? (key === 'settings' ? tr('Settings') : tr('Dashboard'))
						: (key === 'settings' ? tr('Prism Theme Settings') : tr('Prism Dashboard')))
			]);
			segBtns[key] = btn;
			return btn;
		})));
		let segReady = false;
		function positionSegThumb(instant) {
			const btn = segBtns[activePane];
			if (!btn || !btn.offsetWidth) return;
			const segRect = seg.getBoundingClientRect();
			const btnRect = btn.getBoundingClientRect();
			/* layout corrections (toolbar wrap / flex shrink settling
			   after mount, e.g. the detailed Chinese labels on a
			   phone) land instantly; only pane switches slide */
			if (instant) segThumb.style.transition = 'none';
			segThumb.style.width = btnRect.width + 'px';
			segThumb.style.transform = 'translateX(' +
				(btnRect.left - segRect.left - seg.clientLeft) + 'px)';
			if (instant) {
				void segThumb.offsetWidth;
				segThumb.style.transition = '';
			}
			if (!segReady) {
				/* first placement lands without sliding in from the edge */
				segReady = true;
				requestAnimationFrame(() => seg.classList.add('cb-merged-seg-ready'));
			}
		}
		window.addEventListener('resize', () => positionSegThumb(true));
		if (typeof ResizeObserver === 'function')
			new ResizeObserver(() => positionSegThumb(true)).observe(seg);
		(function mountSeg() {
			const toolbar = document.querySelector('.cb-toolbar');
			if (!toolbar) return;
			toolbar.querySelectorAll('.cb-merged-seg, .cb-panel-settings-btn')
				.forEach((el) => el.remove());
			const indicators = toolbar.querySelector('#indicators');
			if (indicators) toolbar.insertBefore(seg, indicators);
			else toolbar.appendChild(seg);
		})();

		let paneInitialized = false;
		function showPane(key) {
			const next = key === 'settings' ? 'settings' : 'dashboard';
			/* Never early-return on "already there": on the router the
			 * capsule flipped back to the dashboard while the settings
			 * pane stayed on screen (r11 and again r12), i.e. the
			 * remembered pane and the visible pane had desynced, and
			 * an early return would then refuse every later click.
			 * Applying the pane state is idempotent, so always apply
			 * it; only the slide animation is skipped when unchanged. */
			/* a language-switch reload never plays the pane entrance */
			const animate = paneInitialized && next !== activePane &&
				!document.documentElement.classList.contains('cb-lang-switching');
			activePane = next;
			paneInitialized = true;
			/* Toggle every pane node that exists — the closure nodes
			 * plus every live node carrying the pane ids — with
			 * hidden AND inline display !important, so a duplicated
			 * or replaced node, or a stylesheet rule, cannot keep
			 * the outgoing pane on screen. */
			const panes = [ [ host, 'dashboard' ], [ settingsPane, 'settings' ] ];
			document.querySelectorAll('#prism-dashboard, #prism-merged-settings')
				.forEach((pane) => {
					if (pane !== host && pane !== settingsPane)
						panes.push([ pane,
							pane.id === 'prism-merged-settings' ? 'settings' : 'dashboard' ]);
				});
			const liveHost = document.getElementById('prism-dashboard') || host;
			const liveSettings = document.getElementById('prism-merged-settings') || settingsPane;
			panes.forEach(([ pane, key ]) => {
				const on = key === activePane;
				pane.hidden = !on;
				if (on) pane.style.removeProperty('display');
				else pane.style.setProperty('display', 'none', 'important');
				if (!on) {
					pane.classList.remove('cb-merged-pane-enter');
					delete pane.dataset.cbEntered;
				}
			});
			/* capsule selection follows the pane: settings ⇄ dashboard,
			 * the white thumb slides to the newly selected segment */
			Object.keys(segBtns).forEach((key) => {
				const on = key === activePane;
				segBtns[key].classList.toggle('cb-merged-seg-btn-active', on);
				segBtns[key].setAttribute('aria-selected', on ? 'true' : 'false');
			});
			positionSegThumb();
			/* incoming pane plays Hsia's Fade Slide Up entrance
			 * (1s, see 03-shell.css); drop the class just after
			 * it lands so will-change does not linger. Unless the
			 * prism.js fallback already started it on pointerdown
			 * (cbEntered): it swaps panes on press, so restarting
			 * here on click dropped the already-visible pane back
			 * to translateY(38px) — down first, then up. */
			if (animate) {
				const pane = activePane === 'settings' ? liveSettings : liveHost;
				if (pane.dataset.cbEntered !== '1') {
					pane.classList.remove('cb-merged-pane-enter');
					void pane.offsetWidth;
					pane.classList.add('cb-merged-pane-enter');
					pane.dataset.cbEntered = '1';
				}
				clearTimeout(showPane._animTimer);
				showPane._animTimer = setTimeout(() =>
					pane.classList.remove('cb-merged-pane-enter'), 1050);
			}
			try {
				history.replaceState(null, '',
					location.pathname + location.search + '#' + activePane);
			} catch (e) { /* hash is a nicety, never break the switch */ }
			if (activePane === 'settings') loadSettings();
			else if (animate && typeof handle !== 'undefined' && handle &&
				typeof handle.update === 'function' && provider.data) {
				/* repaint after the entrance, not in the switch
				 * frame: a full chart repaint + resize in the same
				 * frame as the swap is the hitch. */
				clearTimeout(showPane._paintTimer);
				showPane._paintTimer = setTimeout(() => {
					try { handle.update(provider.data); } catch (e) { /* poll repaints */ }
					window.dispatchEvent(new Event('resize'));
				}, 1050);
			}
			/* the incoming pane starts at its top; without this the
			 * browser's scroll anchoring can keep the outgoing
			 * pane's content in view after switching back */
			if (animate) window.scrollTo(0, 0);
		}

		/* Belt and braces for the capsule: a delegated capture
		 * listener, so the switch still fires if the segment buttons
		 * were ever replaced/cloned (losing their own listeners), and
		 * a hashchange listener so back/forward or a hand-edited
		 * #dashboard / #settings hash switches too. The pointerdown
		 * guard clears a stray inert left on the app shell by a
		 * drawer that closed without removing it — inert would make
		 * the whole toolbar, capsule included, unclickable. */
		document.addEventListener('click', (e) => {
			const btn = e.target && e.target.closest &&
				e.target.closest('.cb-merged-seg-btn[data-pane]');
			if (btn && shell.isConnected) showPane(btn.getAttribute('data-pane'));
		}, true);
		window.addEventListener('hashchange', () => {
			const h = String(location.hash || '').replace(/^#/, '');
			if ((h === 'dashboard' || h === 'settings') && shell.isConnected)
				showPane(h);
		});
		document.addEventListener('pointerdown', () => {
			if (document.querySelector('.cb-sheet.show, .cb-sheet-dock.show, #modal_overlay'))
				return;
			document.querySelectorAll('.cb-app[inert], .cb-main[inert], body[inert]')
				.forEach((el) => el.removeAttribute('inert'));
		}, true);

		let handle = null;
		(rendererReady || loadRenderer()).then((ready) => {
			if (!ready) throw new Error('renderer unavailable');
			const app = document.querySelector('.cb-app');
			handle = window.PrismDashboard.mount(host, provider, {
				intervalMs: 0,
				/* same label as the sidebar: real model, else CPU line */
				deviceLabel: (app && app.dataset && app.dataset.deviceLabel) || '',
				data: provider.data || data.snapshot,
				/* capsule beside refresh: switch panes in place */
				onOpenSettings: () => showPane(activePane === 'settings' ? 'dashboard' : 'settings'),
				urls: {
					overview: L.url('admin', 'status', 'overview'),
					network: L.url('admin', 'network', 'network'),
					wireless: L.url('admin', 'network', 'wireless'),
					devices: L.url('admin', 'network', 'dhcp'),
					openclash: L.url('admin', 'services', 'openclash'),
					settings: L.url('admin', 'status', 'prism-dashboard') + '#settings'
				}
			});
			host.removeAttribute('aria-busy');
			if (firstRefresh) return firstRefresh.then((snapshot) => {
				if (handle && typeof handle.update === 'function' && snapshot)
					handle.update(snapshot);
			});
		}).catch(() => {
			host.removeAttribute('aria-busy');
			host.textContent = '';
			host.appendChild(E('p', { 'class': 'alert-message warning', 'role': 'alert' },
				tr('The Prism dashboard could not be loaded.')));
		});

		/* Refresh every 2 s while the dashboard pane is showing. LuCI
		 * stops its poll loop on navigation; the isConnected guard
		 * also covers a poll that outlives the view, so a detached
		 * page never keeps querying the router. */
		let connected = false;
		poll.add(() => {
			if (shell.isConnected) connected = true;
			else if (connected) return Promise.resolve();
			if (activePane !== 'dashboard') return Promise.resolve();
			return provider.refresh().then((snapshot) => {
				if (handle && typeof handle.update === 'function' && snapshot)
					handle.update(snapshot);
			}).catch(() => {});
		}, 2);

		/* initial pane: URL hash wins, else the dashboard */
		const hash = String(location.hash || '').replace(/^#/, '');
		showPane(hash === 'settings' ? 'settings' : 'dashboard');

		return shell;
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
