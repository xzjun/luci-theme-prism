/*!
 * Prism — Dashboard (Liquid Glass overview)
 *
 * window.PrismDashboard.mount(el, provider, opts) -> { update(data), destroy() }
 *
 * provider is an async function returning one data object; every field may
 * be null when its source is unavailable:
 *   { board, info, interfaces, devices, leases, hostHints,
 *     cpuStat, meminfo, conntrack, openclash, wireless, stations,
 *     topologyWired, deviceTraffic, temperatures, gatewayLatency,
 *     clientBlocks }
 * Raw ubus shapes are expected (system.board / system.info /
 * network.interface dump / network.device status / luci-rpc
 * getDHCPLeases + getHostHints / network.wireless status / iwinfo
 * assoclist stations / luci.prism_topology wired / prism.traffic
 * per-MAC counters / thermal sensors / /proc/stat / /proc/meminfo /
 * [nf_conntrack_count, nf_conntrack_max]); a few already-normalised
 * variants are tolerated. Null sources render an explicit
 * "No data / No data source" state — nothing is invented: there is no
 * NAT-type verdict (only the factual Double NAT / CGNAT address class,
 * plus an external "Test NAT" link), client grouping is labelled as
 * inferred from hostname / MAC OUI brand data, per-client totals are
 * the current accounting period (never "today"), and the OpenClash
 * section shows connection counts by policy group / chain only — it
 * does not identify individual applications.
 *
 * Optional provider actions (getter-object provider or opts), backed
 * by rpcd luci.prism_dashboard:
 *   setClientBlock(mac, blocked) -> Promise   (block_set)
 *   getClientBlocks()            -> Promise   (block_list)
 *   setRemark(mac, note)         -> Promise   (remark_set)
 * A rejected setClientBlock rolls the switch back and toasts; when the
 * backend is absent the same failure path is taken, never a fake success.
 * gatewayLatency (gateway_latency reply) and the OpenClash node /
 * delay / connection distribution (openclash_status reply) likewise
 * only render when the backend supplies them.
 *
 * opts: { intervalMs = 5000 (0/false disables polling; provider is still
 *         called once on mount), natUrl, maxClients = 100, onError }
 * Strings go through window.Carbon.t when prism.js provided it.
 * No CDN, no LuCI dependency. Licensed under the Apache License 2.0.
 */
(function (window, document) {
	'use strict';

	var SVG_NS = 'http://www.w3.org/2000/svg';
	var NAT_URL = 'https://ai.koolcenter.com/nat/';

	function t(s) {
		var args = Array.prototype.slice.call(arguments, 1);
		var C = window.Carbon;
		if (C && typeof C.t === 'function') {
			try { return C.t.apply(C, [s].concat(args)); } catch (e) { /* fall through */ }
		}
		var i = 0;
		return String(s).replace(/%[sd]/g, function (m) {
			return i < args.length ? String(args[i++]) : m;
		});
	}

	/* ---------- tiny DOM helpers (data only ever via textContent) ---------- */

	function h(tag, attrs, children) {
		var el = document.createElement(tag);
		if (attrs) Object.keys(attrs).forEach(function (k) {
			var v = attrs[k];
			if (v == null || v === false) return;
			if (k === 'class') el.className = v;
			else if (k === 'text') el.textContent = v;
			else if (k === 'style') el.setAttribute('style', v);
			else el.setAttribute(k, v === true ? '' : String(v));
		});
		(children || []).forEach(function (c) {
			if (c == null || c === false) return;
			el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
		});
		return el;
	}

	function svgEl(tag, attrs) {
		var el = document.createElementNS(SVG_NS, tag);
		if (attrs) Object.keys(attrs).forEach(function (k) {
			if (attrs[k] != null) el.setAttribute(k, String(attrs[k]));
		});
		return el;
	}

	/* Catmull-Rom -> cubic Bezier smooth path through [x,y] points,
	 * so chart/sparkline curves match the effect image instead of
	 * straight segments between sparse samples. */
	function smoothPath(pts) {
		if (!pts.length) return '';
		if (pts.length < 3)
			return pts.map(function (p, i) {
				return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1);
			}).join(' ');
		var d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
		for (var i = 0; i < pts.length - 1; i++) {
			var p0 = pts[Math.max(0, i - 1)], p1 = pts[i],
				p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
			d += ' C' + (p1[0] + (p2[0] - p0[0]) / 6).toFixed(1) + ' ' +
				(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1) + ', ' +
				(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1) + ' ' +
				(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1) + ', ' +
				p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
		}
		return d;
	}

	var ICONS = {
		globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.9 5.7 3.9 9S14.5 18.4 12 21c-2.5-2.6-3.9-5.7-3.9-9S9.5 5.6 12 3z"/>',
		router: '<rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 17h.01M11 17h.01M12 14V9M8.5 5.5a5 5 0 0 1 7 0M5.6 2.8a9 9 0 0 1 12.8 0"/>',
		lan: '<rect x="9" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="15" width="6" height="6" rx="1.5"/><rect x="15" y="15" width="6" height="6" rx="1.5"/><path d="M12 9v3M6 15v-1.5A1.5 1.5 0 0 1 7.5 12h9A1.5 1.5 0 0 1 18 13.5V15"/>',
		shield: '<path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
		users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5M16 5.2a3.5 3.5 0 0 1 0 5.9M17.8 15.4c2 .6 3.3 2.2 3.7 4.6"/>',
		port: '<rect x="4" y="7" width="16" height="10" rx="2"/><path d="M8 7v3M12 7v3M16 7v3M8 20v-3M16 20v-3"/>',
		copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
		check: '<path d="M4 12.5l5 5L20 6.5"/>',
		search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/>',
		chart: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
		apps: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
		cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
		wifi: '<path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.8a10.5 10.5 0 0 1 13 0M8.6 16.4a6 6 0 0 1 6.8 0"/><circle cx="12" cy="19.6" r="1.1" fill="currentColor" stroke="none"/>',
		cable: '<path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5"/>',
		thermo: '<path d="M10 4a2 2 0 0 1 4 0v9.3a4.5 4.5 0 1 1-4 0z"/><circle cx="12" cy="17.5" r="1.6"/>',
		ban: '<circle cx="12" cy="12" r="9"/><path d="M5.5 5.5l13 13"/>',
		close: '<path d="M5 5l14 14M19 5L5 19"/>',
		sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
		phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18.5h2"/>',
		monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/>',
		gauge: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l3.5-4.5"/><circle cx="12" cy="16" r="1.3" fill="currentColor" stroke="none"/>',
		play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5l4.5-2.5z"/>',
		game: '<path d="M7 8h10a5 5 0 0 1 5 5v1a3.5 3.5 0 0 1-6.2 2.2L14.5 15h-5l-1.3 1.2A3.5 3.5 0 0 1 2 14v-1a5 5 0 0 1 5-5z"/><path d="M8 11v4M6 13h4M16.5 11.5h.01M18.5 14h.01"/>',
		chat: '<path d="M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>',
		/* standard USB trident: circle / arrow / square terminals */
		usb: '<path d="M12 22V6.5M12 17H7.5V9.5M12 13.5h4.7V9"/>' +
			'<path d="M12 2l2.8 4.5H9.2z" fill="currentColor" stroke="none"/>' +
			'<circle cx="7.5" cy="6.8" r="2.3" fill="currentColor" stroke="none"/>' +
			'<rect x="14.6" y="4.8" width="4.2" height="4.2" fill="currentColor" stroke="none"/>'
	};

	function icon(name, cls) {
		var span = h('span', { class: 'pd-icon ' + (cls || ''), 'aria-hidden': 'true' });
		span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>';
		return span;
	}

	/* replaceChildren() stringifies null; filter first. */
	function setChildren(el) {
		var kids = Array.prototype.slice.call(arguments, 1)
			.filter(function (c) { return c != null && c !== false; });
		el.replaceChildren.apply(el, kids);
	}

	/* Keyed list rendering: existing nodes are reused so hover transitions
	 * and focus survive the poll refresh. */
	function keyed(container, items, keyFn, createFn, updateFn) {
		var map = container._pdMap || (container._pdMap = Object.create(null));
		var seen = Object.create(null);
		items.forEach(function (item, idx) {
			var key = String(keyFn(item, idx));
			seen[key] = true;
			var node = map[key];
			if (!node) {
				node = createFn(item, idx);
				map[key] = node;
			}
			updateFn(node, item, idx);
			container.appendChild(node); /* moves into order */
		});
		Object.keys(map).forEach(function (key) {
			if (!seen[key]) {
				if (map[key].parentNode === container) container.removeChild(map[key]);
				delete map[key];
			}
		});
	}

	/* Skip DOM rebuilds when nothing visible changed (keeps hover alive). */
	function sigChanged(el, sig) {
		if (el._pdSig === sig) return false;
		el._pdSig = sig;
		return true;
	}

	/* ---------- formatting ---------- */

	function isNum(v) { return typeof v === 'number' && isFinite(v); }
	function num(v) {
		if (isNum(v)) return v;
		if (typeof v === 'string' && v.trim() !== '' && isFinite(+v)) return +v;
		return null;
	}
	function str(v) { return typeof v === 'string' && v.trim() !== '' ? v.trim() : null; }
	function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
	function arr(v) { return Array.isArray(v) ? v : []; }
	function own(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
	function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

	function fmtBytes(n, perSec) {
		if (!isNum(n) || n < 0) return '—';
		var units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
		var i = 0;
		while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
		var s = (i === 0 || n >= 100) ? String(Math.round(n))
			: n.toFixed(n >= 10 ? 1 : 2).replace(/\.?0+$/, '');
		return s + ' ' + units[i] + (perSec ? '/s' : '');
	}

	function fmtPair(a, b) {
		if (!isNum(a) || !isNum(b) || b <= 0) return '—';
		var units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
		var i = 0, total = b;
		while (total >= 1024 && i < units.length - 1) { total /= 1024; i++; }
		var used = a / Math.pow(1024, i);
		var s = used >= 100 || used === 0 ? String(Math.round(used))
			: used.toFixed(used >= 10 ? 1 : 2).replace(/\.?0+$/, '');
		var ts = total >= 100 ? String(Math.round(total)) : total.toFixed(1).replace(/\.0$/, '');
		return s + ' / ' + ts + ' ' + units[i];
	}

	function fmtNum(n) {
		if (!isNum(n)) return '—';
		try { return n.toLocaleString(); } catch (e) { return String(n); }
	}

	function fmtDuration(sec) {
		if (!isNum(sec) || sec < 0) return '—';
		sec = Math.floor(sec);
		var d = Math.floor(sec / 86400), hr = Math.floor(sec % 86400 / 3600),
			m = Math.floor(sec % 3600 / 60), s = sec % 60;
		if (d) return t('%dd %dh', d, hr);
		if (hr) return t('%dh %dm', hr, m);
		if (m) return t('%d min %d s', m, s);
		return t('%d s', s);
	}

	function fmtSpeed(speed) {
		/* network.device status: "2500F" / "1000H"; tolerate numbers/objects */
		var mbps = null, duplex = null;
		if (isNum(speed)) mbps = speed;
		else if (typeof speed === 'string') {
			var m = /^(\d+)([FH])?/i.exec(speed.trim());
			if (m) { mbps = +m[1]; duplex = m[2] ? m[2].toUpperCase() : null; }
		} else if (obj(speed)) {
			mbps = num(speed.mbps != null ? speed.mbps : speed.speed);
			duplex = str(speed.duplex);
		}
		if (!mbps || mbps <= 0) return null;
		var v = mbps >= 1000 ? (mbps / 1000).toString().replace(/\.0$/, '') + 'G' : mbps + 'M';
		if (duplex === 'F' || /full/i.test(duplex || '')) v += ' FD';
		else if (duplex === 'H' || /half/i.test(duplex || '')) v += ' HD';
		return v;
	}

	/* ---------- source normalisation ---------- */

	var WAN_PROTO = /^(pppoe|ppp|pppoa|pptp|l2tp|qmi|mbim|ncm|modemmanager|3g|wwan|dslite|map|464xlat)$/;
	var MAC_RE = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;

	function normMac(v) {
		var s = typeof v === 'string' ? v.trim().toLowerCase() : '';
		return MAC_RE.test(s) && s !== '00:00:00:00:00:00' ? s : null;
	}

	function parseIPv4(s) {
		var m = typeof s === 'string' ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s) : null;
		if (!m) return null;
		var out = [];
		for (var i = 1; i <= 4; i++) {
			if (+m[i] > 255) return null;
			out.push(+m[i]);
		}
		return out;
	}

	/* Factual address class only — never a NAT-type verdict. */
	function classifyNat(ip) {
		var o = parseIPv4(ip);
		if (!o) return null;
		if (o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168))
			return 'private';
		if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return 'shared';
		return 'public';
	}

	function normalizeInterfaces(raw) {
		var list = null;
		if (Array.isArray(raw)) list = raw;
		else if (obj(raw) && Array.isArray(raw.interface)) list = raw.interface;
		else if (obj(raw)) {
			list = Object.keys(raw).map(function (k) {
				var v = obj(raw[k]);
				return v ? Object.assign({ interface: k }, v) : null;
			}).filter(Boolean);
		}
		if (!list) return null;
		return list.filter(function (i) { return obj(i) && str(i.interface); });
	}

	function ifaceAddrs(i, key) {
		return arr(i && i[key]).map(function (a) {
			if (typeof a === 'string') return { address: a, mask: null };
			if (obj(a) && str(a.address)) return { address: a.address, mask: num(a.mask) };
			return null;
		}).filter(Boolean);
	}

	function defaultRoute(i, family) {
		var routes = arr(i && i.route).filter(function (r) {
			return obj(r) && (r.mask === 0 || r.mask === '0') &&
				(family === 6 ? r.target === '::' : r.target === '0.0.0.0');
		});
		routes.sort(function (a, b) { return (num(a.metric) || 0) - (num(b.metric) || 0); });
		return routes[0] || null;
	}

	function isWanIface(i) {
		return i.interface !== 'loopback' &&
			(/wan/i.test(i.interface) || WAN_PROTO.test(i.proto || '') || !!defaultRoute(i, 4));
	}

	function pickInterfaces(ifs) {
		if (!ifs) return { wan: null, wan6: null, lan: null, others: [], wans: [], wanLines: [] };
		var usable = ifs.filter(function (i) { return i.interface !== 'loopback'; });
		var wanRank = function (i) {
			return /^wan$/i.test(i.interface) ? 0 : /^wan6$/i.test(i.interface) ? 1
				: /wan/i.test(i.interface) ? 2 : WAN_PROTO.test(i.proto || '') ? 3 : 4;
		};
		var wans = usable.filter(isWanIface).sort(function (a, b) {
			var da = defaultRoute(a, 4) ? 0 : 1, db = defaultRoute(b, 4) ? 0 : 1;
			return da - db || (b.up ? 1 : 0) - (a.up ? 1 : 0) || wanRank(a) - wanRank(b);
		});
		var wan = wans.filter(function (i) { return !/^wan6$/i.test(i.interface); })[0] || wans[0] || null;
		var wan6 = usable.filter(function (i) {
			return i !== wan && (/^wan6$/i.test(i.interface) || i.proto === 'dhcpv6');
		})[0] || null;
		var lan = usable.filter(function (i) { return /^lan$/i.test(i.interface); })[0] ||
			usable.filter(function (i) {
				return i !== wan && i !== wan6 && i.up && ifaceAddrs(i, 'ipv4-address').length &&
					!defaultRoute(i, 4);
			})[0] || null;
		var others = usable.filter(function (i) {
			return i !== wan && i !== wan6 && i !== lan && i.up;
		});
		var wanLines = wans.filter(function (i) { return i !== wan6; });
		return { wan: wan, wan6: wan6, lan: lan, others: others, wans: wans, wanLines: wanLines };
	}

	function normalizeDevices(raw) {
		if (Array.isArray(raw)) {
			var map = Object.create(null);
			raw.forEach(function (d) {
				if (obj(d) && str(d.name)) map[d.name] = d;
			});
			return Object.keys(map).length ? map : null;
		}
		return obj(raw) && Object.keys(raw).length ? raw : null;
	}

	function devCounters(dev) {
		var s = dev && (obj(dev.statistics) || obj(dev.stats));
		if (!s) return null;
		var rx = num(s.rx_bytes), tx = num(s.tx_bytes);
		return rx != null && tx != null && rx >= 0 && tx >= 0 ? { rx: rx, tx: tx } : null;
	}

	var VIRTUAL_DEV = /^(lo|br-|bridge|tun|tap|wg|wireguard|ppp|pppoe|sit|ip6|gre|gretap|vti|vxlan|ifb|docker|veth|bond|dummy|nlmon|erspan|geneve|ipip|6in4|phy\d|wlan|ath|wl\d|ra\d|rai\d|rax\d|mld)/i;
	var PHYSICAL_NAME = /^(eth|lan|wan|pon|sfp|dsl|usb|enp|eno|ens|em)\d/i;

	function normalizePorts(devices, picks, usbDevices) {
		var usbDevs = Object.create(null);
		arr(usbDevices).forEach(function (d) {
			if (d && d.netDev) usbDevs[d.netDev] = true;
		});
		if (!devices) return null;
		var wanDevs = Object.create(null), lanMembers = Object.create(null);
		(picks.wans || []).forEach(function (i) {
			[i.device, i.l3_device].forEach(function (d) { if (str(d)) wanDevs[d] = true; });
		});
		if (picks.lan) {
			var bridge = devices[picks.lan.l3_device || picks.lan.device];
			arr(bridge && bridge['bridge-members']).forEach(function (m) {
				if (typeof m === 'string') lanMembers[m] = true;
			});
		}
		var ports = [];
		Object.keys(devices).forEach(function (name) {
			var d = obj(devices[name]);
			if (!d || name.indexOf('.') >= 0) return; /* VLAN sub-interfaces */
			var devtype = String(d.devtype || d.type || '').toLowerCase();
			var physical = devtype === 'ethernet' || devtype === 'dsa' ||
				(!devtype && PHYSICAL_NAME.test(name) && !VIRTUAL_DEV.test(name));
			if (!physical) return;
			var carrier = typeof d.carrier === 'boolean' ? d.carrier
				: typeof d.up === 'boolean' ? d.up : null;
			ports.push({
				name: name,
				role: wanDevs[name] ? 'WAN' : lanMembers[name] ? 'LAN' : null,
				carrier: carrier,
				speed: fmtSpeed(d.speed != null ? d.speed : (obj(d.link) && d.link.speed)),
				counters: devCounters(d),
				usb: !!usbDevs[name] || /^usb\d/i.test(name),
				mac: normMac(d.macaddr || d.mac)
			});
		});
		ports.sort(function (a, b) {
			return (a.role === 'WAN' ? 0 : 1) - (b.role === 'WAN' ? 0 : 1) ||
				a.name.localeCompare(b.name, undefined, { numeric: true });
		});
		return ports;
	}

	function cleanHostname(name, ip) {
		var s = str(name);
		if (!s || /^[-*?]+$/.test(s) || s === ip || parseIPv4(s)) return null;
		return s;
	}

	function normalizeClients(leases, hostHints) {
		if (leases == null && hostHints == null) return null;
		var byMac = Object.create(null), list = [];
		function entry(mac, ip) {
			var key = mac || (ip ? 'ip:' + ip : null);
			if (!key) return null;
			if (!byMac[key]) {
				byMac[key] = {
					key: key, mac: mac, name: null, ip: null, ip6: null,
					source: null, expires: null, duid: null
				};
				list.push(byMac[key]);
			}
			return byMac[key];
		}
		var leaseObj = obj(leases);
		var v4 = Array.isArray(leases) ? leases : arr(leaseObj && leaseObj.dhcp_leases);
		var v6 = arr(leaseObj && leaseObj.dhcp6_leases);
		v4.forEach(function (l) {
			if (!obj(l)) return;
			var mac = normMac(l.macaddr || l.mac);
			var ip = str(l.ipaddr || l.ip);
			var e = entry(mac, ip);
			if (!e) return;
			e.ip = ip || e.ip;
			e.name = cleanHostname(l.hostname || l.name, ip) || e.name;
			e.source = 'dhcp';
			e.expires = l.expires === false ? false : num(l.expires);
		});
		v6.forEach(function (l) {
			if (!obj(l)) return;
			var mac = normMac(l.macaddr || l.mac);
			var ip6 = str(l.ip6addr || l.ipaddr || l.ip);
			var e = entry(mac, ip6);
			if (!e) return;
			e.ip6 = ip6 || e.ip6;
			e.duid = str(l.duid) || e.duid;
			e.name = cleanHostname(l.hostname || l.name, ip6) || e.name;
			if (!e.source) e.source = 'dhcp6';
			if (e.expires == null) e.expires = l.expires === false ? false : num(l.expires);
		});
		var hints = obj(hostHints);
		if (hints) Object.keys(hints).forEach(function (k) {
			var hint = obj(hints[k]);
			if (!hint) return;
			var mac = normMac(k);
			var ips = arr(hint.ipaddrs || hint.ipv4 || hint.ipaddr || hint.ip)
				.filter(function (x) { return typeof x === 'string'; });
			var ip = ips.filter(function (x) { return parseIPv4(x); })[0] || null;
			var e = entry(mac, ip);
			if (!e) return;
			e.ip = e.ip || ip;
			e.ip6 = e.ip6 || ips.filter(function (x) { return x.indexOf(':') >= 0; })[0] || null;
			e.name = e.name || cleanHostname(hint.name || hint.hostname, ip);
			if (!e.source) e.source = 'hint';
		});
		list.sort(function (a, b) {
			var an = (a.name || '').toLowerCase(), bn = (b.name || '').toLowerCase();
			if (!!an !== !!bn) return an ? -1 : 1;
			return an.localeCompare(bn) ||
				String(a.ip || '').localeCompare(String(b.ip || ''), undefined, { numeric: true });
		});
		return list;
	}

	function parseCpuStat(raw) {
		if (obj(raw) && num(raw.total) != null && num(raw.idle) != null)
			return { idle: num(raw.idle), total: num(raw.total), cores: num(raw.cores) || 0 };
		if (typeof raw !== 'string') return null;
		var lines = raw.split('\n');
		var cpu = null, cores = 0;
		lines.forEach(function (line) {
			if (/^cpu\d+\s/.test(line)) cores++;
			else if (/^cpu\s/.test(line)) cpu = line;
		});
		if (!cpu) return null;
		var v = cpu.trim().split(/\s+/).slice(1).map(Number);
		if (v.length < 4 || v.some(function (x) { return !isFinite(x); })) return null;
		return {
			idle: (v[3] || 0) + (v[4] || 0),
			total: v.slice(0, 8).reduce(function (a, b) { return a + (b || 0); }, 0),
			cores: cores
		};
	}

	function parseMeminfo(raw, info) {
		var kb = Object.create(null);
		if (typeof raw === 'string') {
			raw.split('\n').forEach(function (line) {
				var m = /^(\w+):\s+(\d+)\s*kB/.exec(line);
				if (m) kb[m[1]] = +m[2] * 1024;
			});
		} else if (obj(raw)) {
			['MemTotal', 'MemFree', 'MemAvailable', 'Buffers', 'Cached', 'Shmem', 'SwapTotal', 'SwapFree']
				.forEach(function (k) {
					var v = num(raw[k]);
					if (v != null) kb[k] = v * 1024; /* /proc/meminfo units */
				});
			if (kb.MemTotal == null && num(raw.total) > 0) {
				/* already-normalised bytes */
				return {
					total: num(raw.total), free: num(raw.free) || 0,
					available: num(raw.available), buffered: num(raw.buffered) || 0,
					cached: num(raw.cached) || 0,
					swapTotal: num(raw.swapTotal), swapFree: num(raw.swapFree)
				};
			}
		}
		if (kb.MemTotal > 0) {
			return {
				total: kb.MemTotal, free: kb.MemFree || 0,
				available: kb.MemAvailable != null ? kb.MemAvailable : null,
				buffered: kb.Buffers || 0, cached: kb.Cached || 0,
				swapTotal: kb.SwapTotal != null ? kb.SwapTotal : null,
				swapFree: kb.SwapFree != null ? kb.SwapFree : null
			};
		}
		var m = obj(info) && obj(info.memory);
		if (!m || !(num(m.total) > 0)) return null;
		var swap = obj(info.swap);
		return {
			total: num(m.total), free: num(m.free) || 0,
			available: num(m.available), buffered: num(m.buffered) || 0,
			cached: num(m.cached) || 0,
			swapTotal: swap ? num(swap.total) : null,
			swapFree: swap ? num(swap.free) : null
		};
	}

	function parseConntrack(raw) {
		var count = null, max = null;
		if (Array.isArray(raw)) { count = num(raw[0]); max = num(raw[1]); }
		else if (obj(raw)) {
			count = num(raw.count != null ? raw.count : raw.current);
			max = num(raw.max != null ? raw.max : raw.limit);
		} else count = num(raw);
		if (count == null || count < 0) return null;
		return { count: Math.round(count), max: max > 0 ? Math.round(max) : null };
	}

	function parseLoad(info) {
		var load = obj(info) && arr(info.load).map(num).filter(function (x) { return x != null; });
		if (!load || !load.length) return null;
		/* system.info reports fixed point (x65536); tolerate plain floats */
		if (load.some(function (x) { return x > 512; }))
			load = load.map(function (x) { return x / 65536; });
		return load;
	}

	function normalizeOpenClash(raw) {
		if (raw == null || raw === false) return null;
		if (raw === true) return { present: true };
		var root = obj(raw);
		if (!root) return null;
		if (root.installed === false || root.present === false)
			return { installed: false };
		/* raw UCI: { values: { config: { enable, en_mode, proxy_mode, ... } } } */
		var section = root;
		var values = obj(root.values);
		if (values) {
			section = obj(values.config) || obj(values.openclash) || null;
			if (!section) {
				Object.keys(values).forEach(function (k) {
					var v = obj(values[k]);
					if (!section && v && (own(v, 'enable') || own(v, 'en_mode') || own(v, 'proxy_mode')))
						section = v;
				});
			}
			if (!section) return { present: true };
		}
		var truthy = function (v) { return v === true || v === 1 || v === '1' || v === 'true'; };
		var falsy = function (v) { return v === false || v === 0 || v === '0' || v === 'false'; };
		var out = { present: true };
		if (own(section, 'running')) out.running = truthy(section.running);
		else if (own(root, 'running')) out.running = truthy(root.running);
		var enable = own(section, 'enable') ? section.enable
			: own(section, 'enabled') ? section.enabled : root.enabled;
		if (truthy(enable)) out.enabled = true;
		else if (falsy(enable)) out.enabled = false;
		out.mode = str(section.proxy_mode || section.mode || root.proxy_mode || root.mode);
		out.enMode = str(section.en_mode || root.enMode || root.en_mode);
		out.node = str(section.node || section.server || section.current_node || root.node || root.server);
		out.version = str(section.core_version || section.version || root.version);
		if (root.available != null) out.available = !!root.available;
		var delay = num(section.delay != null ? section.delay
			: root.delay != null ? root.delay
			: root.delay_ms != null ? root.delay_ms : root.latency);
		if (delay != null && delay >= 0) out.delay = Math.round(delay);
		var rx = num(section.rx_bytes != null ? section.rx_bytes : root.rx_bytes != null ? root.rx_bytes : root.download_total);
		var tx = num(section.tx_bytes != null ? section.tx_bytes : root.tx_bytes != null ? root.tx_bytes : root.upload_total);
		if (rx != null && tx != null && rx >= 0 && tx >= 0) out.counters = { rx: rx, tx: tx };
		out.error = str(root.error);
		out.connectionsAvailable = !!root.connections_available;
		out.connectionCount = num(root.connections) >= 0
			? Math.round(num(root.connections)) : 0;
		/* An empty apps list only means "source present, zero apps"
		 * when the controller connection list was actually read;
		 * otherwise (disabled / unreachable / auth) it is no source,
		 * never a misleading "DPI 0 apps". Mock data carrying apps
		 * without the flag still counts. */
		out.apps = (root.connections_available ||
			(Array.isArray(root.apps) && root.apps.length))
			? normalizeApps(root.apps) : null;
		out.connections = normalizeClashConnections(
			section.connections != null && typeof section.connections === 'object'
				? section.connections : root);
		return out;
	}

	/* ---------- clients: grouping / access / traffic / blocks ---------- */

	/* Terminal groups for the topology leaves and the client filter.
	 * Classification is inference only: Carbon.identify() matches the
	 * hostname against brand rules, then the MAC OUI against the IEEE
	 * registry (brands.js). Randomised ("private") MACs defeat the OUI
	 * half, so every surface that shows a group also says "Inferred". */
	var APPLE_HOST = /iphone|ipad|macbook|imac|mac-?mini|mac-?pro|mac-?studio|apple|airpods|homepod/i;
	var XIAOMI_HOST = /xiaomi|redmi|zhimi|mijia|chuangmi|yeelink|roborock|dreame|viomi|mibox|mitv|poco|^mi[-_ ]|^mi\d/i;

	function groupLabel(key) {
		if (key === 'apple') return t('Apple ecosystem');
		if (key === 'xiaomi') return t('Xiaomi smart home');
		if (key === 'pc') return t('PC / other');
		return t('Online clients');
	}

	/* Topology leaves are generated from the brands actually present
	 * among active clients (Apple / Xiaomi / Samsung / OPPO / Huawei /
	 * …), so the leaf key is the client's real brand, not one of three
	 * fixed groups. Apple/Xiaomi keep their ecosystem labels; every
	 * other identified brand shows its own name; clients with no brand
	 * inference fall into the single "Other devices" leaf. */
	function clientBrandKey(c) {
		if (!c) return 'other';
		if (c.group === 'apple' || c.group === 'xiaomi') return c.group;
		if (c.brandKey && c.brand) return c.brandKey;
		if (c.brand) return 'brand:' + c.brand.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
		return 'other';
	}
	function brandLeafLabel(key, brand) {
		if (key === 'apple' || key === 'xiaomi') return groupLabel(key);
		if (key === 'other') return t('Other devices');
		return brand || key;
	}

	/* Mainstream phone brands by hostname, used until brands.js loads
	 * (its OUI/host rules then take over with real glyphs). Monogram +
	 * brand colour only; unknown devices keep the generic icon. */
	var BRAND_HOST = [
		['samsung', 'Samsung', 'S', '#1428A0', /samsung|galaxy|sm-[a-z0-9]/i],
		['oppo', 'OPPO', 'O', '#2D683D', /oppo|find x|reno|a\d{2,3}.*oppo/i],
		['vivo', 'vivo', 'v', '#415FFF', /vivo|iqoo/i],
		['huawei', 'Huawei', 'H', '#FF0000', /huawei|mate\s?\d|p\d{2}\s?pro/i],
		['honor', 'Honor', 'H', '#000000', /honor|magic\d/i],
		['oneplus', 'OnePlus', '1+', '#F5010C', /oneplus|一加/i],
		['realme', 'realme', 'r', '#FFC915', /realme/i],
		['google', 'Google', 'G', '#4285F4', /pixel|google/i],
		['sony', 'Sony', 'S', '#000000', /sony|xperia/i],
		['motorola', 'Motorola', 'M', '#5C92FA', /motorola|moto\s?[gx e]/i],
		['nokia', 'Nokia', 'N', '#124191', /nokia/i],
		['meizu', 'Meizu', 'M', '#FF4132', /meizu|魅族/i],
		['nothing', 'Nothing', 'N', '#000000', /nothing\s?phone/i]
	];
	function classifyClient(c) {
		var id = null, C = window.Carbon;
		if (C && typeof C.identify === 'function') {
			try { id = C.identify(c.name || '', c.mac || ''); } catch (e) { id = null; }
		}
		var key = id && str(id.key);
		var brand = id && obj(id.brand) && str(id.brand.n);
		var glyph = id && obj(id.brand) && (str(id.brand.p) || str(id.brand.m))
			? { p: str(id.brand.p), m: str(id.brand.m),
				bg: str(id.brand.bg), fg: str(id.brand.fg), inv: !!id.brand.inv }
			: null;
		if (!brand) {
			for (var bi = 0; bi < BRAND_HOST.length; bi++) {
				if (BRAND_HOST[bi][4].test(c.name || '')) {
					key = key || BRAND_HOST[bi][0];
					brand = BRAND_HOST[bi][1];
					glyph = { m: BRAND_HOST[bi][2], bg: BRAND_HOST[bi][3] };
					break;
				}
			}
		}
		var host = c.name || '';
		var group = null, basis = null;
		if (key === 'apple' || key === 'xiaomi') {
			group = key;
			basis = (key === 'apple' ? APPLE_HOST : XIAOMI_HOST).test(host) ? 'hostname' : 'oui';
		} else if (APPLE_HOST.test(host)) { group = 'apple'; basis = 'hostname'; }
		else if (XIAOMI_HOST.test(host)) { group = 'xiaomi'; basis = 'hostname'; }
		else group = 'pc';
		return {
			group: group, brand: brand, brandKey: key, glyph: glyph,
			type: id && str(id.type), priv: !!(id && id.priv), basis: basis
		};
	}

	function bandLabel(band, freq, channel) {
		var b = String(band || '').toLowerCase();
		if (b === '2g') return '2.4 GHz';
		if (b === '5g') return '5 GHz';
		if (b === '6g') return '6 GHz';
		if (b === '60g') return '60 GHz';
		var f = num(freq);
		if (f != null) {
			if (f >= 57000) return '60 GHz';
			if (f >= 5925) return '6 GHz';
			if (f >= 4900) return '5 GHz';
			if (f >= 2400) return '2.4 GHz';
		}
		var ch = num(channel);
		if (ch != null && ch > 0) return ch <= 14 ? '2.4 GHz' : '5 GHz';
		return null;
	}

	/* network.wireless status / luci-rpc getWirelessDevices → ifname map */
	function normalizeWireless(raw) {
		var root = obj(raw);
		if (!root) return null;
		var map = Object.create(null), any = false;
		Object.keys(root).forEach(function (radio) {
			var r = obj(root[radio]);
			if (!r) return;
			var cfg = obj(r.config) || {}, riw = obj(r.iwinfo);
			arr(r.interfaces).forEach(function (i) {
				if (!obj(i)) return;
				var ic = obj(i.config) || {}, iw = obj(i.iwinfo);
				var ifname = str(i.ifname) || (iw && str(iw.ifname));
				if (!ifname) return;
				any = true;
				map[ifname] = {
					ssid: str(ic.ssid) || (iw && str(iw.ssid)),
					band: bandLabel(cfg.band, (iw || riw || {}).frequency,
						cfg.channel !== 'auto' ? cfg.channel : (iw || riw || {}).channel),
					on: r.up !== false && !ic.disabled
				};
			});
		});
		return any ? map : null;
	}

	/* iwinfo assoclist stations → mac map (null = unknown, {} = none) */
	function normalizeStations(raw) {
		var list = Array.isArray(raw) ? raw
			: obj(raw) && Array.isArray(raw.results) ? raw.results : null;
		if (!list) return null;
		var map = Object.create(null);
		list.forEach(function (st) {
			if (!obj(st)) return;
			var mac = normMac(st.mac || st.macaddr);
			if (!mac) return;
			map[mac] = {
				ifname: str(st.ifname || st.device),
				signal: num(st.signal),
				rxRate: obj(st.rx) ? num(st.rx.rate) : num(st.rx_rate),
				txRate: obj(st.tx) ? num(st.tx.rate) : num(st.tx_rate)
			};
		});
		return map;
	}

	var WIRELESS_DEV = /^(phy\d|wlan|ath\d|wl\d|ra\d|rai\d|rax\d|mld)/i;

	/* luci.prism_topology wired → mac → { port, seen } (FDB) */
	function normalizeWired(raw) {
		var list = Array.isArray(raw) ? raw
			: obj(raw) && Array.isArray(raw.hosts) ? raw.hosts : null;
		if (!list) return null;
		var map = Object.create(null);
		list.forEach(function (host) {
			if (!obj(host)) return;
			var mac = normMac(host.mac || host.macaddr);
			var port = str(host.port);
			if (!mac || !port || WIRELESS_DEV.test(port)) return;
			if (!map[mac]) map[mac] = { port: port, seen: num(host.seen) };
		});
		return map;
	}

	/* /proc/net/arp text (or [{ip,mac,dev,complete}]) → mac → neighbour.
	 * A complete ARP entry proves the device answered recently and
	 * arrived over the LAN side; it does not prove wired access,
	 * because a downstream AP (e.g. a Xiaomi router in AP mode
	 * behind a wireless-less soft router) delivers its Wi-Fi
	 * clients over the LAN ports exactly like FDB entries.
	 * Docker bridges are recognised by device name. */
	var DOCKER_DEV = /^(docker\d*|veth[0-9a-f]+|br-[0-9a-f]{12})$/i;
	function normalizeNeighbors(raw) {
		var map = Object.create(null), any = false;
		if (typeof raw === 'string') {
			raw.split('\n').slice(1).forEach(function (line) {
				var f = line.trim().split(/\s+/);
				if (f.length < 6) return;
				var mac = normMac(f[3]);
				if (!mac || mac === '00:00:00:00:00:00') return;
				map[mac] = { ip: f[0], dev: f[5], complete: f[2] === '0x2' };
				any = true;
			});
		} else if (Array.isArray(raw)) {
			raw.forEach(function (n) {
				if (!obj(n)) return;
				var mac = normMac(n.mac || n.macaddr);
				if (!mac) return;
				map[mac] = { ip: str(n.ip), dev: str(n.dev || n.device),
					complete: n.complete !== false };
				any = true;
			});
		} else return null;
		return any ? map : {};
	}

	/* Downstream AP station reports (luci.prism_dashboard
	 * ap_stations): a soft router with no Wi-Fi of its own cannot see
	 * the clients behind a downstream AP, so the AP reports its
	 * associated stations (docs/ap-report.md). Returns null when no
	 * fresh report exists; otherwise { stations: mac -> { ssid,
	 * band, signal, ap }, aps: [{ name, age, count }] }. A fresh
	 * report is treated as the complete Wi-Fi list for its APs, so
	 * LAN-side clients absent from it are wired. */
	function normalizeApStations(raw) {
		var root = obj(raw);
		if (!root || !Array.isArray(root.aps)) return null;
		var stations = Object.create(null), aps = [];
		root.aps.forEach(function (ap) {
			if (!obj(ap)) return;
			var age = num(ap.age);
			if (age != null && (age < 0 || age > 180)) return;
			var name = str(ap.name) || 'AP';
			var count = 0;
			arr(ap.stations).forEach(function (st) {
				if (!obj(st)) return;
				var mac = normMac(st.mac);
				if (!mac || stations[mac]) return;
				stations[mac] = {
					ssid: str(st.ssid),
					band: bandLabel(st.band),
					signal: num(st.signal),
					ap: name
				};
				count++;
			});
			aps.push({ name: name, age: age, count: count });
		});
		return aps.length ? { stations: stations, aps: aps } : null;
	}
	function hasApReport(model) {
		return !!(model.apStations && model.apStations.aps.length);
	}

	function hasEnabledAp(model) {
		if (!model.wireless) return false;
		return Object.keys(model.wireless).some(function (k) {
			return model.wireless[k] && model.wireless[k].on;
		});
	}

	function accessFor(c, model) {
		var st = c.mac && model.stations ? model.stations[c.mac] : null;
		if (st) {
			var ap = st.ifname && model.wireless ? model.wireless[st.ifname] : null;
			return {
				kind: 'wifi',
				label: t('Wi-Fi') + (ap && ap.band ? ' \u00b7 ' + ap.band : ''),
				sub: [ap && ap.ssid, st.signal != null && st.signal < 0 ? st.signal + ' dBm' : null]
					.filter(Boolean).join(' \u00b7 ')
			};
		}
		var reported = c.mac && model.apStations
			? model.apStations.stations[c.mac] : null;
		if (reported) {
			return {
				kind: 'wifi',
				label: t('Wi-Fi') + (reported.band ? ' \u00b7 ' + reported.band : ''),
				sub: [reported.ssid,
					reported.signal != null && reported.signal < 0
						? reported.signal + ' dBm' : null,
					reported.ap].filter(Boolean).join(' \u00b7 '),
				confirmed: true
			};
		}
		var wired = c.mac && model.wired ? model.wired[c.mac] : null;
		var nb = c.mac && model.neighbors ? model.neighbors[c.mac] : null;
		var lanSide = wired ? wired.port
			: (nb && nb.complete ? (nb.dev || '') : null);
		if (lanSide != null) {
			/* With an enabled AP of our own, a non-associated client
			 * in the bridge FDB on a wired port arrived wired (a bare
			 * ARP entry proves no such thing). With a fresh downstream
			 * AP report the Wi-Fi list is known, so a LAN-side client
			 * absent from it is wired even on ARP evidence alone.
			 * Without either (soft router + downstream AP), wired and
			 * downstream-AP Wi-Fi are indistinguishable from here:
			 * say so instead of labelling every client wired. */
			if (hasApReport(model)) {
				return { kind: 'wired', label: t('Wired'),
					sub: lanSide, port: lanSide || null, confirmed: true };
			}
			if (hasEnabledAp(model)) {
				if (wired)
					return { kind: 'wired', label: t('Wired'),
						sub: lanSide, port: lanSide || null, confirmed: true };
			} else {
				return { kind: 'unknown', label: t('Unknown / via AP'),
					sub: [lanSide, t('wired or downstream AP')]
						.filter(Boolean).join(' \u00b7 '),
					port: lanSide || null, confirmed: true };
			}
		}
		return { kind: 'unknown', label: t('Unknown'), sub: '' };
	}

	/* Active = seen on the wire recently: associated station, FDB entry,
	 * complete ARP neighbour, or (added by the caller) live conntrack
	 * counters / a non-zero sampled rate. A bare DHCP lease or host hint
	 * is not activity. */
	function clientActive(c, model) {
		if (!c.mac) return false;
		if (model.stations && model.stations[c.mac]) return true;
		if (model.apStations && model.apStations.stations[c.mac]) return true;
		var wired = model.wired && model.wired[c.mac];
		if (wired && (wired.seen == null || wired.seen <= 900)) return true;
		var nb = model.neighbors && model.neighbors[c.mac];
		return !!(nb && nb.complete);
	}

	/* Only LAN clients belong in the list: Docker bridges/containers and
	 * other non-LAN subnets (172.17-172.20 & friends, seen via host
	 * hints) are filtered out. A client with confirmed Wi-Fi/FDB access
	 * stays even with a static address outside the LAN subnet. */
	function ipv4Int(ip) {
		var o = parseIPv4(ip);
		return o ? ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0 : null;
	}
	function lanSubnets(lan) {
		return lan ? ifaceAddrs(lan, 'ipv4-address').map(function (a) {
			var ip = ipv4Int(a.address), mask = num(a.mask);
			return ip != null && mask != null && mask >= 0 && mask <= 32
				? { base: ip, mask: mask } : null;
		}).filter(Boolean) : [];
	}
	function inSubnets(ip, subnets) {
		var v = ipv4Int(ip);
		if (v == null) return false;
		return subnets.some(function (sn) {
			var shift = 32 - sn.mask;
			return shift >= 32 || (v >>> shift) === (sn.base >>> shift);
		});
	}
	function isLanClient(c, model, subnets) {
		if (c.mac && /^02:42:/.test(c.mac)) return false; /* Docker container MAC */
		var nb = c.mac && model.neighbors ? model.neighbors[c.mac] : null;
		if (nb && nb.dev && DOCKER_DEV.test(nb.dev)) return false;
		if (c.access && (c.access.kind !== 'unknown' || c.access.confirmed)) return true;
		if (!subnets.length) return true;
		if (c.ip) return inSubnets(c.ip, subnets);
		return true; /* IPv6-only / addressless: cannot judge, keep */
	}

	/* prism.traffic sample { source, interval, columns, data, sampledAt }.
	 * rx_bytes is the download direction, tx_bytes upload — the same
	 * convention as Carbon.DeviceRates in prism.js. Totals are whatever
	 * the collector has accumulated for its current period. */
	function normalizeDeviceTraffic(raw) {
		var root = obj(raw);
		if (!root) return null;
		var counters = Object.create(null), any = false;
		if (Array.isArray(root.columns) && Array.isArray(root.data)) {
			var mi = root.columns.indexOf('mac');
			var ri = root.columns.indexOf('rx_bytes');
			var ti = root.columns.indexOf('tx_bytes');
			var ii = root.columns.indexOf('identity');
			if (mi < 0 || ri < 0 || ti < 0) return null;
			root.data.forEach(function (row) {
				if (!Array.isArray(row)) return;
				var mac = normMac(row[mi]);
				var down = num(row[ri]), up = num(row[ti]);
				if (!mac || down == null || up == null || down < 0 || up < 0) return;
				var prev = counters[mac];
				counters[mac] = {
					down: (prev ? prev.down : 0) + down,
					up: (prev ? prev.up : 0) + up,
					identity: ii >= 0 ? String(row[ii]) : null
				};
				any = true;
			});
		} else if (obj(root.clients) || obj(root.counters)) {
			var src = obj(root.clients) || obj(root.counters);
			Object.keys(src).forEach(function (k) {
				var mac = normMac(k), v = obj(src[k]);
				if (!mac || !v) return;
				var down = num(v.rx_bytes != null ? v.rx_bytes : v.down);
				var up = num(v.tx_bytes != null ? v.tx_bytes : v.up);
				if (down == null || up == null || down < 0 || up < 0) return;
				counters[mac] = { down: down, up: up, identity: null };
				any = true;
			});
		} else return null;
		return {
			source: str(root.source) || 'collector',
			interval: num(root.interval) > 0 ? num(root.interval) : null,
			sampledAt: num(root.sampledAt) || null,
			counters: counters, empty: !any
		};
	}

	/* block_list: { blocked: [mac, …], count } — also tolerates
	 * { blocks: {mac: bool} } | { mac: bool } | [{ mac, blocked }] */
	function normalizeClientBlocks(raw) {
		if (obj(raw) && Array.isArray(raw.blocked)) {
			var blockedMap = Object.create(null);
			raw.blocked.forEach(function (entry) {
				var mac = normMac(entry);
				if (mac) blockedMap[mac] = true;
			});
			return blockedMap;
		}
		var list = Array.isArray(raw) ? raw
			: obj(raw) && Array.isArray(raw.clients) ? raw.clients
			: obj(raw) && Array.isArray(raw.blocks) ? raw.blocks : null;
		var map = Object.create(null), any = false;
		if (list) {
			list.forEach(function (entry) {
				if (!obj(entry)) return;
				var mac = normMac(entry.mac || entry.macaddr);
				if (!mac) return;
				map[mac] = entry.blocked === true || entry.blocked === 1 || entry.blocked === '1';
				any = true;
			});
			return any ? map : {};
		}
		var root = obj(raw) && (obj(raw.blocks) || obj(raw.clients) || raw);
		if (!root) return null;
		Object.keys(root).forEach(function (k) {
			var mac = normMac(k);
			if (!mac) return;
			var v = root[k];
			map[mac] = v === true || v === 1 || v === '1' ||
				(obj(v) && (v.blocked === true || v.blocked === 1));
			any = true;
		});
		return any ? map : {};
	}

	function normalizeTemperatures(raw) {
		var list = Array.isArray(raw) ? raw
			: obj(raw) && Array.isArray(raw.sensors) ? raw.sensors : null;
		if (!list) return null;
		var out = [];
		list.forEach(function (s) {
			if (!obj(s)) return;
			var v = num(s.value != null ? s.value : s.temp != null ? s.temp : s.celsius);
			if (v == null) return;
			/* menu-prism reports millidegrees; tolerate plain °C */
			var celsius = Math.abs(v) > 200 ? v / 1000 : v;
			if (celsius < -40 || celsius > 200) return;
			out.push({ name: str(s.name) || '', celsius: celsius, value: Math.round(celsius * 1000) });
		});
		out.sort(function (a, b) { return b.celsius - a.celsius; });
		return out.length ? out : null;
	}

	/* Backend-measured router → gateway latency. Never estimated in the
	 * browser: absent data renders as "No data source". */
	function normalizeGatewayLatency(raw) {
		var ms = num(raw);
		var loss = null, target = null;
		if (obj(raw)) {
			if (raw.available === false) return null;
			ms = num(raw.latency_ms != null ? raw.latency_ms
				: raw.ms != null ? raw.ms : raw.latency != null ? raw.latency : raw.rtt);
			loss = num(raw.loss);
			var samples = num(raw.samples), received = num(raw.received);
			if (loss == null && samples > 0 && received != null)
				loss = Math.round((samples - received) / samples * 100);
			target = str(raw.target || raw.gateway);
		}
		if (ms == null || ms < 0 || ms > 10000) return null;
		return { ms: Math.round(ms * 10) / 10, loss: loss, target: target };
	}

	/* OpenClash connection distribution: counts by policy group / chain.
	 * This is connection bookkeeping from the core, not a judgement
	 * about which application produced the traffic. Shapes tolerated:
	 * { total, groups: [{ name, count, download, upload }] },
	 * { chains: { name: count } }, [{ name|chain|group, count|connections }] */
	function normalizeClashConnections(raw) {
		/* backend openclash_status shape: { connections: total,
		 * connections_available, outbounds: [{name,count}],
		 * rules: [{rule,count}], domains: [{host,count}] } */
		if (obj(raw) && (Array.isArray(raw.outbounds) || Array.isArray(raw.rules) ||
			Array.isArray(raw.domains))) {
			var dist = function (list, key) {
				return arr(list).map(function (g) {
					return obj(g) && str(g[key]) && num(g.count) >= 0
						? { name: str(g[key]), count: Math.round(num(g.count)) } : null;
				}).filter(Boolean).sort(function (a, b) { return b.count - a.count; })
					.slice(0, 8);
			};
			var outbounds = dist(raw.outbounds, 'name');
			var rules = dist(raw.rules, 'rule');
			var domains = dist(raw.domains, 'host');
			if (!raw.connections_available && !outbounds.length &&
				!rules.length && !domains.length) return null;
			var totalCount = num(raw.connections);
			return {
				total: totalCount >= 0 ? Math.round(totalCount)
					: outbounds.reduce(function (a, g) { return a + g.count; }, 0),
				groups: outbounds, rules: rules, domains: domains
			};
		}
		var groups = [];
		var push = function (name, count, down, up) {
			name = str(name);
			count = num(count);
			if (!name || count == null || count < 0) return;
			groups.push({
				name: name, count: Math.round(count),
				down: num(down) >= 0 ? num(down) : null,
				up: num(up) >= 0 ? num(up) : null
			});
		};
		var list = Array.isArray(raw) ? raw
			: obj(raw) && Array.isArray(raw.groups) ? raw.groups
			: obj(raw) && Array.isArray(raw.chains) ? raw.chains : null;
		if (list) list.forEach(function (g) {
			if (!obj(g)) return;
			push(g.name || g.chain || g.group,
				g.count != null ? g.count : g.connections,
				g.download != null ? g.download : g.down,
				g.upload != null ? g.upload : g.up);
		});
		else if (obj(raw) && (obj(raw.chains) || obj(raw.groups))) {
			var map = obj(raw.chains) || obj(raw.groups);
			Object.keys(map).forEach(function (k) {
				var v = map[k];
				if (obj(v)) push(k, v.count != null ? v.count : v.connections, v.download, v.upload);
				else push(k, v);
			});
		} else return null;
		if (!groups.length) return null;
		groups.sort(function (a, b) { return b.count - a.count; });
		var total = obj(raw) ? num(raw.total) : null;
		if (total == null || total < 0)
			total = groups.reduce(function (a, g) { return a + g.count; }, 0);
		return { total: Math.round(total), groups: groups.slice(0, 8) };
	}

	/* remark_list: { remarks: { mac: note }, count } */
	/* Application traffic (DPI substitute): per-host aggregates from the
	 * OpenClash controller's connection list, aggregated on the router.
	 * Without OpenClash (or a real DPI engine such as ndpi/netifyd, which
	 * this theme does not bundle) there is no honest source and the card
	 * says so instead of inventing applications. Category is a keyword
	 * heuristic over the host name and is labelled as inferred. */
	function appCategoryLabel(key) {
		if (key === 'media') return t('Streaming media');
		if (key === 'game') return t('Games / downloads');
		if (key === 'social') return t('Social / cloud');
		return t('Other');
	}

	/* Known applications: hosts are aggregated into the app they belong
	 * to (YouTube + googlevideo + ytimg, WeChat's weixin/wx hosts, …)
	 * and shown with the app name and a real brand glyph icon (monogram fallback),
	 * never as a bare domain. Order matters: specific rules first
	 * (Tencent Video / WeChat before generic QQ, YouTube before
	 * Google). Only recognised applications become tiles: IP-only
	 * connections, unknown hosts and system / CDN / advertising
	 * infrastructure (Windows Update, Edge components, gvt2, …)
	 * are filtered out instead of standing in as fake apps.
	 * [key, name, category, colour, monogram, host, fg?] — fg is the
	 * glyph/monogram colour for light brand backgrounds (Snapchat…). */
	var APP_RULES = [
		['youtube', 'YouTube', 'media', '#ff0033', '\u25b6', /(^|\.)(youtube\.com|youtube-nocookie\.com|googlevideo\.com|ytimg\.com|youtu\.be)$/],
		['netflix', 'Netflix', 'media', '#e50914', 'N', /(^|\.)(netflix\.com|nflxvideo\.net|nflximg\.net|nflxext\.com|nflxso\.net)$/],
		['appletv', 'Apple TV+', 'media', '#000000', '', /(^|\.)(tv\.apple\.com|appletv\.apple\.com)$/],
		['applemusic', 'Apple Music', 'media', '#fa2d48', '', /(^|\.)music\.apple\.com$/],
		['max', 'Max', 'media', '#002be7', 'M', /(^|\.)(max\.com|hbomax\.com|hbo\.com)$/],
		['paramountplus', 'Paramount+', 'media', '#0064ff', 'P+', /(^|\.)(paramountplus\.com|paramount\.com)$/],
		['crunchyroll', 'Crunchyroll', 'media', '#f47521', 'C', /(^|\.)(crunchyroll\.com|vrv\.co)$/],
		['hulu', 'Hulu', 'media', '#0b7a55', 'H', /(^|\.)(hulu\.com|huluim\.com)$/],
		['disneyplus', 'Disney+', 'media', '#113ccf', 'D+', /(^|\.)(disneyplus\.com|disney-plus\.net|dssott\.com)$/],
		['primevideo', 'Prime Video', 'media', '#00a8e1', 'PV', /(^|\.)(primevideo\.com|aiv-cdn\.net|pv-cdn\.net)$/],
		['peacock', 'Peacock', 'media', '#000000', 'P', /(^|\.)peacocktv\.com$/],
		['vimeo', 'Vimeo', 'media', '#1ab7ea', 'V', /(^|\.)(vimeo\.com|vimeocdn\.com)$/],
		['soundcloud', 'SoundCloud', 'media', '#ff5500', 'S', /(^|\.)(soundcloud\.com|sndcdn\.com)$/],
		['telustvplus', 'Telus TV+', 'media', '#4b286d', 'T', /(^|\.)telustvplus\.com$/],
		['bilibili', '\u54d4\u54e9\u54d4\u54e9', 'media', '#00a1d6', '\u54d4', /(^|\.)(bilibili\.com|bilivideo\.com|hdslb\.com|biliapi\.net)$/],
		['douyin', '\u6296\u97f3', 'media', '#161823', '\u6296', /(^|\.)(douyin\.com|douyinvod\.com|douyinpic\.com|snssdk\.com)$/],
		['tiktok', 'TikTok', 'media', '#161823', 'T', /(^|\.)(tiktok\.com|tiktokcdn\.com|tiktokv\.com|musical\.ly)$/],
		['iqiyi', '\u7231\u5947\u827a', 'media', '#00be06', '\u7231', /(^|\.)(iqiyi\.com|qiyi\.com|qiyipic\.com)$/],
		['youku', '\u4f18\u9177', 'media', '#00a0e9', '\u4f18', /(^|\.)(youku\.com|ykimg\.com)$/],
		['tencentvideo', '\u817e\u8baf\u89c6\u9891', 'media', '#ff7a00', '\u817e', /(^|\.)(v\.qq\.com|tencentvideo\.com|video\.qq\.com)$/],
		['spotify', 'Spotify', 'media', '#1db954', 'S', /(^|\.)(spotify\.com|scdn\.co|spotifycdn\.com)$/],
		['neteasemusic', '\u7f51\u6613\u4e91\u97f3\u4e50', 'media', '#d33a31', '\u4e91', /(^|\.)(music\.163\.com|music\.126\.net|netease\.com)$/],
		['twitch', 'Twitch', 'media', '#9146ff', 'T', /(^|\.)(twitch\.tv|ttvnw\.net|jtvnw\.net)$/],
		['huya', '\u864e\u7259', 'media', '#ff8c00', '\u864e', /(^|\.)(huya\.com|msstatic\.com)$/],
		['douyu', '\u6597\u9c7c', 'media', '#ff5d23', '\u6597', /(^|\.)(douyu\.com|douyucdn\.cn)$/],
		['kuaishou', '\u5feb\u624b', 'media', '#ff4906', '\u5feb', /(^|\.)(kuaishou\.com|kwimgs\.com|gifshow\.com)$/],
		['qqmusic', 'QQ\u97f3\u4e50', 'media', '#31c27c', 'Q', /(^|\.)(y\.qq\.com|qqmusic\.qq\.com|stream\.qqmusic\.qq\.com)$/],
		['kugou', '\u9177\u72d7\u97f3\u4e50', 'media', '#2ca2f9', '\u9177', /(^|\.)kugou\.com$/],
		['kuwo', '\u9177\u6211\u97f3\u4e50', 'media', '#f5a623', '\u9177', /(^|\.)kuwo\.cn$/],
		['plex', 'Plex', 'media', '#e5a00d', 'P', /(^|\.)(plex\.tv|plex\.direct)$/],
		['jellyfin', 'Jellyfin', 'media', '#00a4dc', 'J', /(^|\.)jellyfin\.org$/],
		['emby', 'Emby', 'media', '#52b54b', 'E', /(^|\.)emby\.media$/],
		['kodi', 'Kodi', 'media', '#17b2e7', 'K', /(^|\.)kodi\.tv$/],
		['obs', 'OBS Studio', 'media', '#302e31', 'O', /(^|\.)obsproject\.com$/],
		['steam', 'Steam', 'game', '#1b2838', 'S', /(^|\.)(steampowered\.com|steamcontent\.com|steamstatic\.com|steamcommunity\.com|steamcdn-a\.akamaihd\.net|steamserver\.net|steamusercontent\.com)$/],
		['fortnite', 'Fortnite', 'game', '#9d4dff', 'F', /(^|\.)fortnite\.com$/],
		['epic', 'Epic Games', 'game', '#2f2f2f', 'E', /(^|\.)(epicgames\.com|unrealengine\.com)$/],
		['blizzard', 'Battle.net', 'game', '#00aeff', 'B', /(^|\.)(battle\.net|blizzard\.com|blzstatic\.com)$/],
		['valorant', 'VALORANT', 'game', '#ff4655', 'V', /(^|\.)(valorant\.com|playvalorant\.com)$/],
		['riot', 'Riot Games', 'game', '#d32936', 'R', /(^|\.)(riotgames\.com|leagueoflegends\.com)$/],
		['dota2', 'Dota 2', 'game', '#b71c1c', 'D', /(^|\.)dota2\.com$/],
		['playstation', 'PlayStation', 'game', '#0070d1', 'PS', /(^|\.)(playstation\.com|playstation\.net|sonyentertainmentnetwork\.com|playstationnetwork\.com)$/],
		['xbox', 'Xbox', 'game', '#107c10', 'X', /(^|\.)(xbox\.com|xboxlive\.com|xboxservices\.com)$/],
		['nintendo', 'Nintendo', 'game', '#e60012', 'N', /(^|\.)(nintendo\.com|nintendo\.net|nintendo\.co\.jp|nintendowifi\.net)$/],
		['roblox', 'Roblox', 'game', '#393b3d', 'R', /(^|\.)(roblox\.com|rbxcdn\.com)$/],
		['minecraft', 'Minecraft', 'game', '#5b8731', 'M', /(^|\.)(minecraft\.net|mojang\.com|minecraftservices\.com)$/],
		['ea', 'EA', 'game', '#ff4747', 'EA', /(^|\.)(ea\.com|origin\.com|easports\.com)$/],
		['ubisoft', 'Ubisoft', 'game', '#1d1d1d', 'U', /(^|\.)(ubisoft\.com|ubi\.com|ubisoftconnect\.com)$/],
		['gog', 'GOG.com', 'game', '#86328a', 'G', /(^|\.)(gog\.com|gog-statics\.com)$/],
		['mihoyo', '\u7c73\u54c8\u6e38', 'game', '#4ea4dc', '\u7c73', /(^|\.)(mihoyo\.com|hoyoverse\.com|hoyolab\.com|yuanshen\.com)$/],
		['qbittorrent', 'qBittorrent', 'game', '#2f67ba', 'q', /(^|\.)qbittorrent\.org$/],
		['transmission', 'Transmission', 'game', '#d70008', 'T', /(^|\.)transmissionbt\.com$/],
		['xunlei', '\u8fc5\u96f7', 'game', '#1a9fff', '\u8fc5', /(^|\.)(xunlei\.com|sandai\.net)$/],
		['baidunetdisk', '\u767e\u5ea6\u7f51\u76d8', 'game', '#06a7ff', '\u7f51', /(^|\.)pan\.baidu\.com$/],
		['aliyundrive', '\u963f\u91cc\u4e91\u76d8', 'game', '#637dff', '\u963f', /(^|\.)(aliyundrive\.com|alipan\.com)$/],
		['115', '115\u7f51\u76d8', 'game', '#2b7de9', '115', /(^|\.)115\.com$/],
		['wechat', '\u5fae\u4fe1', 'social', '#07c160', '\u5fae', /(^|\.)(weixin\.qq\.com|wechat\.com|servicewechat\.com|wx\.qq\.com|weixin\.com|wx\.qlogo\.cn|mmbiz\.qpic\.cn)$/],
		['qq', 'QQ', 'social', '#12b7f5', 'Q', /(^|\.)(qq\.com|qpic\.cn|gtimg\.cn|tencent\.com|myqcloud\.com|qlogo\.cn|idqqimg\.com)$/],
		['telegram', 'Telegram', 'social', '#229ed9', '\u2708', /(^|\.)(telegram\.org|telegram\.me|t\.me|cdn-telegram\.org|telesco\.pe)$/],
		['whatsapp', 'WhatsApp', 'social', '#25d366', 'W', /(^|\.)(whatsapp\.com|whatsapp\.net)$/],
		['messenger', 'Messenger', 'social', '#00b2ff', 'M', /(^|\.)messenger\.com$/],
		['facebook', 'Facebook', 'social', '#1877f2', 'f', /(^|\.)(facebook\.com|fbcdn\.net|meta\.com|fb\.com)$/],
		['instagram', 'Instagram', 'social', '#e1306c', 'IG', /(^|\.)(instagram\.com|cdninstagram\.com)$/],
		['threads', 'Threads', 'social', '#000000', '@', /(^|\.)(threads\.net|threads\.com)$/],
		['twitter', 'X / Twitter', 'social', '#000000', 'X', /(^|\.)(twitter\.com|x\.com|twimg\.com|t\.co)$/],
		['weibo', '\u5fae\u535a', 'social', '#e6162d', '\u5fae', /(^|\.)(weibo\.com|weibo\.cn|sinaimg\.cn)$/],
		['zhihu', '\u77e5\u4e4e', 'social', '#0084ff', '\u77e5', /(^|\.)(zhihu\.com|zhimg\.com)$/],
		['xiaohongshu', '\u5c0f\u7ea2\u4e66', 'social', '#ff2442', '\u5c0f', /(^|\.)(xiaohongshu\.com|xhscdn\.com|rednote\.com)$/],
		['reddit', 'Reddit', 'social', '#ff4500', 'R', /(^|\.)(reddit\.com|redd\.it|redditmedia\.com|redditstatic\.com)$/],
		['pinterest', 'Pinterest', 'social', '#bd081c', 'P', /(^|\.)(pinterest\.com|pinimg\.com)$/],
		['linkedin', 'LinkedIn', 'social', '#0a66c2', 'in', /(^|\.)(linkedin\.com|licdn\.com)$/],
		['snapchat', 'Snapchat', 'social', '#fffc00', 'S', /(^|\.)(snapchat\.com|sc-cdn\.net)$/, '#000000'],
		['line', 'LINE', 'social', '#06c755', 'L', /(^|\.)(line\.me|line-apps\.com)$/],
		['signal', 'Signal', 'social', '#3a76f0', 'S', /(^|\.)signal\.org$/],
		['skype', 'Skype', 'social', '#00aff0', 'S', /(^|\.)(skype\.com|skypeassets\.com)$/],
		['kakaotalk', 'KakaoTalk', 'social', '#ffcd00', 'K', /(^|\.)(kakao\.com|kakaocdn\.net)$/, '#3c1e1e'],
		['viber', 'Viber', 'social', '#7360f2', 'V', /(^|\.)viber\.com$/],
		['mastodon', 'Mastodon', 'social', '#6364ff', 'M', /(^|\.)(mastodon\.social|mastodon\.online)$/],
		['bluesky', 'Bluesky', 'social', '#0285ff', 'B', /(^|\.)(bsky\.app|bsky\.social)$/],
		['wikipedia', 'Wikipedia', 'other', '#ffffff', 'W', /(^|\.)(wikipedia\.org|wikimedia\.org)$/, '#000000'],
		['discord', 'Discord', 'social', '#5865f2', 'D', /(^|\.)(discord\.com|discordapp\.com|discord\.gg|discordcdn\.com)$/],
		['feishu', '\u98de\u4e66', 'social', '#3370ff', '\u98de', /(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/],
		['dingtalk', '\u9489\u9489', 'social', '#0089ff', '\u9489', /(^|\.)(dingtalk\.com|dingtalkapps\.com)$/],
		['zoom', 'Zoom', 'social', '#2d8cff', 'Z', /(^|\.)(zoom\.us|zoom\.com)$/],
		['slack', 'Slack', 'social', '#611f69', 'S', /(^|\.)(slack\.com|slack-edge\.com)$/],
		['github', 'GitHub', 'other', '#24292f', 'GH', /(^|\.)(github\.com|githubusercontent\.com|githubassets\.com|github\.io|github\.dev|githubapp\.com)$/],
		['gitlab', 'GitLab', 'other', '#fc6d26', 'G', /(^|\.)(gitlab\.com|gitlab\.io)$/],
		['bitbucket', 'Bitbucket', 'other', '#0052cc', 'B', /(^|\.)bitbucket\.org$/],
		['openai', 'ChatGPT / OpenAI', 'other', '#10a37f', 'AI', /(^|\.)(openai\.com|chatgpt\.com|oaistatic\.com|oaiusercontent\.com)$/],
		['claude', 'Claude', 'other', '#d97757', 'C', /(^|\.)(anthropic\.com|claude\.ai|claude\.com)$/],
		['perplexity', 'Perplexity', 'other', '#20808d', 'P', /(^|\.)perplexity\.ai$/],
		['apple', 'Apple / iCloud', 'social', '#555555', '', /(^|\.)(apple\.com|apple\.com\.cn|icloud\.com|icloud\.com\.cn|mzstatic\.com|aaplimg\.com)$/],
		/* Google app/search/mail properties fold into one tile
		 * (country domains google.com.hk / google.cn … included);
		 * ads, analytics and component-update hosts are filtered
		 * as noise below, never a second grey "Google" */
		['google', 'Google', 'other', '#4285f4', 'G', /(^|\.)(google\.[a-z]{2,3}(\.[a-z]{2})?|googleapis\.com|gstatic\.com|googleusercontent\.com|gmail\.com|googlemail\.com|ggpht\.com)$/],
		['microsoft', 'Microsoft 365', 'other', '#0078d4', 'M', /(^|\.)(microsoftonline\.com|microsoft365\.com|office\.com|office365\.com|live\.com|outlook\.com|bing\.com|msn\.com|onedrive\.com|sharepoint\.com|visualstudio\.com|azure\.com)$/],
		['amazon', 'Amazon', 'other', '#ff9900', 'a', /(^|\.)(amazon\.[a-z]{2,3}(\.[a-z]{2})?|media-amazon\.com|ssl-images-amazon\.com)$/],
		['cloudflare', 'Cloudflare', 'other', '#f38020', 'CF', /(^|\.)(cloudflare\.com|cloudflare-dns\.com|cloudflareinsights\.com|cloudflareresources\.com|workers\.dev|pages\.dev|r2\.dev)$/],
		['baidu', '\u767e\u5ea6', 'other', '#2932e1', '\u767e', /(^|\.)(baidu\.com|baidu\.cn|bdstatic\.com|baidupcs\.com|bdimg\.com|bcebos\.com|baidubce\.com)$/],
		['sogou', '\u641c\u72d7', 'other', '#ff5a00', '\u641c', /(^|\.)(sogou\.com|sogoucdn\.com)$/],
		['duckduckgo', 'DuckDuckGo', 'other', '#de5833', 'D', /(^|\.)duckduckgo\.com$/],
		['alipay', '\u652f\u4ed8\u5b9d', 'other', '#1677ff', '\u652f', /(^|\.)(alipay\.com|alipayobjects\.com)$/],
		['taobao', '\u6dd8\u5b9d / \u5929\u732b', 'other', '#ff5000', '\u6dd8', /(^|\.)(taobao\.com|tmall\.com|alicdn\.com)$/],
		['alibaba', '\u963f\u91cc\u5df4\u5df4', 'other', '#ff6a00', '\u963f', /(^|\.)(alibaba\.com|aliyun\.com|aliyuncs\.com|1688\.com)$/],
		['jd', '\u4eac\u4e1c', 'other', '#e1251b', '\u4eac', /(^|\.)(jd\.com|jd\.hk|jdcdn\.com|360buyimg\.com|jcloud\.com)$/],
		['bytedance', '\u5b57\u8282\u8df3\u52a8', 'other', '#325ab4', '\u5b57', /(^|\.)(bytedance\.com|bytecdn\.cn|pstatp\.com|toutiao\.com|zjcdn\.com)$/],
		['xiaomi', '\u5c0f\u7c73', 'other', '#ff6900', '\u5c0f', /(^|\.)(xiaomi\.com|xiaomi\.net|mi\.com|mijia\.com|miwifi\.com|mi-img\.com|miui\.com)$/],
		['huawei', '\u534e\u4e3a', 'other', '#cf0a2c', '\u534e', /(^|\.)(huawei\.com|huawei\.com\.cn|dbankcloud\.com|hicloud\.com|harmonyos\.com)$/],
		['samsung', 'Samsung', 'other', '#1428a0', 'S', /(^|\.)(samsung\.com|samsungcloud\.com|samsungapps\.com)$/],
		['oppo', 'OPPO', 'other', '#2d683d', 'O', /(^|\.)(oppo\.com|oppomobile\.com|heytap\.com|heytapmobile\.com)$/],
		['vivo', 'vivo', 'other', '#415fff', 'v', /(^|\.)(vivo\.com|vivo\.com\.cn|vivoglobal\.com)$/],
		['honor', 'Honor', 'other', '#000000', 'H', /(^|\.)(honor\.com|hihonor\.com)$/],
		['oneplus', 'OnePlus', 'other', '#f5010c', '1+', /(^|\.)(oneplus\.com|oneplus\.cn)$/],
		['meizu', '\u9b45\u65cf', 'other', '#ff4132', '\u9b45', /(^|\.)meizu\.com$/],
		['lenovo', 'Lenovo', 'other', '#e2231a', 'L', /(^|\.)(lenovo\.com|lenovomm\.com)$/],
		['dell', 'Dell', 'other', '#007db8', 'D', /(^|\.)(dell\.com|dellcdn\.com)$/],
		['hp', 'HP', 'other', '#0096d6', 'HP', /(^|\.)(hp\.com|hpcdn\.com)$/],
		['asus', 'ASUS', 'other', '#00539b', 'A', /(^|\.)(asus\.com|asuswebstorage\.com)$/],
		['sony', 'Sony', 'other', '#000000', 'S', /(^|\.)(sony\.com|sony\.net)$/],
		['lg', 'LG', 'other', '#a50034', 'LG', /(^|\.)(lg\.com|lge\.com)$/],
		['nvidia', 'NVIDIA', 'other', '#76b900', 'N', /(^|\.)(nvidia\.com|geforce\.com)$/, '#000000'],
		['intel', 'Intel', 'other', '#0068b5', 'i', /(^|\.)intel\.com$/],
		['amd', 'AMD', 'other', '#ed1c24', 'A', /(^|\.)amd\.com$/],
		['nokia', 'Nokia', 'other', '#124191', 'N', /(^|\.)nokia\.com$/],
		['motorola', 'Motorola', 'other', '#5c92fa', 'M', /(^|\.)(motorola\.com|motorola\.com\.cn)$/],
		['razer', 'Razer', 'other', '#00ff00', 'R', /(^|\.)(razer\.com|razerzone\.com)$/, '#000000'],
		['msi', 'MSI', 'other', '#e60012', 'M', /(^|\.)msi\.com$/],
		['tesla', 'Tesla', 'other', '#cc0000', 'T', /(^|\.)(tesla\.com|teslamotors\.com)$/],
		['docker', 'Docker Hub', 'other', '#2496ed', 'D', /(^|\.)(docker\.com|docker\.io)$/],
		['dropbox', 'Dropbox', 'social', '#0061ff', 'D', /(^|\.)(dropbox\.com|dropboxusercontent\.com|dropboxapi\.com)$/],
		['box', 'Box', 'social', '#0061d5', 'B', /(^|\.)(box\.com|boxcdn\.net)$/],
		['mega', 'MEGA', 'social', '#d9272e', 'M', /(^|\.)(mega\.nz|mega\.co\.nz)$/],
		['notion', 'Notion', 'other', '#000000', 'N', /(^|\.)(notion\.so|notion\.com|notion-static\.com)$/],
		['figma', 'Figma', 'other', '#1e1e1e', 'F', /(^|\.)figma\.com$/],
		['atlassian', 'Atlassian', 'other', '#0052cc', 'A', /(^|\.)(atlassian\.com|atlassian\.net)$/],
		['trello', 'Trello', 'other', '#0052cc', 'T', /(^|\.)(trello\.com|trellocdn\.com)$/],
		['salesforce', 'Salesforce', 'other', '#00a1e0', 'S', /(^|\.)(salesforce\.com|force\.com)$/],
		['sap', 'SAP', 'other', '#0a6ed1', 'SAP', /(^|\.)sap\.com$/],
		['adobe', 'Adobe', 'other', '#ed1c24', 'A', /(^|\.)(adobe\.com|adobe\.io|typekit\.net)$/],
		['paypal', 'PayPal', 'other', '#003087', 'P', /(^|\.)(paypal\.com|paypalobjects\.com)$/],
		['stripe', 'Stripe', 'other', '#635bff', 'S', /(^|\.)(stripe\.com|stripe\.network)$/],
		['ebay', 'eBay', 'other', '#e53238', 'e', /(^|\.)(ebay\.com|ebayimg\.com|ebaystatic\.com)$/],
		['aliexpress', 'AliExpress', 'other', '#e62e04', 'A', /(^|\.)(aliexpress\.com|aliexpress-media\.com)$/],
		['shopify', 'Shopify', 'other', '#5e8e3e', 'S', /(^|\.)(shopify\.com|shopifycdn\.com|myshopify\.com)$/],
		['airbnb', 'Airbnb', 'other', '#ff5a5f', 'A', /(^|\.)(airbnb\.com|muscache\.com)$/],
		['booking', 'Booking.com', 'other', '#003580', 'B', /(^|\.)(booking\.com|bstatic\.com)$/],
		['uber', 'Uber', 'other', '#000000', 'U', /(^|\.)(uber\.com|uber-cdn\.com)$/],
		['firefox', 'Firefox', 'other', '#ff7139', 'F', /(^|\.)(mozilla\.org|mozilla\.com|firefox\.com)$/],
		['brave', 'Brave', 'other', '#fb542b', 'B', /(^|\.)brave\.com$/],
		['opera', 'Opera', 'other', '#ff1b2d', 'O', /(^|\.)(opera\.com|operacdn\.com)$/],
		['npm', 'npm', 'other', '#cb3837', 'npm', /(^|\.)(npmjs\.com|npmjs\.org)$/],
		['pypi', 'PyPI', 'other', '#3775a9', 'Py', /(^|\.)(pypi\.org|pythonhosted\.org)$/],
		['stackoverflow', 'Stack Overflow', 'other', '#f58025', 'S', /(^|\.)(stackoverflow\.com|stackexchange\.com|sstatic\.net)$/],
		['kubernetes', 'Kubernetes', 'other', '#326ce5', 'K', /(^|\.)kubernetes\.io$/],
		['grafana', 'Grafana', 'other', '#f46800', 'G', /(^|\.)(grafana\.com|grafana\.net)$/],
		['prometheus', 'Prometheus', 'other', '#e6522c', 'P', /(^|\.)prometheus\.io$/],
		['sentry', 'Sentry', 'other', '#362d59', 'S', /(^|\.)sentry\.io$/],
		['datadog', 'Datadog', 'other', '#632ca6', 'D', /(^|\.)(datadoghq\.com|datadoghq\.eu)$/],
		['jenkins', 'Jenkins', 'other', '#d24939', 'J', /(^|\.)jenkins\.io$/],
		['mongodb', 'MongoDB', 'other', '#47a248', 'M', /(^|\.)(mongodb\.com|mongodb\.net)$/],
		['redis', 'Redis', 'other', '#ff4438', 'R', /(^|\.)(redis\.io|redis\.com)$/],
		['elastic', 'Elastic', 'other', '#005571', 'E', /(^|\.)(elastic\.co|elasticsearch\.com)$/],
		['vercel', 'Vercel', 'other', '#000000', 'V', /(^|\.)(vercel\.com|vercel\.app|vercel-storage\.com)$/],
		['netlify', 'Netlify', 'other', '#00c7b7', 'N', /(^|\.)(netlify\.com|netlify\.app)$/, '#0e1e25'],
		['supabase', 'Supabase', 'other', '#3fcf8e', 'S', /(^|\.)(supabase\.com|supabase\.co)$/, '#1c1c1c'],
		['digitalocean', 'DigitalOcean', 'other', '#0080ff', 'D', /(^|\.)(digitalocean\.com|digitaloceanspaces\.com)$/],
		['vultr', 'Vultr', 'other', '#007bfc', 'V', /(^|\.)vultr\.com$/],
		['hetzner', 'Hetzner', 'other', '#d50c2d', 'H', /(^|\.)(hetzner\.com|hetzner\.de|hetzner\.cloud)$/],
		['linode', 'Linode', 'other', '#02b159', 'L', /(^|\.)(linode\.com|linodeobjects\.com)$/],
		['ubuntu', 'Ubuntu', 'other', '#e95420', 'U', /(^|\.)(ubuntu\.com|canonical\.com)$/],
		['debian', 'Debian', 'other', '#a81d33', 'D', /(^|\.)debian\.org$/],
		['archlinux', 'Arch Linux', 'other', '#1793d1', 'A', /(^|\.)archlinux\.org$/],
		['fedora', 'Fedora', 'other', '#51a2da', 'F', /(^|\.)(fedoraproject\.org|getfedora\.org)$/],
		['openwrt', 'OpenWrt', 'other', '#00b5e2', 'O', /(^|\.)openwrt\.org$/],
		['raspberrypi', 'Raspberry Pi', 'other', '#a22846', 'R', /(^|\.)(raspberrypi\.com|raspberrypi\.org)$/],
		['synology', 'Synology', 'other', '#3a3a3c', 'S', /(^|\.)(synology\.com|synology\.me|quickconnect\.to)$/],
		['qnap', 'QNAP', 'other', '#0091d2', 'Q', /(^|\.)(qnap\.com|myqnapcloud\.com)$/],
		['tplink', 'TP-Link', 'other', '#2a9db0', 'TP', /(^|\.)(tp-link\.com|tplinkcloud\.com)$/],
		['netgear', 'NETGEAR', 'other', '#000000', 'N', /(^|\.)netgear\.com$/],
		['ubiquiti', 'Ubiquiti / UniFi', 'other', '#0559c9', 'U', /(^|\.)(ui\.com|ubiquiti\.com)$/],
		['homeassistant', 'Home Assistant', 'other', '#18bcf2', 'H', /(^|\.)(home-assistant\.io|nabu\.casa)$/],
		['proton', 'Proton', 'other', '#6d4aff', 'P', /(^|\.)(proton\.me|protonmail\.com|protonvpn\.com)$/],
		['1password', '1Password', 'other', '#0094f5', '1', /(^|\.)(1password\.com|1password\.ca|1password\.eu)$/],
		['bitwarden', 'Bitwarden', 'other', '#175ddc', 'B', /(^|\.)bitwarden\.com$/],
		['nordvpn', 'NordVPN', 'other', '#4687ff', 'N', /(^|\.)nordvpn\.com$/],
		['speedtest', 'Speedtest', 'other', '#141526', 'S', /(^|\.)(speedtest\.net|ookla\.com)$/]
	];
	/* Non-application traffic: OS/browser update and telemetry,
	 * connectivity checks, certificate/time services, advertising
	 * and analytics, and CDN/cloud infrastructure that merely
	 * carries other apps. Matched before APP_RULES so e.g. an Edge
	 * component host never becomes a "Microsoft" tile. */
	var APP_NOISE = /(^|\.)(msedge\.net|microsoftedge\.com|windowsupdate\.com|windows\.com|windows\.net|msftncsi\.com|msftconnecttest\.com|delivery\.mp\.microsoft\.com|aria\.microsoft\.com|watson\.microsoft\.com|vortex\.data\.microsoft\.com|settings-win\.data\.microsoft\.com|config\.edge\.skype\.com|gvt1\.com|gvt2\.com|doubleclick\.net|googlesyndication\.com|googleadservices\.com|google-analytics\.com|googletagmanager\.com|googletagservices\.com|android\.com|chromium\.org|firebaseio\.com|firebaseapp\.com|amazonaws\.com|cloudfront\.net|azureedge\.net|cloudapp\.net|trafficmanager\.net|akamai\.net|akamaihd\.net|akamaized\.net|akamaiedge\.net|edgekey\.net|edgesuite\.net|fastly\.net|fastlylb\.net|apple-dns\.net|push\.apple\.com|captive\.apple\.com|configuration\.apple\.com|pool\.ntp\.org)$|^(ocsp|crl|pki|certs?|time|ntp|connectivitycheck|captive|telemetry|watson|vortex|browser\.pipe\.aria|settings-win)\./;
	function identifyApp(host) {
		var h = String(host || '').toLowerCase().replace(/:\d+$/, '')
			.replace(/\.$/, '');
		/* IP-only connection (no host/sniffed name): not an
		 * application, filtered rather than shown as a tile */
		if (!h || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) ||
			h.indexOf(':') >= 0 || APP_NOISE.test(h))
			return null;
		for (var i = 0; i < APP_RULES.length; i++) {
			var r = APP_RULES[i];
			if (r[5].test(h))
				return { key: r[0], name: r[1], category: r[2],
					bg: r[3], mono: r[4] || r[1].charAt(0), fg: r[6] || '' };
		}
		/* unknown host: not a recognised application, no tile */
		return null;
	}
	function normalizeApps(raw) {
		if (!Array.isArray(raw)) return null;
		var byKey = Object.create(null), out = [];
		raw.forEach(function (a) {
			if (!obj(a) || !str(a.host)) return;
			var host = str(a.host);
			var id = identifyApp(host);
			if (!id) return;
			var down = num(a.down != null ? a.down : a.download);
			var up = num(a.up != null ? a.up : a.upload);
			down = down >= 0 ? down : 0;
			up = up >= 0 ? up : 0;
			var app = byKey[id.key];
			if (!app) {
				app = byKey[id.key] = {
					key: id.key, name: id.name, category: id.category,
					bg: id.bg, mono: id.mono, fg: id.fg || '', host: host,
					down: 0, up: 0, connections: 0, clients: 0,
					rule: '', outbound: '', hosts: []
				};
				out.push(app);
			}
			app.down += down;
			app.up += up;
			app.connections += num(a.connections) >= 0
				? Math.round(num(a.connections)) : 0;
			/* per-host client counts may overlap; the max is the
			 * honest lower bound for the aggregated app */
			app.clients = Math.max(app.clients,
				num(a.clients) >= 0 ? Math.round(num(a.clients)) : 0);
			app.hosts.push({ host: host, down: down, up: up,
				connections: num(a.connections) >= 0
					? Math.round(num(a.connections)) : 0 });
			if (down + up >= (app._top || 0)) {
				app._top = down + up;
				app.host = host;
				app.rule = str(a.rule);
				app.outbound = str(a.outbound);
			}
		});
		out.forEach(function (app) {
			delete app._top;
			app.hosts.sort(function (a, b) {
				return (b.down + b.up) - (a.down + a.up);
			});
		});
		out.sort(function (a, b) { return (b.down + b.up) - (a.down + a.up); });
		return out.slice(0, 24);
	}

	/* USB devices from /sys/bus/usb/devices (view provider). Root hubs
	 * are included but flagged; netDev names the network interface a USB
	 * NIC registered, when the provider could resolve it. */
	function normalizeUsb(raw) {
		if (!Array.isArray(raw)) return null;
		return raw.map(function (d) {
			if (!obj(d)) return null;
			var name = str(d.product) || str(d.manufacturer) || str(d.name);
			if (!name && !str(d.idVendor)) return null;
			return {
				name: name || t('USB device'),
				manufacturer: str(d.manufacturer),
				vid: str(d.idVendor), pid: str(d.idProduct),
				speed: str(d.speed), netDev: str(d.netDev),
				path: str(d.path),
				hub: !!d.hub || /root hub/i.test(name || '')
			};
		}).filter(Boolean);
	}

	function usbVersionLabel(speed) {
		var s = num(speed) || 0;
		if (s >= 20000) return 'USB3.2';
		if (s >= 10000) return 'USB3.1';
		if (s >= 5000) return 'USB3.0';
		return 'USB2.0';
	}

	/* Physical USB ports, one tile each, labelled USB2.0-1 / USB3.0-1
	 * by the root hub's speed and numbered within each version. The
	 * view provider enumerates root-hub ports from sysfs with their
	 * removable / connect_type flags; only removable (hotplug) ports
	 * are physical sockets. A USB3 socket also appears as a USB2
	 * companion port — the companion entry is folded into the USB3
	 * tile, and a USB2 device plugged into it still lands there.
	 * Devices on fixed/internal ports (or with no port data) are
	 * returned as unassigned rows. Without port data at all, tiles
	 * are derived from the connected devices alone. */
	function normalizeUsbPorts(rawPorts, devices) {
		var devs = (devices || []).filter(function (d) { return !d.hub; });
		var tiles = [], unassigned = [];
		var finish = function () {
			tiles.sort(function (a, b) {
				return (b.speed - a.speed) || (a.bus - b.bus) ||
					(a.port - b.port);
			});
			var counters = Object.create(null);
			tiles.forEach(function (tile) {
				tile.version = usbVersionLabel(tile.speed);
				counters[tile.version] = (counters[tile.version] || 0) + 1;
				tile.label = tile.version + '-' + counters[tile.version];
				tile.connected = tile.devices.length > 0;
			});
			return { tiles: tiles, unassigned: unassigned };
		};
		if (!Array.isArray(rawPorts) || !rawPorts.length) {
			if (!devices) return { tiles: null, unassigned: [] };
			devs.forEach(function (d, i) {
				tiles.push({ bus: 0, port: i + 1,
					speed: num(d.speed) || 0, devices: [d] });
			});
			return finish();
		}
		var ports = rawPorts.map(function (p) {
			if (!obj(p)) return null;
			var bus = num(p.bus), port = num(p.port);
			if (!(bus > 0) || !(port > 0)) return null;
			return {
				bus: bus, port: port, speed: num(p.speed) || 0,
				physical: str(p.removable) === 'removable' ||
					str(p.connectType) === 'hotplug',
				companionBus: num(p.companionBus) || 0,
				companionPort: num(p.companionPort) || 0,
				devices: []
			};
		}).filter(Boolean);
		var physical = ports.filter(function (p) { return p.physical; });
		/* no removable flags (older kernel): only ports with a device
		 * can be shown honestly, empty sockets stay unknown */
		if (!physical.length)
			physical = ports.filter(function (p) {
				return devs.some(function (d) {
					return d.path === p.bus + '-' + p.port ||
						(d.path || '').indexOf(p.bus + '-' + p.port + '.') === 0;
				});
			});
		var byPath = Object.create(null);
		physical.forEach(function (p) {
			byPath[p.bus + '-' + p.port] = p;
		});
		/* fold USB2 companion entries into their USB3 socket */
		physical = physical.filter(function (p) {
			if (p.speed < 5000 && p.companionBus &&
				byPath[p.companionBus + '-' + p.companionPort]) {
				byPath[p.bus + '-' + p.port] =
					byPath[p.companionBus + '-' + p.companionPort];
				return false;
			}
			return true;
		});
		devs.forEach(function (d) {
			var m = /^(\d+)-(\d+)(?:\.|$)/.exec(d.path || '');
			var tile = m && byPath[m[1] + '-' + m[2]];
			if (tile) tile.devices.push(d);
			else unassigned.push(d);
		});
		tiles = physical;
		return finish();
	}

	function normalizeRemarks(raw) {
		var root = obj(raw) && (obj(raw.remarks) || raw);
		if (!root) return null;
		var map = Object.create(null);
		Object.keys(root).forEach(function (k) {
			var mac = normMac(k);
			if (mac && typeof root[k] === 'string' && root[k].trim())
				map[mac] = root[k].trim();
		});
		return map;
	}

	function protoLabel(proto) {
		switch (String(proto || '').toLowerCase()) {
		case 'pppoe': return t('PPPoE');
		case 'dhcp': return t('DHCP client');
		case 'static': return t('Static address');
		case 'dhcpv6': return 'DHCPv6';
		case 'none': return t('Unmanaged');
		case '': return null;
		default: return String(proto).toUpperCase();
		}
	}

	/* ---------- model ---------- */

	/* Device label, same rule as the sidebar (prism.js C.deviceLabel):
	 * real model wins; DMI placeholders ("Default string Default
	 * string", "To be filled by O.E.M.", …) count as no model and fall
	 * back to the template-resolved label (CPU line, e.g.
	 * "Intel(R) N150 x 4C 4T"), then architecture. */
	var MODEL_PLACEHOLDER = /^(default string|unknown|not specified|not available|to be filled by o\.e\.m\.|system product name|none|n\/a)(\s+(default string|unknown|not specified|not available|to be filled by o\.e\.m\.|system product name|none|n\/a))*$/i;
	function deviceLabel(board, fallback) {
		board = obj(board) || {};
		var model = str(board.model);
		if (model && !MODEL_PLACEHOLDER.test(model.trim())) return model.trim();
		var fb = str(fallback);
		if (fb && !MODEL_PLACEHOLDER.test(fb.trim())) return fb.trim();
		var release = obj(board.release);
		var arch = str(release && release.target) || str(board.system) || str(board.board_name);
		return arch && !MODEL_PLACEHOLDER.test(arch.trim()) ? arch.trim() : null;
	}

	function buildModel(data, opts) {
		data = obj(data) || {};
		var board = obj(data.board);
		var info = obj(data.info);
		var ifs = normalizeInterfaces(data.interfaces);
		var picks = pickInterfaces(ifs);
		var devices = normalizeDevices(data.devices);
		var wan = picks.wan, wan6 = picks.wan6, lan = picks.lan;

		var wanV4 = wan ? ifaceAddrs(wan, 'ipv4-address') : [];
		var wanV6 = (wan ? ifaceAddrs(wan, 'ipv6-address') : [])
			.concat(wan6 ? ifaceAddrs(wan6, 'ipv6-address') : []);
		var prefixes = [];
		[wan, wan6].forEach(function (i) {
			if (!i) return;
			arr(i['ipv6-prefix']).concat(arr(i['ipv6-prefix-assignment'])).forEach(function (p) {
				if (typeof p === 'string') prefixes.push(p);
				else if (obj(p) && str(p.address))
					prefixes.push(p.address + (p.mask != null ? '/' + p.mask : ''));
			});
		});
		/* DNS tile shows IPv4 servers only; IPv6 has its own prefix tile */
		var dns = [];
		[wan, wan6, lan].forEach(function (i) {
			arr(i && i['dns-server']).forEach(function (s) {
				if (typeof s === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(s) &&
					dns.indexOf(s) < 0) dns.push(s);
			});
		});
		var route4 = wan ? defaultRoute(wan, 4) : null;
		var route6 = (wan && defaultRoute(wan, 6)) || (wan6 && defaultRoute(wan6, 6)) || null;
		var gateway = route4 && str(route4.nexthop) && route4.nexthop !== '0.0.0.0'
			? route4.nexthop : null;
		var gateway6 = route6 && str(route6.nexthop) && route6.nexthop !== '::'
			? route6.nexthop : null;

		var clients = normalizeClients(data.leases, data.hostHints);
		var model0 = {
			wireless: normalizeWireless(data.wireless),
			stations: normalizeStations(data.stations),
			apStations: normalizeApStations(data.apStations),
			wired: normalizeWired(data.topologyWired != null ? data.topologyWired : data.wired),
			neighbors: normalizeNeighbors(data.neighbors)
		};
		var deviceTraffic = normalizeDeviceTraffic(data.deviceTraffic);
		if (clients) clients.forEach(function (c) {
			var cls = classifyClient(c);
			c.group = cls.group;
			c.brand = cls.brand;
			c.brandKey = cls.brandKey;
			c.brandGlyph = cls.glyph;
			c.deviceType = cls.type;
			c.privateMac = cls.priv;
			c.groupBasis = cls.basis;
			c.access = accessFor(c, model0);
			c.active = clientActive(c, model0) ||
				!!(deviceTraffic && deviceTraffic.source === 'conntrack' &&
					c.mac && deviceTraffic.counters[c.mac]);
		});
		if (clients) {
			var subnets = lanSubnets(lan);
			clients = clients.filter(function (c) {
				return isLanClient(c, model0, subnets);
			});
		}
		var usbPortInfo = normalizeUsbPorts(data.usbPorts,
			normalizeUsb(data.usbDevices));
		var release = board && obj(board.release);
		var root = info && obj(info.root);
		return {
			board: board, info: info, interfaces: ifs, devices: devices,
			wan: wan, wan6: wan6, lan: lan, others: picks.others, wans: picks.wans, wanLines: picks.wanLines,
			wanV4: wanV4, wanV6: wanV6, prefixes: prefixes, dns: dns,
			gateway: gateway, gateway6: gateway6,
			nat: wanV4.length ? classifyNat(wanV4[0].address) : null,
			online: !!(wan && wan.up && (route4 || wanV4.length)),
			hostname: board && str(board.hostname),
			model: deviceLabel(board, (opts && opts.deviceLabel) || data.deviceLabel),
			kernel: board && str(board.kernel),
			distribution: release && str(release.distribution),
			version: release && (str(release.description) ||
				[str(release.distribution), str(release.version), str(release.revision)]
					.filter(Boolean).join(' ') || null),
			target: release && str(release.target),
			uptime: info ? num(info.uptime) : null,
			load: parseLoad(info),
			memory: parseMeminfo(data.meminfo, info),
			storage: root && num(root.total) > 0 ? {
				total: num(root.total) * 1024, /* system.info root is in KiB */
				used: (num(root.used) != null ? num(root.used)
					: num(root.total) - (num(root.free) || 0)) * 1024
			} : null,
			cpu: parseCpuStat(data.cpuStat),
			conntrack: parseConntrack(data.conntrack),
			clients: clients,
			ports: normalizePorts(devices, picks, normalizeUsb(data.usbDevices)),
			openclash: normalizeOpenClash(data.openclash),
			wireless: model0.wireless,
			stations: model0.stations,
			apStations: model0.apStations,
			wired: model0.wired,
			deviceTraffic: deviceTraffic,
			neighbors: model0.neighbors,
			usbDevices: usbPortInfo.unassigned,
			usbPorts: usbPortInfo.tiles,
			temperatures: normalizeTemperatures(data.temperatures),
			gatewayLatency: normalizeGatewayLatency(data.gatewayLatency),
			clientBlocks: normalizeClientBlocks(data.clientBlocks),
			remarks: normalizeRemarks(data.remarks)
		};
	}

	function trafficSource(model, channel) {
		var devName = null, swap = false;
		var iface = channel === 'lan' ? model.lan : model.wan;
		if (!iface || !model.devices) return null;
		var names = [iface.l3_device, iface.device].filter(function (n) { return str(n); });
		for (var i = 0; i < names.length; i++) {
			var counters = devCounters(obj(model.devices[names[i]]));
			if (counters) { devName = names[i]; break; }
		}
		if (!devName) return null;
		/* On the LAN bridge, tx is what clients download. */
		swap = channel === 'lan';
		var found = devCounters(obj(model.devices[devName]));
		return { dev: devName, rx: found.rx, tx: found.tx, swap: swap };
	}

	/* Topology branches: LAN and Wi-Fi only, shown as just the name
	 * plus a device-count badge — no detail lines (bridge members,
	 * wired/unknown split, SSIDs/bands). Clients are split by their
	 * real access kind for the badge counts: assoclist-confirmed
	 * Wi-Fi clients count under Wi-Fi, confirmed wired under LAN.
	 * With no enabled AP of our own every active client arrives
	 * over the LAN side (wired or via a downstream AP — the two
	 * cannot be told apart), so the LAN badge counts them all and
	 * the Wi-Fi branch says there is no built-in Wi-Fi instead of
	 * implying no Wi-Fi clients exist. The brand leaves to the
	 * right are a single merged group (topologyLeaves); both
	 * branches link into that same group. */
	function topologyBranches(model, isActive) {
		var clients = model.clients
			? model.clients.filter(isActive ||
				function (c) { return c.active; }) : null;
		var wifi = clients ? clients.filter(function (c) {
			return c.access && c.access.kind === 'wifi';
		}) : null;
		var wiredClients = clients ? clients.filter(function (c) {
			return c.access && c.access.kind === 'wired';
		}) : null;
		var ownAp = hasEnabledAp(model) || hasApReport(model);
		var wired = !clients ? 0 : ownAp
			? (wiredClients ? wiredClients.length : 0)
			: clients.filter(function (c) {
				return !(c.access && c.access.kind === 'wifi');
			}).length;

		var aps = [];
		if (model.wireless) Object.keys(model.wireless).forEach(function (ifname) {
			var ap = model.wireless[ifname];
			if (ap && ap.ssid) aps.push(ap);
		});
		var wifiBadge, wifiBadgeKind = 'info';
		if (!model.wireless && !hasApReport(model) && !(wifi && wifi.length)) {
			wifiBadge = t('No built-in Wi-Fi'); wifiBadgeKind = 'muted';
		} else if (aps.length && !aps.some(function (ap) { return ap.on; }) &&
			!(wifi && wifi.length)) {
			wifiBadge = t('Disabled'); wifiBadgeKind = 'muted';
		} else if (clients) wifiBadge = t('%d devices', wifi.length);
		else { wifiBadge = t('No data'); wifiBadgeKind = 'muted'; }
		return [
			{
				key: 'lan', kind: 'lan', icon: 'lan', title: 'LAN',
				badge: clients ? t('%d devices', wired) : null,
				badgeKind: 'info', lines: []
			},
			{
				key: 'wifi', kind: 'wifi', icon: 'wifi', title: t('Wi-Fi'),
				badge: wifiBadge, badgeKind: wifiBadgeKind,
				lines: []
			}
		];
	}

	/* One merged brand-leaf group to the right of the LAN + Wi-Fi
	 * branches, generated from the brands actually present among the
	 * active clients: one leaf per identified brand (with its brand
	 * glyph), unknown/unbranded clients aggregated into a single
	 * "Other devices" leaf, always last. Counts are totals over the
	 * same active clients as the online list, regardless of access
	 * kind, so a leaf's count matches the rows its click filter shows.
	 * Both branches draw crossing flow links into this same group. */
	function topologyLeaves(model, isActive) {
		var clients = model.clients
			? model.clients.filter(isActive ||
				function (c) { return c.active; }) : null;
		if (!clients) return [{ title: t('No data'), sub: '' }];
		var byKey = Object.create(null), leaves = [];
		clients.forEach(function (c) {
			var key = clientBrandKey(c);
			var leaf = byKey[key];
			if (!leaf) {
				leaf = byKey[key] = { key: key, brand: c.brand || null,
					glyph: c.brandGlyph || null, group: c.group || 'pc', n: 0 };
				leaves.push(leaf);
			}
			leaf.n++;
			if (!leaf.brand && c.brand) leaf.brand = c.brand;
			if (!leaf.glyph && c.brandGlyph) leaf.glyph = c.brandGlyph;
		});
		if (!leaves.length)
			leaves.push({ key: 'other', brand: null, glyph: null, group: 'pc', n: 0 });
		leaves.sort(function (a, b) {
			if ((a.key === 'other') !== (b.key === 'other'))
				return a.key === 'other' ? 1 : -1;
			if (b.n !== a.n) return b.n - a.n;
			return brandLeafLabel(a.key, a.brand)
				.localeCompare(brandLeafLabel(b.key, b.brand));
		});
		return leaves.map(function (leaf) {
			return { title: brandLeafLabel(leaf.key, leaf.brand),
				sub: t('%d devices', leaf.n) + ' \u2192',
				group: leaf.key, access: 'online',
				brand: leaf.brand, glyph: leaf.glyph, iconGroup: leaf.group };
		});
	}

	/* Brand leaves are folded by default: with many brands present
	 * the leaf column would dwarf the rest of the topology, so only
	 * the first few show; the expand/collapse control lives in the
	 * card header. A list that barely exceeds the limit is shown
	 * whole instead of hiding a single leaf behind the toggle. */
	var TOPO_LEAF_LIMIT = 4;
	function visibleTopologyLeaves(leaves, expanded) {
		var collapsible = leaves.length > TOPO_LEAF_LIMIT + 1;
		if (!collapsible || expanded)
			return { leaves: leaves, hidden: 0, collapsible: collapsible };
		return { leaves: leaves.slice(0, TOPO_LEAF_LIMIT),
			hidden: leaves.length - TOPO_LEAF_LIMIT, collapsible: true };
	}

	/* ---------- skeleton ---------- */

	function card(cls, title, headExtra) {
		var head = h('div', { class: 'pd-card-head' }, [
			h('h2', { class: 'pd-card-title', text: title }),
			headExtra || null
		]);
		var body = h('div', { class: 'pd-card-body' });
		var el = h('section', { class: 'pd-card ' + (cls || '') }, [head, body]);
		return { el: el, head: head, body: body };
	}

	function emptyState(title, sub) {
		return h('div', { class: 'pd-empty', role: 'status' }, [
			h('div', { class: 'pd-empty-title', text: title }),
			sub ? h('div', { class: 'pd-empty-sub', text: sub }) : null
		]);
	}

	function tile(label) {
		var value = h('div', { class: 'pd-tile-value' });
		var sub = h('div', { class: 'pd-tile-sub' });
		var el = h('div', { class: 'pd-tile pd-hover' }, [
			h('div', { class: 'pd-tile-label', text: label }), value, sub
		]);
		return { el: el, value: value, sub: sub };
	}

	var copyHook = null; /* set by mount() so copies can toast */
	function copyButton(getText, label) {
		var btn = h('button', {
			class: 'pd-copy', type: 'button',
			'aria-label': t('Copy %s', label), title: t('Copy')
		}, [icon('copy')]);
		btn.addEventListener('click', function () {
			var text = getText();
			if (!text) return;
			var done = function () {
				if (copyHook) copyHook(text);
				btn.classList.add('pd-copied');
				setChildren(btn, icon('check'));
				btn.title = t('Copied');
				setTimeout(function () {
					btn.classList.remove('pd-copied');
					setChildren(btn, icon('copy'));
					btn.title = t('Copy');
				}, 1200);
			};
			if (navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(text).then(done, function () { fallback(); });
			} else fallback();
			function fallback() {
				var ta = h('textarea', { class: 'pd-copy-fallback' });
				ta.value = text;
				document.body.appendChild(ta);
				ta.select();
				try { document.execCommand('copy'); done(); } catch (e) { /* keep icon */ }
				document.body.removeChild(ta);
			}
		});
		return btn;
	}

	function badge(text, kind) {
		return h('span', { class: 'pd-badge pd-badge-' + (kind || 'muted'), text: text });
	}

	function setBadge(el, text, kind) {
		el.textContent = text;
		el.className = 'pd-badge pd-badge-' + (kind || 'muted');
	}

	/* ---------- mount ---------- */

	function mount(el, provider, opts) {
		if (!el || !el.appendChild) throw new Error('PrismDashboard.mount: element required');
		opts = obj(opts) || {};
		/* Backend actions ride on the getter-object provider (or opts);
		 * capture them before the provider is wrapped into a function. */
		var actionSrc = provider;
		var actions = {
			setClientBlock: actionSrc && typeof actionSrc.setClientBlock === 'function'
				? function (mac, blocked) { return actionSrc.setClientBlock(mac, blocked); }
				: typeof opts.setClientBlock === 'function' ? opts.setClientBlock : null,
			getClientBlocks: actionSrc && typeof actionSrc.getClientBlocks === 'function'
				? function () { return actionSrc.getClientBlocks(); }
				: typeof opts.getClientBlocks === 'function' ? opts.getClientBlocks : null,
			setRemark: actionSrc && typeof actionSrc.setRemark === 'function'
				? function (mac, note) { return actionSrc.setRemark(mac, note); }
				: typeof opts.setRemark === 'function' ? opts.setRemark : null
		};
		/* Accept a getter-object provider (LuCI view / preview mock) as
		 * well as an async snapshot function. */
		if (provider && typeof provider !== 'function') {
			var src = provider;
			provider = function () {
				if (typeof src.refresh === 'function') return src.refresh();
				if (typeof src.snapshot === 'function') return src.snapshot();
				if (typeof src.data === 'function') return src.data();
				return Promise.resolve(src.data || null);
			};
		}
		var natUrl = typeof opts.natUrl === 'string' && /^https:\/\//.test(opts.natUrl)
			? opts.natUrl : NAT_URL;
		var maxClients = num(opts.maxClients) > 0 ? Math.floor(opts.maxClients) : 100;
		var intervalMs = opts.autoRefresh === false ? 0
			: num(opts.intervalMs) != null ? num(opts.intervalMs)
			: num(opts.pollMs) != null ? num(opts.pollMs)
			: num(opts.refreshMs) != null ? num(opts.refreshMs) : 5000;

		var state = {
			destroyed: false, fetching: false, timer: null, model: null,
			cpuPrev: null, cpuPct: null,
			channel: 'wan',
			channels: {
				wan: { prev: null, history: [], down: null, up: null, totalDown: null, totalUp: null, dev: null },
				lan: { prev: null, history: [], down: null, up: null, totalDown: null, totalUp: null, dev: null }
			},
			topoLeavesExpanded: false, clientQuery: '', clientTab: 'online', clientAccess: 'all',
			clientBrand: null, chartPoints: [],
			lastData: null,
			/* per-client traffic: slow-sampled counter differences */
			ratePrev: null, clientRates: Object.create(null),
			clientHistory: Object.create(null), trafficMeta: null,
			/* internet-block state: null = backend has not told us yet */
			blocks: null, blockPending: Object.create(null),
			remarks: loadRemarks(), routerRemarks: null, drawer: null, toastTimer: null,
			appFilter: 'all', appTab: 'detail',
			appPrev: null, appRates: Object.create(null)
		};

		function loadRemarks() {
			try {
				var raw = window.localStorage &&
					window.localStorage.getItem('prism.dashboard.remarks.v1');
				var parsed = raw ? JSON.parse(raw) : null;
				return obj(parsed) || Object.create(null);
			} catch (e) { return Object.create(null); }
		}
		function saveRemarks() {
			try {
				if (window.localStorage)
					window.localStorage.setItem('prism.dashboard.remarks.v1',
						JSON.stringify(state.remarks));
				return true;
			} catch (e) { return false; }
		}
		function remarkFor(c) {
			if (!c || !c.mac) return null;
			/* router-stored remark (remark_list) wins over the local copy */
			if (state.routerRemarks && c.mac in state.routerRemarks)
				return str(state.routerRemarks[c.mac]);
			return str(state.remarks[c.mac]);
		}
		function displayName(c) {
			return remarkFor(c) || c.name || t('Unknown device');
		}

		copyHook = function (text) { toast(t('Copied') + ' ' + text, 'ok'); };
		var root = h('div', { class: 'pd', 'aria-busy': 'true' });
		el.appendChild(root);

		/* ----- toast (small, 0.25s) ----- */
		var toastEl = h('div', { class: 'pd-toast', role: 'status', 'aria-live': 'polite' });
		var toastText = h('span', { class: 'pd-toast-text' });
		toastEl.appendChild(toastText);
		root.appendChild(toastEl);
		function toast(message, kind) {
			if (state.destroyed) return;
			toastText.textContent = message;
			toastEl.className = 'pd-toast pd-toast-show' + (kind ? ' pd-toast-' + kind : '');
			if (state.toastTimer) clearTimeout(state.toastTimer);
			state.toastTimer = setTimeout(function () {
				toastEl.classList.remove('pd-toast-show');
			}, kind === 'error' ? 4200 : 2600);
		}

		/* ----- drawer (device / port detail, 0.25s slide) ----- */
		var drawerBackdrop = h('div', { class: 'pd-drawer-backdrop', hidden: true });
		var drawerIcon = h('span', { class: 'pd-drawer-icon' });
		var drawerTitle = h('h2', { class: 'pd-drawer-title' });
		var drawerSub = h('div', { class: 'pd-drawer-sub' });
		var drawerBody = h('div', { class: 'pd-drawer-body' });
		var drawerClose = h('button', {
			class: 'pd-drawer-close', type: 'button', 'aria-label': t('Close'), title: t('Close')
		}, [icon('close')]);
		var drawerEl = h('aside', {
			class: 'pd-drawer', role: 'dialog', 'aria-modal': 'true', hidden: true
		}, [
			h('div', { class: 'pd-drawer-head' }, [
				drawerIcon,
				h('div', { class: 'pd-drawer-head-text' }, [drawerTitle, drawerSub]),
				drawerClose
			]),
			drawerBody
		]);
		root.append(drawerBackdrop, drawerEl);
		var drawerReturnFocus = null;
		function openDrawer(kind, key) {
			state.drawer = { kind: kind, key: key };
			drawerReturnFocus = document.activeElement;
			drawerBackdrop.hidden = false;
			drawerEl.hidden = false;
			/* next frame so the 0.25s transition runs from the closed state */
			if (window.requestAnimationFrame) window.requestAnimationFrame(function () {
				drawerBackdrop.classList.add('pd-drawer-open');
				drawerEl.classList.add('pd-drawer-open');
			});
			else {
				drawerBackdrop.classList.add('pd-drawer-open');
				drawerEl.classList.add('pd-drawer-open');
			}
			paintDrawer();
			drawerClose.focus();
		}
		function closeDrawer() {
			if (!state.drawer) return;
			state.drawer = null;
			drawerBackdrop.classList.remove('pd-drawer-open');
			drawerEl.classList.remove('pd-drawer-open');
			setTimeout(function () {
				if (!state.drawer) { drawerBackdrop.hidden = true; drawerEl.hidden = true; }
			}, 260);
			if (drawerReturnFocus && drawerReturnFocus.focus) drawerReturnFocus.focus();
		}
		drawerClose.addEventListener('click', closeDrawer);
		drawerBackdrop.addEventListener('click', closeDrawer);
		var onDrawerKey = function (ev) {
			if (ev.key === 'Escape' && state.drawer) closeDrawer();
		};
		document.addEventListener('keydown', onDrawerKey);

		/* ----- hero ----- */
		var heroBadge = badge(t('No data'), 'muted');
		var heroTitle = h('h1', { class: 'pd-hero-title', text: 'Prism' });
		var heroSub = h('p', { class: 'pd-hero-sub' });
		var heroStats = {};
		var heroStat = function (key, label) {
			var value = h('div', { class: 'pd-hero-stat-value', text: '—' });
			heroStats[key] = value;
			return h('div', { class: 'pd-hero-stat' }, [
				h('div', { class: 'pd-hero-stat-label', text: label }), value
			]);
		};
		var hero = h('section', { class: 'pd-card pd-hero' }, [
			h('div', { class: 'pd-hero-main' }, [
				h('div', { class: 'pd-hero-logo' }, [icon('router')]),
				h('div', { class: 'pd-hero-text' }, [
					h('div', { class: 'pd-hero-title-row' }, [heroTitle, heroBadge]),
					heroSub
				])
			]),
			h('div', { class: 'pd-hero-stats pd-hover' }, [
				heroStat('uptime', t('Uptime')),
				h('div', { class: 'pd-hero-sep' }),
				heroStat('load', t('Load')),
				h('div', { class: 'pd-hero-sep' }),
				heroStat('connections', t('Connections')),
				h('div', { class: 'pd-hero-sep' }),
				heroStat('gatewayLatency', t('Gateway latency'))
			])
		]);
		root.appendChild(hero);

		/* ----- internet ----- */
		var netNote = h('span', { class: 'pd-card-note' });
		var net = card('pd-span-12 pd-net-card', t('Internet information'), netNote);
		net.head.querySelector('.pd-card-title').prepend(icon('globe'));
		var netTiles = {
			proto: tile(t('Connection type')),
			wan4: tile(t('WAN IP')),
			gateway: tile(t('Default gateway')),
			gatewayLatency: tile(t('Gateway latency')),
			dns: tile(t('DNS servers')),
			wan6: tile(t('WAN IPv6'))
		};
		netTiles.proto.el.classList.add('pd-tile-proto');
		netTiles.gatewayLatency.el.classList.add('pd-tile-latency');
		var netGrid = h('div', { class: 'pd-net-grid' },
			Object.keys(netTiles).map(function (k) { return netTiles[k].el; }));
		var netEmpty = emptyState(t('No data'), t('Interface information is unavailable.'));
		netEmpty.hidden = true;
		net.body.append(netGrid, netEmpty);
		root.appendChild(net.el);
		var copyValues = { wan4: null, gateway: null };
		netTiles.wan4.el.appendChild(copyButton(function () { return copyValues.wan4; }, t('WAN IP')));
		netTiles.gateway.el.appendChild(copyButton(function () { return copyValues.gateway; }, t('Default gateway')));

		/* ----- topology ----- */
		var topoCaps = {};
		var capsule = function (key, label, arrow) {
			var value = h('span', { class: 'pd-capsule-value', text: '—' });
			topoCaps[key] = value;
			return h('span', { class: 'pd-capsule' }, [
				arrow ? h('span', { class: 'pd-capsule-arrow pd-' + key, text: arrow }) : null,
				h('span', { class: 'pd-capsule-label', text: label }), value
			]);
		};
		var connBar = h('i', { class: 'pd-conn-bar-fill' });
		var connCapsule = h('span', { class: 'pd-capsule' }, [
			h('span', { class: 'pd-capsule-label', text: t('Connections') }),
			(topoCaps.conn = h('span', { class: 'pd-capsule-value', text: '—' })),
			h('span', { class: 'pd-conn-bar' }, [connBar]),
			(topoCaps.connPct = h('span', { class: 'pd-capsule-sub' }))
		]);
		var natCapsule = h('span', { class: 'pd-capsule pd-capsule-nat' }, [
			(topoCaps.nat = h('span', { class: 'pd-capsule-value', text: 'NAT' })),
			h('a', {
				class: 'pd-nat-link', href: natUrl, target: '_blank', rel: 'noopener noreferrer',
				title: t('Open the external NAT test in a new window')
			}, [t('Test NAT'), h('span', { 'aria-hidden': 'true', text: ' ↗' })])
		]);
		var leavesToggleBtn = h('button', {
			class: 'pd-pill-btn pd-leaves-toggle', type: 'button',
			hidden: true, 'aria-expanded': 'false'
		});
		var topoHeadExtra = h('div', { class: 'pd-topo-capsules' }, [
			connCapsule, natCapsule, leavesToggleBtn
		]);
		var topo = card('pd-span-12', t('Network topology'), topoHeadExtra);
		topo.head.querySelector('.pd-card-title').appendChild(
			(topoCaps.linkBadge = badge(t('No data'), 'muted')));
		var topoScroll = h('div', { class: 'pd-topo-scroll' });
		var topoCanvas = h('div', { class: 'pd-topo-canvas' });
		var topoSvg = svgEl('svg', { class: 'pd-topo-svg', 'aria-hidden': 'true' });
		var topoCols = [0, 1, 2, 3].map(function (i) {
			return h('div', { class: 'pd-topo-col pd-topo-col-' + i });
		});
		topoCanvas.appendChild(topoSvg);
		topoCols.forEach(function (c) { topoCanvas.appendChild(c); });
		topoScroll.appendChild(topoCanvas);
		var topoEmpty = emptyState(t('No data'), t('Interface information is unavailable.'));
		topoEmpty.hidden = true;
		topo.body.append(topoScroll, topoEmpty);
		root.appendChild(topo.el);
		var topoNodes = { wan: [], core: null, branches: [], leaves: [] };

		leavesToggleBtn.addEventListener('click', function () {
			state.topoLeavesExpanded = !state.topoLeavesExpanded;
			if (state.model) paintTopology(state.model);
		});
		function paintLeavesToggle(leafView) {
			var collapsible = !!(leafView && leafView.collapsible);
			leavesToggleBtn.hidden = !collapsible;
			leavesToggleBtn.setAttribute('aria-expanded',
				state.topoLeavesExpanded ? 'true' : 'false');
			if (!collapsible) return;
			leavesToggleBtn.textContent = state.topoLeavesExpanded
				? '\u25b4 ' + t('Show less')
				: '\u25be ' + t('Expand') + ' \u00b7 ' + t('+%d more', leafView.hidden);
		}

		/* ----- traffic + resources row ----- */
		var row = h('div', { class: 'pd-row' });
		root.appendChild(row);

		var trafficTabs = {};
		var tabBar = h('div', { class: 'pd-tabs', role: 'tablist' });
		[['wan', 'WAN'], ['lan', 'LAN']].forEach(function (pair) {
			var btn = h('button', {
				class: 'pd-tab', type: 'button', role: 'tab',
				'aria-selected': pair[0] === state.channel ? 'true' : 'false', text: pair[1]
			});
			btn.addEventListener('click', function () {
				if (btn.disabled) return;
				state.channel = pair[0];
				paintTraffic();
			});
			trafficTabs[pair[0]] = btn;
			tabBar.appendChild(btn);
		});
		var traffic = card('pd-traffic', t('Live Traffic'), tabBar);
		var legendDown = h('span', { class: 'pd-legend-value pd-down', text: '—' });
		var legendUp = h('span', { class: 'pd-legend-value pd-up', text: '—' });
		var legendPeak = h('span', { class: 'pd-legend-value pd-peak-value', text: '—' });
		var trafficTotals = h('span', { class: 'pd-traffic-totals' });
		var trafficMeta = h('div', { class: 'pd-traffic-meta' }, [
			h('span', { class: 'pd-legend' }, [
				h('i', { class: 'pd-legend-dot pd-down' }), t('Download'), legendDown
			]),
			h('span', { class: 'pd-legend' }, [
				h('i', { class: 'pd-legend-dot pd-up' }), t('Upload'), legendUp
			]),
			h('span', { class: 'pd-legend pd-legend-peak' }, [
				h('i', { class: 'pd-legend-dot pd-peak-dot' }), t('Peak'), legendPeak
			]),
			trafficTotals
		]);
		var chartWrap = h('div', { class: 'pd-chart-wrap' });
		var chartSvg = svgEl('svg', {
			class: 'pd-chart', viewBox: '0 0 720 200', preserveAspectRatio: 'none',
			role: 'img', 'aria-label': t('Live Traffic')
		});
		var chartTip = h('div', { class: 'pd-chart-tip', hidden: true });
		var chartEmpty = emptyState(t('Waiting for next sample'));
		chartWrap.append(chartSvg, chartTip, chartEmpty);
		traffic.body.append(trafficMeta, chartWrap);
		row.appendChild(traffic.el);

		chartWrap.addEventListener('mousemove', function (ev) {
			var points = state.chartPoints;
			if (!points.length) return;
			var rect = chartWrap.getBoundingClientRect();
			var ratio = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
			var idx = Math.round(ratio * (points.length - 1));
			var p = points[idx];
			if (!p) return;
			chartTip.hidden = false;
			chartTip.textContent = '↓ ' + fmtBytes(p.down, true) + '  ↑ ' + fmtBytes(p.up, true);
			chartTip.style.left = clamp(ratio * 100, 8, 92) + '%';
		});
		chartWrap.addEventListener('mouseleave', function () { chartTip.hidden = true; });

		var resources = card('pd-resources', t('System resources'),
			(topoCaps.resNote = h('span', { class: 'pd-card-note' })));
		var rings = {};
		var ring = function (key, label, kind) {
			var R = 30, CIRC = 2 * Math.PI * R;
			var fg = svgEl('circle', {
				class: 'pd-ring-fg pd-ring-' + kind, cx: 36, cy: 36, r: R,
				'stroke-dasharray': CIRC.toFixed(1), 'stroke-dashoffset': CIRC.toFixed(1)
			});
			var svg = svgEl('svg', { class: 'pd-ring-svg', viewBox: '0 0 72 72', 'aria-hidden': 'true' });
			svg.appendChild(svgEl('circle', { class: 'pd-ring-track', cx: 36, cy: 36, r: R }));
			svg.appendChild(fg);
			var pct = h('div', { class: 'pd-ring-pct', text: '—' });
			var sub = h('div', { class: 'pd-ring-sub' });
			rings[key] = { fg: fg, pct: pct, sub: sub, circ: CIRC };
			return h('div', { class: 'pd-ring pd-hover' }, [
				h('div', { class: 'pd-ring-wrap' }, [svg, pct]),
				h('div', { class: 'pd-ring-label', text: label }), sub
			]);
		};
		var memBar = h('div', { class: 'pd-membar' });
		var memLegend = h('div', { class: 'pd-mem-legend' });
		var resKv = h('ul', { class: 'pd-kv' });
		resources.body.append(
			h('div', { class: 'pd-rings' }, [
				ring('cpu', 'CPU', 'cpu'),
				ring('mem', t('Memory'), 'mem'),
				ring('disk', t('Storage'), 'disk')
			]),
			h('div', { class: 'pd-mem-block' }, [
				h('div', { class: 'pd-mem-head' }, [
					h('span', { text: t('Memory') }),
					(topoCaps.memTotal = h('span', { class: 'pd-card-note' }))
				]),
				memBar, memLegend
			]),
			resKv
		);
		row.appendChild(resources.el);

		function setRing(key, pct, sub) {
			var r = rings[key];
			if (pct == null || !isFinite(pct)) {
				r.pct.textContent = '—';
				r.fg.setAttribute('stroke-dashoffset', r.circ.toFixed(1));
			} else {
				pct = clamp(pct, 0, 100);
				r.pct.textContent = Math.round(pct) + '%';
				r.fg.setAttribute('stroke-dashoffset', (r.circ * (1 - pct / 100)).toFixed(1));
			}
			r.sub.textContent = sub || '';
		}


		/* ----- application traffic (DPI) ----- */
		var appCount = h('span', { class: 'pd-badge pd-badge-info pd-app-count' });
		var appTabs = {};
		var appBar = h('div', { class: 'pd-group-bar', role: 'tablist',
			'aria-label': t('Application categories (inferred)') });
		['all', 'media', 'game', 'social', 'other'].forEach(function (key) {
			var btn = h('button', {
				class: 'pd-group-tab', type: 'button', role: 'tab',
				'aria-selected': key === state.appFilter ? 'true' : 'false',
				text: key === 'all' ? t('All') : appCategoryLabel(key)
			});
			btn.addEventListener('click', function () {
				state.appFilter = key;
				if (state.model) paintApps(state.model);
			});
			appTabs[key] = btn;
			appBar.appendChild(btn);
		});
		var appsCard = card('pd-span-12 pd-apps-card', t('Application traffic (DPI)'), appBar);
		appsCard.head.querySelector('.pd-card-title').appendChild(appCount);
		var appGrid = h('div', { class: 'pd-app-grid' });
		var appEmpty = emptyState(t('No data'), ' ');
		var appNote = h('p', { class: 'pd-note' });
		appsCard.body.append(appGrid, appEmpty, appNote);
		root.appendChild(appsCard.el);

		/* ----- clients ----- */
		var searchInput = h('input', {
			class: 'pd-search-input', type: 'search',
			placeholder: t('Search clients'), 'aria-label': t('Search clients')
		});
		/* status capsule sits right after the title, same segmented
		 * pill style as the access tabs on the right */
		var statusTabs = {};
		var statusBar = h('div', { class: 'pd-group-bar pd-client-status-bar', role: 'tablist',
			'aria-label': t('Clients') });
		['online', 'offline'].forEach(function (key) {
			var btn = h('button', {
				class: 'pd-group-tab', type: 'button', role: 'tab',
				'aria-selected': key === state.clientTab ? 'true' : 'false'
			});
			btn.addEventListener('click', function () {
				state.clientTab = key;
				state.clientBrand = null;
				if (state.model) paintClients(state.model);
			});
			statusTabs[key] = btn;
			statusBar.appendChild(btn);
		});
		var accessTabs = {};
		var accessBar = h('div', { class: 'pd-group-bar', role: 'tablist',
			'aria-label': t('Access') });
		['all', 'wired', 'wifi'].forEach(function (key) {
			var btn = h('button', {
				class: 'pd-group-tab', type: 'button', role: 'tab',
				'aria-selected': key === state.clientAccess ? 'true' : 'false'
			});
			btn.addEventListener('click', function () {
				state.clientAccess = key;
				state.clientBrand = null;
				if (state.model) paintClients(state.model);
			});
			accessTabs[key] = btn;
			accessBar.appendChild(btn);
		});
		var clientsCard = card('pd-span-12 pd-clients-card', t('Clients'),
			h('div', { class: 'pd-clients-tools' }, [
				accessBar,
				h('label', { class: 'pd-search' }, [icon('search'), searchInput])
			]));
		clientsCard.head.insertBefore(statusBar, clientsCard.head.children[1]);
		var clientHead = h('div', { class: 'pd-client-row pd-client-head', 'aria-hidden': 'true' }, [
			h('span', { text: t('Device') + ' / IPv4' }),
			h('span', { text: t('Access') + ' (AP)' }),
			h('span', { class: 'pd-client-rate-head', text: t('Upload') + ' (' + t('Live rate') + ')' }),
			h('span', { class: 'pd-client-rate-head', text: t('Download') + ' (' + t('Live rate') + ')' }),
			h('span', { class: 'pd-client-total-head', text: t('Current-period total') + ' (' + t('Upload') + ' / ' + t('Download') + ')' }),
			h('span', { class: 'pd-client-block-head', text: t('Block internet') })
		]);
		var clientList = h('div', { class: 'pd-client-list' });
		var clientEmpty = emptyState(t('No data'));
		var clientMore = h('div', { class: 'pd-client-more' });
		var clientTrafficNote = h('p', { class: 'pd-note' });
		var clientAccessNote = h('p', { class: 'pd-note' });
		clientsCard.body.append(clientHead, clientList, clientEmpty, clientMore,
			clientAccessNote, clientTrafficNote,
			h('p', { class: 'pd-note', text: t('Grouping is inferred from hostname and MAC OUI brand data; randomised MAC addresses may be misclassified.') + ' ' + t('DHCP leases and host hints. May include offline devices.') }));
		root.appendChild(clientsCard.el);
		searchInput.addEventListener('input', function () {
			state.clientQuery = searchInput.value.trim().toLowerCase();
			if (state.model) paintClients(state.model);
		});
		function setClientGroup(key, access, announce, label) {
			/* topology brand leaves are generated from the brands of
			 * the active clients, so a leaf click filters by that brand
			 * on the online tab with the access filter reset to all;
			 * clicking a status or access tab clears the brand filter */
			state.clientBrand = key;
			state.clientAccess = 'all';
			state.clientTab = access || 'online';
			if (state.model) paintClients(state.model);
			if (clientsCard.el.scrollIntoView)
				clientsCard.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
			if (announce) toast(t('Filtered: %s', label || brandLeafLabel(key)), 'ok');
		}

		/* ----- physical interfaces ----- */
		var portNote = h('span', { class: 'pd-card-note' });
		var portsCard = card('pd-span-12', t('Physical interfaces'), portNote);
		var portGrid = h('div', { class: 'pd-port-grid' });
		var portEmpty = emptyState(t('No data'));
		var usbTitle = h('div', { class: 'pd-usb-title', text: t('USB devices') });
		var usbList = h('div', { class: 'pd-usb-list pd-usb-grid' });
		portsCard.body.append(portGrid, portEmpty, usbTitle, usbList);
		root.appendChild(portsCard.el);

		/* ----- module layout (switches/order live in System → Prism
		 * Theme Settings; this page only applies the saved layout) ----- */
		var MODULES = [
			['hero', t('Router overview')],
			['internet', t('Internet information')],
			['topology', t('Network topology') + ' (LAN / Wi-Fi)'],
			['traffic', t('Live Traffic') + ' (WAN / LAN)'],
			['resources', t('System resources')],
			['apps', t('Application traffic (DPI)')],
			['clients', t('Clients')],
			['ports', t('Physical interfaces') + ' / USB']
		];
		var moduleEls = {
			hero: hero, internet: net.el, topology: topo.el,
			traffic: traffic.el, resources: resources.el,
			apps: appsCard.el, clients: clientsCard.el, ports: portsCard.el
		};
		var defaultModuleLayout = function () {
			return MODULES.map(function (m) { return { key: m[0], on: true }; });
		};
		var loadModuleLayout = function () {
			try {
				var raw = window.localStorage &&
					window.localStorage.getItem('prism.dashboard.modules.v1');
				var parsed = raw ? JSON.parse(raw) : null;
				if (!Array.isArray(parsed)) return defaultModuleLayout();
				var seen = {}, out = [];
				parsed.forEach(function (m) {
					if (m && moduleEls[m.key] && !seen[m.key]) {
						seen[m.key] = true;
						out.push({ key: m.key, on: m.on !== false });
					}
				});
				MODULES.forEach(function (m) {
					if (!seen[m[0]]) out.push({ key: m[0], on: true });
				});
				if (!out.some(function (m) { return m.on; })) return defaultModuleLayout();
				return out;
			} catch (e) { return defaultModuleLayout(); }
		};
		state.moduleLayout = loadModuleLayout();
		function applyModuleLayout() {
			var layout = state.moduleLayout;
			var byKey = {};
			layout.forEach(function (m) { byKey[m.key] = m; });
			MODULES.forEach(function (m) {
				moduleEls[m[0]].hidden = !byKey[m[0]].on;
			});
			row.hidden = !byKey.traffic.on && !byKey.resources.on;
			/* traffic/resources share one row: row sits at whichever of
			 * the two comes first; inside the row they follow the list */
			var order = layout.map(function (m) { return m.key; });
			if (order.indexOf('resources') < order.indexOf('traffic'))
				row.append(resources.el, traffic.el);
			else row.append(traffic.el, resources.el);
			var units = [], rowPlaced = false;
			layout.forEach(function (m) {
				if (m.key === 'traffic' || m.key === 'resources') {
					if (!rowPlaced) { units.push(row); rowPlaced = true; }
				} else units.push(moduleEls[m.key]);
			});
			units.forEach(function (el) { root.appendChild(el); });
			/* keep toast/drawer above the modules */
			root.append(toastEl, drawerBackdrop, drawerEl);
			drawTopology();
		}
		applyModuleLayout();

		/* ---------- painters ---------- */

		function paintHero(model) {
			heroTitle.textContent = model.hostname || model.distribution || 'Prism';
			if (!model.interfaces) setBadge(heroBadge, t('No data'), 'muted');
			else if (model.online) setBadge(heroBadge, t('Online'), 'ok');
			else setBadge(heroBadge, t('Not connected'), 'warn');
			heroSub.textContent = [model.model, model.version, model.kernel ? 'Linux ' + model.kernel : null]
				.filter(Boolean).join(' · ');
			heroStats.uptime.textContent = model.uptime != null ? fmtDuration(model.uptime) : '—';
			heroStats.load.textContent = model.load ? model.load[0].toFixed(2) : '—';
			heroStats.connections.textContent = model.conntrack ? fmtNum(model.conntrack.count) : '—';
			heroStats.gatewayLatency.textContent = model.gatewayLatency
				? model.gatewayLatency.ms + ' ms' : '—';
			heroStats.gatewayLatency.title = model.gatewayLatency
				? [model.gateway || model.gatewayLatency.target,
					model.gatewayLatency.loss != null ? t('Loss') + ' ' + model.gatewayLatency.loss + '%' : null]
					.filter(Boolean).join(' · ')
				: t('No data source');
		}

		function natText(model) {
			if (model.nat === 'private') return t('Double NAT');
			if (model.nat === 'shared') return t('CGNAT');
			if (model.nat === 'public') return t('NAT type not tested');
			return null;
		}

		function paintInternet(model) {
			var has = !!model.interfaces;
			netGrid.hidden = !has;
			netEmpty.hidden = has;
			if (!has) { netNote.textContent = ''; return; }
			var wan = model.wan;
			var dev = wan && (wan.l3_device || wan.device);
			netNote.textContent = wan
				? [dev, natText(model), model.wanLines.length > 1 ? '+' + (model.wanLines.length - 1) + ' WAN' : null]
					.filter(Boolean).join(' · ')
				: '';
			if (!wan) {
				Object.keys(netTiles).forEach(function (k) {
					netTiles[k].value.textContent = '—';
					netTiles[k].sub.textContent = '';
				});
				netTiles.proto.value.textContent = t('Not connected');
				copyValues.wan4 = copyValues.gateway = null;
				netTiles.gatewayLatency.value.textContent = '—';
				netTiles.gatewayLatency.sub.textContent = t('No data source');
				return;
			}
			var proto = protoLabel(wan.proto);
			setChildren(netTiles.proto.value,
				h('span', { class: 'pd-dot ' + (wan.up ? 'pd-dot-ok' : 'pd-dot-off') }),
				document.createTextNode(proto || wan.interface));
			netTiles.proto.sub.textContent = wan.up ? t('Connected') : t('Not connected');

			var v4 = model.wanV4[0];
			copyValues.wan4 = v4 ? v4.address : null;
			netTiles.wan4.value.textContent = v4 ? v4.address : '—';
			netTiles.wan4.sub.textContent = v4
				? [v4.mask != null ? '/' + v4.mask : null,
					model.nat === 'private' ? t('Private') : model.nat === 'shared' ? t('CGNAT') : null,
					model.wanV4.length > 1 ? '+' + (model.wanV4.length - 1) : null]
					.filter(Boolean).join(' · ')
				: t('No data');

			copyValues.gateway = model.gateway;
			netTiles.gateway.value.textContent = model.gateway || '—';
			netTiles.gateway.sub.textContent = model.gateway6
				? 'IPv6 · ' + model.gateway6
				: model.gateway ? '' : t('No default route');

			if (sigChanged(netTiles.dns.value, model.dns.join(',')))
			netTiles.dns.value.replaceChildren.apply(netTiles.dns.value,
				model.dns.length ? model.dns.slice(0, 2).map(function (server) {
					var chip = h('button', { class: 'pd-chip', type: 'button', title: t('Copy') },
						[server]);
					chip.addEventListener('click', function () {
						if (navigator.clipboard && navigator.clipboard.writeText)
							navigator.clipboard.writeText(server).then(function () {
								toast(t('Copied') + ' ' + server, 'ok');
							}, function () {});
					});
					return chip;
				}) : [document.createTextNode('—')]);
			netTiles.dns.sub.textContent = model.dns.length > 2 ? '+' + (model.dns.length - 2) : '';

			var v6 = model.wanV6[0];
			netTiles.wan6.value.textContent = v6 ? v6.address : '—';
			netTiles.wan6.value.title = v6 ? v6.address : '';
			netTiles.wan6.sub.textContent = model.prefixes.length
				? 'PD ' + model.prefixes[0]
				: v6 && v6.mask != null ? '/' + v6.mask : t('No data');

			setChildren(netTiles.gatewayLatency.value,
				h('span', { class: 'pd-lat-badge' + (model.gatewayLatency ? '' : ' pd-lat-none'),
					text: model.gatewayLatency ? model.gatewayLatency.ms + ' ms' : '—' }),
				model.gatewayLatency && model.gatewayLatency.loss != null
					? h('span', { class: 'pd-tile-side', text: model.gatewayLatency.loss + '% ' + t('Loss') }) : null);
			netTiles.gatewayLatency.sub.textContent = model.gatewayLatency ? '' : t('No data source');

		}

		function topoNode(kind, title, badgeText, badgeKind, lines) {
			var el = h('div', { class: 'pd-node pd-hover pd-node-' + kind }, [
				h('div', { class: 'pd-node-head' }, [
					h('span', { class: 'pd-dot pd-dot-' + kind }),
					h('span', { class: 'pd-node-title', text: title }),
					badgeText ? badge(badgeText, badgeKind) : null
				])
			].concat(lines.filter(Boolean).map(function (line) {
				return h('div', { class: 'pd-node-line', text: line });
			})));
			return el;
		}

		function paintTopology(model) {
			var wanCh = state.channels.wan;
			if (model.conntrack) {
				topoCaps.conn.textContent = fmtNum(model.conntrack.count);
				var pct = model.conntrack.max ? model.conntrack.count / model.conntrack.max * 100 : null;
				connBar.style.width = pct != null ? clamp(pct, 0, 100).toFixed(1) + '%' : '0';
				topoCaps.connPct.textContent = pct != null ? pct.toFixed(1) + '%' : '';
				connCapsule.title = model.conntrack.max
					? t('Connections') + ' ' + t('of %s max', fmtNum(model.conntrack.max)) : '';
			} else {
				topoCaps.conn.textContent = '—';
				connBar.style.width = '0';
				topoCaps.connPct.textContent = '';
			}
			topoCaps.nat.textContent = natText(model) || 'NAT';
			setBadge(topoCaps.linkBadge,
				!model.interfaces ? t('No data') : model.online ? t('Connected') : t('Not connected'),
				!model.interfaces ? 'muted' : model.online ? 'ok' : 'warn');

			var has = !!model.interfaces;
			topoScroll.hidden = !has;
			topoEmpty.hidden = has;
			if (!has) {
				paintLeavesToggle(null);
				topoNodes = { wan: [], core: null, branches: [], leaves: [] };
				return;
			}

			/* column 1: WAN line(s) */
			var wanItems = model.wanLines.length ? model.wanLines.slice(0, 3) : [null];
			keyed(topoCols[0], wanItems,
				function (i) { return i ? i.interface : 'none'; },
				function () { return h('div', { class: 'pd-node-slot' }); },
				function (slot, i) {
					var node;
					if (!i) {
						node = topoNode('wan', 'WAN', t('Not connected'), 'warn', [t('No data')]);
					} else {
						var addrs = ifaceAddrs(i, 'ipv4-address');
						var addr = addrs[0]
							? addrs[0].address + (addrs[0].mask != null ? '/' + addrs[0].mask : '')
							: (ifaceAddrs(i, 'ipv6-address')[0] || {}).address || '—';
						node = topoNode('wan',
							'WAN' + (protoLabel(i.proto) ? ' · ' + protoLabel(i.proto) : ''),
							i.up ? t('Connected') : t('Not connected'), i.up ? 'ok' : 'warn',
							[addr, [i.interface, i.l3_device || i.device].filter(Boolean).join(' · ')]);
					}
					if (sigChanged(slot, node.textContent)) slot.replaceChildren(node);
					slot._pdNode = slot.firstChild;
				});
			topoNodes.wan = Array.prototype.map.call(topoCols[0].children, function (s) { return s._pdNode; });

			/* column 2: core */
			var lanAddr = model.lan ? ifaceAddrs(model.lan, 'ipv4-address')[0] : null;
			var core = h('div', { class: 'pd-node pd-node-core pd-hover' }, [
				h('div', { class: 'pd-core-head' }, [
					h('div', { class: 'pd-core-logo' }, [icon('router')]),
					h('div', { class: 'pd-core-text' }, [
						h('div', { class: 'pd-node-title', text: model.hostname || t('Router core') }),
						h('div', { class: 'pd-core-addr', text: lanAddr
							? lanAddr.address + (lanAddr.mask != null ? '/' + lanAddr.mask : '') : '—' })
					])
				]),
				h('div', { class: 'pd-node-line', text:
					[model.model, model.target !== model.model ? model.target : null]
						.filter(Boolean).join(' · ') || t('No data') })
			]);
			if (sigChanged(topoCols[1], core.textContent)) topoCols[1].replaceChildren(core);
			core = topoCols[1].firstChild;
			topoNodes.core = core;

			/* columns 3-4: LAN / Wi-Fi branches and the one merged
			 * brand-leaf group both branches link into */
			var branches = topologyBranches(model, isActiveClient);

			keyed(topoCols[2], branches,
				function (b) { return b.key; },
				function () { return h('div', { class: 'pd-node-slot' }); },
				function (slot, b) {
					var node = topoNode(b.kind, b.title, b.badge, b.badgeKind, b.lines);
					if (sigChanged(slot, node.textContent)) slot.replaceChildren(node);
					slot._pdNode = slot.firstChild;
					slot._pdKind = b.kind;
				});
			var leafView = visibleTopologyLeaves(
				topologyLeaves(model, isActiveClient), state.topoLeavesExpanded);
			paintLeavesToggle(leafView);
			var leafItems = leafView.leaves;
			keyed(topoCols[3], [leafItems],
				function () { return 'leaves'; },
				function () { return h('div', { class: 'pd-leaf-group' }); },
				function (group, leaves) {
					keyed(group, leaves,
						function (leaf) { return leaf.group || leaf.title; },
						function () {
							var leafEl = h('div', { class: 'pd-leaf pd-hover' });
							var activate = function () {
								if (leafEl.dataset.group)
									setClientGroup(leafEl.dataset.group, leafEl.dataset.access, true, leafEl.dataset.label);
							};
							leafEl.addEventListener('click', activate);
							leafEl.addEventListener('keydown', function (ev) {
								if ((ev.key === 'Enter' || ev.key === ' ') &&
									leafEl.dataset.group) {
									ev.preventDefault();
									activate();
								}
							});
							return leafEl;
						},
						function (leafEl, leaf) {
							if (leaf.group) {
								leafEl.dataset.group = leaf.group;
								leafEl.dataset.label = leaf.title;
								leafEl.dataset.access = leaf.access || 'all';
								leafEl.classList.add('pd-leaf-link');
								leafEl.setAttribute('role', 'button');
								leafEl.setAttribute('tabindex', '0');
								leafEl.title = t('Filtered: %s', leaf.title);
							} else {
								delete leafEl.dataset.group;
								delete leafEl.dataset.label;
								delete leafEl.dataset.access;
								leafEl.classList.remove('pd-leaf-link');
								leafEl.removeAttribute('role');
								leafEl.removeAttribute('tabindex');
								leafEl.title = '';
							}
							var glyph = leaf.glyph || {};
							if (!sigChanged(leafEl, [leaf.title, leaf.sub, leaf.group,
								glyph.p, glyph.m, glyph.bg].join('|'))) return;
							setChildren(leafEl,
								h('span', { class: 'pd-leaf-main' }, [
									glyphAvatar(leaf.glyph, leaf.brand || leaf.title, leaf.iconGroup),
									h('span', { class: 'pd-leaf-title', text: leaf.title })
								]),
								leaf.sub ? h('span', { class: 'pd-leaf-sub', text: leaf.sub }) : null);
						});
				});
			topoNodes.branches = Array.prototype.map.call(topoCols[2].children, function (slot) {
				return { el: slot._pdNode, kind: slot._pdKind };
			});
			var leafGroup = topoCols[3].children[0];
			topoNodes.leaves = leafGroup
				? Array.prototype.slice.call(leafGroup.children) : [];
			drawTopology();
		}

		var rafPending = false;
		function drawTopology() {
			if (rafPending || state.destroyed) return;
			rafPending = true;
			var run = function () {
				rafPending = false;
				if (state.destroyed || topoScroll.hidden) return;
				var canvasRect = topoCanvas.getBoundingClientRect();
				if (!canvasRect.width) return;
				topoSvg.setAttribute('viewBox', '0 0 ' + canvasRect.width + ' ' + canvasRect.height);
				var center = function (el, side) {
					var r = el.getBoundingClientRect();
					return {
						x: (side === 'left' ? r.left : r.right) - canvasRect.left,
						y: r.top + r.height / 2 - canvasRect.top
					};
				};
				var links = [];
				if (topoNodes.core) {
					topoNodes.wan.forEach(function (n) {
						if (n) links.push({ from: center(n, 'right'), to: center(topoNodes.core, 'left'), kind: 'wan' });
					});
					topoNodes.branches.forEach(function (b) {
						links.push({ from: center(topoNodes.core, 'right'), to: center(b.el, 'left'), kind: b.kind });
						/* both branches flow into the same merged
						 * brand leaves, so the LAN and Wi-Fi streams
						 * cross on their way to each leaf */
						topoNodes.leaves.forEach(function (leaf) {
							links.push({ from: center(b.el, 'right'), to: center(leaf, 'left'), kind: b.kind, leaf: true });
						});
					});
				}
				var down = state.channels.wan.down || 0;
				var speed = down > 5 * 1024 * 1024 ? '0.7s' : down > 512 * 1024 ? '1.2s'
					: down > 0 ? '1.8s' : '2.6s';
				topoSvg.style.setProperty('--pd-flow-speed', speed);
				topoSvg.replaceChildren.apply(topoSvg, links.map(function (link, idx) {
					var dx = Math.max(24, Math.abs(link.to.x - link.from.x) / 2);
					var d = 'M' + link.from.x + ' ' + link.from.y +
						' C' + (link.from.x + dx) + ' ' + link.from.y + ', ' +
						(link.to.x - dx) + ' ' + link.to.y + ', ' + link.to.x + ' ' + link.to.y;
					var g = svgEl('g', { class: 'pd-link pd-link-' + link.kind + (link.leaf ? ' pd-link-leaf' : '') });
					g.appendChild(svgEl('path', { class: 'pd-link-base', d: d }));
					g.appendChild(svgEl('path', { class: 'pd-link-stream', d: d }));
					/* opacity starts at 0 and is animated in by SMIL in
					 * lockstep with the motion: where animateMotion has
					 * not started (or is unsupported) the dot would
					 * otherwise sit glowing at the canvas origin (0,0),
					 * the stray blob at the card's top-left corner. */
					var dotDur = (2.6 + (idx % 4) * 0.45) + 's';
					var dot = svgEl('circle', { class: 'pd-link-dot', r: link.leaf ? 2.4 : 3, opacity: 0 });
					var motion = svgEl('animateMotion', {
						dur: dotDur, repeatCount: 'indefinite',
						path: d, keyPoints: '0;1;0', keyTimes: '0;0.5;1', calcMode: 'linear'
					});
					dot.appendChild(motion);
					dot.appendChild(svgEl('animate', {
						attributeName: 'opacity', values: '0;1;1',
						keyTimes: '0;0.03;1', dur: dotDur, repeatCount: 'indefinite'
					}));
					g.appendChild(dot);
					return g;
				}));
			};
			if (window.requestAnimationFrame) window.requestAnimationFrame(run);
			else run();
		}

		function paintTraffic() {
			var model = state.model;
			Object.keys(trafficTabs).forEach(function (key) {
				var available = model ? !!trafficSource(model, key) : false;
				trafficTabs[key].disabled = !available;
				trafficTabs[key].title = available ? '' : t('No data source');
				trafficTabs[key].classList.toggle('pd-tab-active', key === state.channel);
				trafficTabs[key].setAttribute('aria-selected', key === state.channel ? 'true' : 'false');
			});
			if (model && !trafficSource(model, state.channel)) {
				var fallback = ['wan', 'lan'].filter(function (key) {
					return trafficSource(model, key);
				})[0];
				if (fallback && fallback !== state.channel) {
					state.channel = fallback;
					paintTraffic();
					return;
				}
			}
			var ch = state.channels[state.channel];
			legendDown.textContent = ch.down != null ? fmtBytes(ch.down, true) : '—';
			legendUp.textContent = ch.up != null ? fmtBytes(ch.up, true) : '—';
			/* peak of the plotted history — the same value the chart's
			 * y-axis label shows (drawChart's max before headroom) */
			var peakPoints = ch.history.filter(function (p) {
				return p.down != null || p.up != null;
			});
			var peak = 0;
			peakPoints.forEach(function (p) {
				peak = Math.max(peak, p.down || 0, p.up || 0);
			});
			legendPeak.textContent = peakPoints.length >= 2
				? fmtBytes(peak, true) : '—';
			trafficTotals.textContent = ch.totalDown != null
				? t('Since boot') + ' ↓ ' + fmtBytes(ch.totalDown) + ' / ↑ ' + fmtBytes(ch.totalUp) +
					(ch.dev ? ' · ' + ch.dev : '')
				: '';
			drawChart(ch);
		}

		function drawChart(ch) {
			var points = ch.history.filter(function (p) { return p.down != null || p.up != null; });
			state.chartPoints = points;
			var hasSource = state.model && trafficSource(state.model, state.channel);
			chartEmpty.hidden = points.length >= 2;
			chartEmpty.querySelector('.pd-empty-title').textContent = !hasSource
				? t('No data source') : t('Waiting for next sample');
			chartSvg.replaceChildren();
			if (points.length < 2) return;
			var W = 720, H = 200, PAD = 8;
			var max = 0;
			points.forEach(function (p) { max = Math.max(max, p.down || 0, p.up || 0); });
			max = max > 0 ? max * 1.15 : 1024;
			var x = function (i) { return PAD + i / (points.length - 1) * (W - PAD * 2); };
			var y = function (v) { return H - PAD - clamp((v || 0) / max, 0, 1) * (H - PAD * 2); };
			[0.25, 0.5, 0.75].forEach(function (f) {
				chartSvg.appendChild(svgEl('line', {
					class: 'pd-chart-grid', x1: 0, x2: W, y1: H * f, y2: H * f
				}));
			});
			[['down', 'pd-chart-down'], ['up', 'pd-chart-up']].forEach(function (pair) {
				var pts = points.map(function (p, i) { return [x(i), y(p[pair[0]])]; });
				var line = smoothPath(pts);
				chartSvg.appendChild(svgEl('path', {
					class: pair[1] + '-area',
					d: line + ' L' + x(points.length - 1).toFixed(1) + ' ' + H + ' L' + x(0).toFixed(1) + ' ' + H + ' Z'
				}));
				chartSvg.appendChild(svgEl('path', { class: pair[1], d: line }));
				var last = pts[pts.length - 1];
				chartSvg.appendChild(svgEl('circle', {
					class: 'pd-chart-dot pd-chart-dot-' + pair[0],
					cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 3.5
				}));
			});
		}

		function paintResources(model) {
			topoCaps.resNote.textContent = model.cpu && model.cpu.cores
				? t('%d cores', model.cpu.cores) : '';
			setRing('cpu', state.cpuPct,
				state.cpuPct != null ? (model.cpu && model.cpu.cores ? t('%d cores', model.cpu.cores) : '')
					: model.cpu ? t('Waiting for next sample') : t('No data'));
			var mem = model.memory;
			if (mem) {
				var avail = mem.available != null ? mem.available
					: mem.free + mem.buffered + mem.cached;
				var used = clamp(mem.total - avail, 0, mem.total);
				var cache = clamp(Math.min(mem.total - used, mem.buffered + mem.cached), 0, mem.total);
				var free = clamp(mem.total - used - cache, 0, mem.total);
				setRing('mem', used / mem.total * 100, fmtPair(used, mem.total));
				topoCaps.memTotal.textContent = fmtBytes(mem.total);
				var segments = [[used, 'used', t('Used')], [cache, 'cache', t('Cache')], [free, 'free', t('Free')]];
				memBar.replaceChildren.apply(memBar, segments.map(function (s) {
					return h('i', {
						class: 'pd-mem-seg pd-mem-' + s[1],
						style: 'flex-basis:' + (s[0] / mem.total * 100).toFixed(2) + '%'
					});
				}));
				memLegend.replaceChildren.apply(memLegend, segments.map(function (s) {
					return h('span', { class: 'pd-mem-legend-item' }, [
						h('i', { class: 'pd-mem-dot pd-mem-' + s[1] }),
						s[2] + ' ' + fmtBytes(s[0])
					]);
				}));
			} else {
				setRing('mem', null, t('No data'));
				topoCaps.memTotal.textContent = '';
				memBar.replaceChildren();
				memLegend.replaceChildren();
			}
			if (model.storage) {
				setRing('disk', model.storage.used / model.storage.total * 100,
					fmtPair(model.storage.used, model.storage.total));
			} else setRing('disk', null, t('No data'));

			var rows = [];
			if (model.load) {
				rows.push([t('Load average'), model.load.slice(0, 3).map(function (v) {
					return v.toFixed(2);
				}).join(' / ')]);
			}
			if (model.uptime != null) rows.push([t('Uptime'), fmtDuration(model.uptime)]);
			if (mem && mem.swapTotal > 0) {
				rows.push([t('Swap'), fmtPair(mem.swapTotal - (mem.swapFree || 0), mem.swapTotal)]);
			}
			if (model.conntrack) {
				rows.push([t('Connections'), fmtNum(model.conntrack.count) +
					(model.conntrack.max ? ' ' + t('of %s max', fmtNum(model.conntrack.max)) : '')]);
			}
			/* temperature rows (thermal / hwmon sensors) */
			if (model.temperatures && model.temperatures.length) {
				var sensorItems = null;
				if (window.Carbon && window.Carbon.fmt &&
					typeof window.Carbon.fmt.sensors === 'function') {
					try { sensorItems = window.Carbon.fmt.sensors(model.temperatures); }
					catch (e) { sensorItems = null; }
				}
				model.temperatures.slice(0, 4).forEach(function (sensor, idx) {
					var label = sensorItems && sensorItems[idx] && sensorItems[idx].label
						? sensorItems[idx].label : sensor.name;
					rows.push([t('Temperature') + (label ? ' · ' + label : ''),
						sensor.celsius.toFixed(1) + ' °C']);
				});
			} else {
				rows.push([t('Temperature'), t('No data source')]);
			}
			if (!rows.length) rows.push([t('System resources'), t('No data')]);
			keyed(resKv, rows,
				function (r) { return r[0]; },
				function () { return h('li', { class: 'pd-kv-row' }); },
				function (li, r) {
					if (!sigChanged(li, r[0] + '|' + r[1])) return;
					setChildren(li,
						h('span', { class: 'pd-kv-label', text: r[0] }),
						h('span', { class: 'pd-kv-value', text: r[1] }));
				});
		}

		/* mini waveform for one direction; points are sampled averages */
		function sparkline(points, kind) {
			var W = 72, H = 22;
			var svg = svgEl('svg', {
				class: 'pd-spark pd-spark-' + kind, viewBox: '0 0 ' + W + ' ' + H,
				preserveAspectRatio: 'none', 'aria-hidden': 'true'
			});
			var values = (points || []).map(function (pt) { return pt[kind]; })
				.filter(function (v) { return v != null; });
			if (values.length < 2) {
				svg.appendChild(svgEl('line', {
					class: 'pd-spark-flat', x1: 0, x2: W, y1: H - 2, y2: H - 2
				}));
				return svg;
			}
			var max = Math.max.apply(null, values.concat([1])) * 1.15;
			var line = smoothPath(values.map(function (v, i) {
				return [i / (values.length - 1) * (W - 2) + 1,
					H - 2 - clamp(v / max, 0, 1) * (H - 5)];
			}));
			svg.appendChild(svgEl('path', {
				class: 'pd-spark-area',
				d: line + ' L' + (W - 1) + ' ' + H + ' L1 ' + H + ' Z'
			}));
			svg.appendChild(svgEl('path', { class: 'pd-spark-line', d: line }));
			return svg;
		}

		function blockSwitch(c, compact) {
			var mac = c.mac;
			var blocked = !!(mac && state.blocks && state.blocks[mac]);
			var pending = !!(mac && state.blockPending[mac]);
			var btn = h('button', {
				class: 'pd-switch' + (blocked ? ' pd-switch-on' : '') +
					(pending ? ' pd-switch-pending' : ''),
				type: 'button', role: 'switch',
				'aria-checked': blocked ? 'true' : 'false',
				'aria-label': t('Block internet') + ' · ' + displayName(c),
				title: !mac ? t('No MAC address')
					: blocked ? t('Blocked') : t('Block internet')
			}, [h('span', { class: 'pd-switch-track' }, [h('span', { class: 'pd-switch-knob' })])]);
			if (!mac || pending) btn.disabled = true;
			btn.addEventListener('click', function (ev) {
				ev.stopPropagation();
				toggleBlock(c);
			});
			if (compact) return btn;
			return h('span', { class: 'pd-block-cell' }, [
				h('span', { class: 'pd-block-label' + (blocked ? ' pd-blocked' : ''),
					text: blocked ? t('Blocked') : t('Normal') }),
				btn
			]);
		}

		/* Optimistic toggle against rpcd luci.prism_dashboard
		 * set_client_block { mac, blocked }. Any failure — rejected call,
		 * { error } reply, or no backend action at all — rolls the switch
		 * back and toasts; the UI never claims a block that did not happen. */
		function toggleBlock(c) {
			var mac = c.mac;
			if (!mac || state.blockPending[mac]) return;
			var previous = !!(state.blocks && state.blocks[mac]);
			var next = !previous;
			if (!state.blocks) state.blocks = Object.create(null);
			state.blocks[mac] = next;
			state.blockPending[mac] = true;
			if (state.model) { paintClients(state.model); paintDrawer(); }
			var settle = function (ok) {
				delete state.blockPending[mac];
				if (!ok) state.blocks[mac] = previous;
				if (state.destroyed) return;
				if (state.model) { paintClients(state.model); paintDrawer(); }
				if (ok) toast(next
					? t('Internet access blocked for %s.', displayName(c))
					: t('Internet access restored for %s.', displayName(c)), 'ok');
				else toast(t('Could not change internet access for %s. The previous state was restored.',
					displayName(c)), 'error');
			};
			if (!actions.setClientBlock) {
				setTimeout(function () { settle(false); }, 0);
				return;
			}
			var result;
			try { result = actions.setClientBlock(mac, next); }
			catch (e) { settle(false); return; }
			Promise.resolve(result).then(function (res) {
				settle(!(res && (res.error || res.ok === false)));
			}, function () { settle(false); });
		}

		function glyphAvatar(g, brand, group) {
			if (g && (g.p || g.m)) {
				var el = h('span', {
					class: 'pd-avatar pd-avatar-brand' + (g.inv ? ' pd-avatar-inv' : ''),
					title: brand || ''
				});
				if (g.bg) el.style.setProperty('--pd-brand-bg', g.bg);
				if (g.fg) el.style.setProperty('--pd-brand-fg', g.fg);
				if (g.p) {
					var svg = svgEl('svg', { class: 'pd-brand-logo', viewBox: '0 0 24 24', 'aria-hidden': 'true' });
					svg.appendChild(svgEl('path', { d: g.p }));
					el.appendChild(svg);
				} else {
					el.appendChild(h('b', { class: 'pd-brand-mono', text: g.m }));
				}
				return el;
			}
			return h('span', { class: 'pd-avatar pd-avatar-' + (group || 'pc') },
				[icon(group === 'apple' ? 'phone' : group === 'xiaomi' ? 'router' : 'monitor')]);
		}

		/* Real brand glyph for a DPI app when brands.js carries one
		 * (APP_DATA: Simple Icons, plus Font Awesome brands for the
		 * ones Simple Icons dropped — Microsoft/Windows, Xbox,
		 * Slack, Amazon, LinkedIn, Skype…); monogram otherwise.
		 * Font Awesome paths carry their own viewBox in `v`. */
		function appGlyph(a) {
			var C = window.Carbon;
			var g = C && a && C.APP_DATA && C.APP_DATA[a.key];
			if (g && g.p) return g;
			/* keys shared with the device-brand table (Apple, Google,
			 * Samsung, Sony…) reuse that glyph instead of duplicating
			 * the path in APP_DATA */
			var b = C && a && C.BRAND_DATA && C.BRAND_DATA.brands &&
				C.BRAND_DATA.brands[a.key];
			return b && b.p ? b : null;
		}
		function appGlyphPath(a) {
			var g = appGlyph(a);
			return g ? g.p : null;
		}
		/* returns one node (glyph svg or monogram): callers wrap it
		 * in a children array or pass it to setChildren directly —
		 * returning an array here stringified to
		 * "[object SVGSVGElement]" in the app drawer */
		function appIconContent(a) {
			var g = appGlyph(a);
			if (!g) return h('b', { class: 'pd-app-mono', text: a.mono });
			var svg = svgEl('svg', { class: 'pd-app-logo', viewBox: g.v || '0 0 24 24', 'aria-hidden': 'true' });
			svg.appendChild(svgEl('path', { d: g.p }));
			return svg;
		}
		function brandAvatar(c) {
			return glyphAvatar(c.brandGlyph, c.brand, c.group);
		}
		function isActiveClient(c) {
			if (c.active) return true;
			var rate = c.mac ? state.clientRates[c.mac] : null;
			return !!(rate && (rate.up > 0 || rate.down > 0));
		}
		function paintClients(model) {
			var allClients = model.clients;
			var onlineClients = allClients ? allClients.filter(isActiveClient) : null;
			var offlineClients = allClients ? allClients.filter(function (c) {
				return !isActiveClient(c);
			}) : null;
			/* online/offline capsule next to the title, with counts;
			 * the offline tab lists the inactive devices (bare leases /
			 * host hints with no station, FDB, ARP or traffic evidence) */
			['online', 'offline'].forEach(function (key) {
				var n = key === 'online'
					? (onlineClients ? onlineClients.length : 0)
					: (offlineClients ? offlineClients.length : 0);
				var btn = statusTabs[key];
				btn.textContent = (key === 'online'
					? t('Online devices') : t('Offline devices')) +
					' (' + n + ')';
				btn.classList.toggle('pd-group-tab-active', key === state.clientTab);
				btn.setAttribute('aria-selected', key === state.clientTab ? 'true' : 'false');
			});
			var clients = state.clientTab === 'offline' ? offlineClients : onlineClients;
			/* access tabs on the right count within the selected
			 * online/offline set; unknown access only shows under all */
			['all', 'wired', 'wifi'].forEach(function (key) {
				var n = clients ? clients.filter(function (c) {
					return key === 'all' || (c.access && c.access.kind === key);
				}).length : 0;
				var btn = accessTabs[key];
				btn.textContent = (key === 'all' ? t('All clients')
					: key === 'wired' ? t('Wired clients')
					: t('Wireless clients')) + ' (' + n + ')';
				btn.classList.toggle('pd-group-tab-active', key === state.clientAccess);
				btn.setAttribute('aria-selected', key === state.clientAccess ? 'true' : 'false');
			});
			var query = state.clientQuery;
			var filtered = clients ? clients.filter(function (c) {
				if (state.clientAccess !== 'all' &&
					(!c.access || c.access.kind !== state.clientAccess)) return false;
				if (state.clientBrand && clientBrandKey(c) !== state.clientBrand) return false;
				if (!query) return true;
				return [displayName(c), c.name, c.ip, c.ip6, c.mac, c.brand].some(function (v) {
					return v && v.toLowerCase().indexOf(query) >= 0;
				});
			}) : [];
			var shown = filtered.slice(0, maxClients);
			clientHead.hidden = !shown.length;
			clientEmpty.hidden = shown.length > 0;
			clientEmpty.querySelector('.pd-empty-title').textContent = !allClients
				? t('No data') : (query || state.clientTab === 'offline' || state.clientAccess !== 'all' || state.clientBrand)
					? t('No matching devices') : t('No devices yet');
			clientMore.textContent = filtered.length > shown.length
				? t('+%d more', filtered.length - shown.length) : '';
			clientAccessNote.textContent = (hasEnabledAp(model) || hasApReport(model)) ? ''
				: t('This router has no enabled Wi-Fi of its own: clients arriving over LAN may be wired or on a downstream AP, and the two cannot be told apart here.');
			clientAccessNote.hidden = !clientAccessNote.textContent;
			var meta = state.trafficMeta;
			clientTrafficNote.textContent = meta && meta.available
				? t('Per-client rates are averages over the last %s from %s; totals cover the current accounting period, not today.',
					meta.windowSec ? meta.windowSec + ' s' : (meta.interval || '—') + ' s',
					meta.source)
				: t('No per-client traffic source (nlbwmon, nft counters or conntrack accounting). Rates and totals are unavailable.');
			keyed(clientList, shown,
				function (c) { return c.key; },
				function () {
					var row = h('div', { class: 'pd-client-row pd-hover', tabindex: '0', role: 'button' });
					row.addEventListener('click', function (ev) {
						if (ev.target.closest && ev.target.closest('.pd-copy')) return;
						if (row.dataset.key) openDrawer('client', row.dataset.key);
					});
					row.addEventListener('keydown', function (ev) {
						if ((ev.key === 'Enter' || ev.key === ' ') && row.dataset.key) {
							ev.preventDefault();
							openDrawer('client', row.dataset.key);
						}
					});
					return row;
				},
				function (row, c) {
					row.dataset.key = c.key;
					var name = displayName(c);
					var remark = remarkFor(c);
					var rate = c.mac ? state.clientRates[c.mac] : null;
					var totals = c.mac && model.deviceTraffic
						? model.deviceTraffic.counters[c.mac] : null;
					var history = c.mac ? state.clientHistory[c.mac] || [] : [];
					var blocked = !!(c.mac && state.blocks && state.blocks[c.mac]);
					var sig = [name, remark, c.name, c.ip, c.ip6, c.mac, c.group, c.brand, c.brandKey,
						c.access.kind, c.access.label, c.access.sub,
						rate ? Math.round(rate.up) + '/' + Math.round(rate.down) : '-',
						history.length,
						totals ? fmtBytes(totals.up) + '/' + fmtBytes(totals.down) : '-',
						blocked, !!(c.mac && state.blockPending[c.mac])].join('|');
					if (!sigChanged(row, sig)) return;
					row.classList.toggle('pd-client-blocked', blocked);
					var rateCell = function (kind) {
						return h('span', { class: 'pd-client-rate' }, [
							sparkline(history, kind),
							h('span', { class: 'pd-client-rate-value pd-' + (kind === 'down' ? 'down' : 'up'),
								text: rate ? fmtBytes(rate[kind], true) : '—' })
						]);
					};
					setChildren(row,
						h('span', { class: 'pd-client-main' }, [
							brandAvatar(c),
							h('span', { class: 'pd-client-text' }, [
								h('span', { class: 'pd-client-name', text: name, title: name }),
								h('span', { class: 'pd-client-sub pd-client-ip-line' }, [
									(c.ip || c.ip6 || c.mac || ''),
									c.ip ? copyButton(function () { return c.ip; }, 'IPv4') : null,
									(remark && c.name) || c.brand
										? h('span', { class: 'pd-client-brand',
											text: '· ' + ((remark && c.name) ? c.name : c.brand) }) : null
								])
							]),
							blocked ? badge(t('Blocked'), 'warn') : null
						]),
						h('span', { class: 'pd-client-access' }, [
							h('span', { class: 'pd-access-label' }, [
								icon(c.access.kind === 'wifi' ? 'wifi'
									: c.access.kind === 'wired' ? 'cable' : 'users'),
								c.access.label
							]),
							c.access.sub ? h('span', { class: 'pd-client-sub' + (/dBm/.test(c.access.sub) ? ' pd-signal' : ''), text: c.access.sub }) : null
						]),
						rateCell('up'),
						rateCell('down'),
						h('span', { class: 'pd-client-total', title: t('Current-period total') },
							totals ? [
								h('span', { class: 'pd-up', text: '↑ ' + fmtBytes(totals.up) }),
								h('span', { class: 'pd-down', text: '↓ ' + fmtBytes(totals.down) })
							] : ['—']),
						blockSwitch(c)
					);
				});
		}

		function paintPorts(model) {
			var ports = model.ports;
			var connected = ports ? ports.filter(function (p) { return p.carrier; }).length : 0;
			portNote.textContent = ports && ports.length
				? t('%d / %d connected', connected, ports.length) : '';
			portEmpty.hidden = !!(ports && ports.length);
			portEmpty.querySelector('.pd-empty-title').textContent = ports
				? t('No physical interfaces found') : t('No data');
			keyed(portGrid, ports || [],
				function (p) { return p.name; },
				function () {
					var tileEl = h('button', {
						class: 'pd-port pd-hover', type: 'button'
					});
					tileEl.addEventListener('click', function () {
						if (tileEl.dataset.name) openDrawer('port', tileEl.dataset.name);
					});
					return tileEl;
				},
				function (tileEl, p) {
					tileEl.dataset.name = p.name;
					tileEl.title = t('Interface details') + ' · ' + p.name;
					tileEl.classList.toggle('pd-port-down', p.carrier === false);
					var sig = [p.name, p.role, p.carrier, p.speed, p.usb,
						p.counters ? fmtBytes(p.counters.rx) + fmtBytes(p.counters.tx) : p.mac].join('|');
					if (!sigChanged(tileEl, sig)) return;
					setChildren(tileEl,
						h('div', { class: 'pd-port-head' }, [
							h('span', { class: 'pd-port-icon' }, [icon('port')]),
							h('span', { class: 'pd-port-name', text: p.name }),
							p.role ? badge(p.role, p.role === 'WAN' ? 'ok' : 'info') : null,
							p.usb ? badge('USB', 'muted') : null
						]),
						h('div', { class: 'pd-port-speed', text: p.carrier === false
							? t('Not connected') : p.speed || (p.carrier ? t('Connected') : '—') }),
						h('div', { class: 'pd-port-sub', text: p.counters
							? t('Since boot') + ' ↓ ' + fmtBytes(p.counters.rx) +
								' · ↑ ' + fmtBytes(p.counters.tx)
							: p.mac || '' })
					);
				});
			/* USB ports: one tile per physical socket (USB2.0-1,
			 * USB3.0-1, …) showing its device or Not connected;
			 * internal/unassigned devices keep a plain row below. */
			var usbTiles = model.usbPorts;
			var usbRows = model.usbDevices || [];
			usbTitle.hidden = usbTiles == null && !usbRows.length;
			usbList.hidden = usbTitle.hidden;
			if (!usbTitle.hidden) {
				var usbItems = (usbTiles || []).map(function (tile) {
					return { kind: 'port', tile: tile };
				}).concat(usbRows.map(function (d) {
					return { kind: 'device', device: d };
				}));
				if (!usbItems.length) usbItems = [{ kind: 'empty' }];
				keyed(usbList, usbItems,
					function (item) {
						if (item.kind === 'port') return 'port:' + item.tile.label;
						if (item.kind === 'device') {
							var d = item.device;
							return 'dev:' + (d.path || (d.vid || '') + ':' +
								(d.pid || '') + ':' + d.name);
						}
						return '__empty';
					},
					function () { return h('div', { class: 'pd-hover' }); },
					function (row, item) {
						var sig = JSON.stringify(item);
						if (!sigChanged(row, sig)) return;
						if (item.kind === 'empty') {
							row.className = 'pd-usb-row pd-hover';
							setChildren(row, h('span', {
								class: 'pd-usb-name pd-muted',
								text: t('No USB devices detected') }));
							return;
						}
						if (item.kind === 'device') {
							var d = item.device;
							row.className = 'pd-usb-row pd-hover';
							setChildren(row,
								h('span', { class: 'pd-usb-icon' }, [icon('usb')]),
								h('span', { class: 'pd-usb-text' }, [
									h('span', { class: 'pd-usb-name',
										text: d.name, title: d.name }),
									h('span', { class: 'pd-usb-sub', text: [
										d.manufacturer && d.manufacturer !== d.name
											? d.manufacturer : null,
										d.vid ? d.vid + ':' + (d.pid || '') : null,
										d.speed ? d.speed + ' Mbps' : null
									].filter(Boolean).join(' \u00b7 ') })
								]),
								d.netDev ? badge(d.netDev, 'info') : null);
							return;
						}
						var tile = item.tile;
						var dev = tile.devices[0];
						row.className = 'pd-port pd-usb-port pd-hover' +
							(tile.connected ? '' : ' pd-port-down');
						setChildren(row,
							h('div', { class: 'pd-port-head' }, [
								h('span', { class: 'pd-port-icon' }, [icon('usb')]),
								h('span', { class: 'pd-port-name', text: tile.label }),
								badge(tile.connected ? t('Connected')
									: t('Not connected'),
									tile.connected ? 'ok' : 'muted')
							]),
							h('div', { class: 'pd-port-speed',
								text: dev ? dev.name +
									(tile.devices.length > 1
										? ' +' + (tile.devices.length - 1) : '')
									: t('Not connected'),
								title: tile.devices.map(function (x) {
									return x.name;
								}).join(', ') }),
							h('div', { class: 'pd-port-sub', text: dev ? [
								dev.manufacturer && dev.manufacturer !== dev.name
									? dev.manufacturer : null,
								dev.vid ? dev.vid + ':' + (dev.pid || '') : null,
								dev.speed ? dev.speed + ' Mbps' : null,
								dev.netDev || null
							].filter(Boolean).join(' \u00b7 ') : '' }));
					});
			}
		}

		/* ---------- application traffic (DPI) ---------- */

		function sampleApps(model) {
			var apps = model.openclash && model.openclash.apps;
			if (!apps) { state.appPrev = null; state.appRates = Object.create(null); return; }
			var now = Date.now();
			var prev = state.appPrev;
			var rates = Object.create(null);
			apps.forEach(function (a) {
				var p = prev && prev.map[a.key];
				if (p && now > prev.at) {
					var dt = (now - prev.at) / 1000;
					if (dt >= 2 && dt <= 120 && a.down >= p.down && a.up >= p.up)
						rates[a.key] = { down: (a.down - p.down) / dt, up: (a.up - p.up) / dt };
				}
			});
			if (!prev || now - prev.at >= 4000) {
				var map = Object.create(null);
				apps.forEach(function (a) { map[a.key] = { down: a.down, up: a.up }; });
				state.appPrev = { at: now, map: map };
				if (Object.keys(rates).length) state.appRates = rates;
			}
		}

		function paintApps(model) {
			var oc = model.openclash;
			var apps = oc && oc.apps;
			['all', 'media', 'game', 'social', 'other'].forEach(function (key) {
				var btn = appTabs[key];
				btn.classList.toggle('pd-group-tab-active', key === state.appFilter);
				btn.setAttribute('aria-selected', key === state.appFilter ? 'true' : 'false');
			});
			appCount.hidden = !apps;
			appCount.textContent = apps ? 'DPI ' + apps.length + ' ' + t('apps') : '';
			var filtered = apps ? apps.filter(function (a) {
				return state.appFilter === 'all' || a.category === state.appFilter;
			}) : [];
			appEmpty.hidden = filtered.length > 0;
			appEmpty.querySelector('.pd-empty-title').textContent = apps
				? t('No matching applications')
				: t('No application traffic source');
			var emptySub = appEmpty.querySelector('.pd-empty-sub');
			if (emptySub) emptySub.textContent = apps
				? (apps.length ? ''
					: oc && oc.connectionCount > 0
						? t('OpenClash connections contain no recognised application traffic.')
						: t('OpenClash reported no live connections.'))
				: oc && oc.error === 'disabled'
					? t('OpenClash is disabled; enable it to identify applications.')
					: oc && oc.error === 'auth_failed'
						? t('OpenClash controller authentication failed; check the dashboard secret.')
						: oc && (oc.error === 'unreachable' ||
								oc.error === 'invalid_response' ||
								oc.error === 'dependency_missing')
							? t('OpenClash controller is unreachable; check that OpenClash is running.')
							: t('Needs OpenClash connection data (or a DPI engine such as ndpi/netifyd). Nothing is estimated.');
			appNote.textContent = apps
				? t('Recognised applications only, aggregated by host from OpenClash connections; system, CDN, advertising and IP-only traffic is filtered out. Rates are sampled from connection totals.')
				: '';
			var maxTotal = filtered.reduce(function (m, a) {
				return Math.max(m, a.down + a.up);
			}, 0);
			keyed(appGrid, filtered,
				function (a) { return a.key; },
				function () {
					var tileEl = h('button', { class: 'pd-app pd-hover', type: 'button' });
					tileEl.addEventListener('click', function () {
						if (tileEl.dataset.app) {
							state.appTab = 'detail';
							openDrawer('app', tileEl.dataset.app);
						}
					});
					return tileEl;
				},
				function (tileEl, a) {
					tileEl.dataset.app = a.key;
					var rate = state.appRates[a.key];
					var sig = [a.key, a.name, a.category, a.clients, a.connections,
						a.hosts.length,
						fmtBytes(a.down), fmtBytes(a.up),
						rate ? Math.round(rate.down) + '/' + Math.round(rate.up) : '-',
						maxTotal ? Math.round((a.down + a.up) / maxTotal * 100) : 0].join('|');
					if (!sigChanged(tileEl, sig)) return;
					var pct = maxTotal > 0
						? Math.max(3, Math.round((a.down + a.up) / maxTotal * 100)) : 0;
					var appIcon = h('span', { class: 'pd-app-icon pd-app-brand' },
						[appIconContent(a)]);
					appIcon.style.background = a.bg;
					appIcon.style.color = a.fg || '#fff';
					setChildren(tileEl,
						h('div', { class: 'pd-app-head' }, [
							appIcon,
							h('span', { class: 'pd-app-text' }, [
								h('span', { class: 'pd-app-name', text: a.name, title: a.name }),
								h('span', { class: 'pd-app-sub', text: appCategoryLabel(a.category) +
									' \u00b7 ' + t('%d devices', a.clients) })
							]),
							h('span', { class: 'pd-app-rates' }, [
								h('span', { class: 'pd-down', text: '\u2193 ' +
									(rate ? fmtBytes(rate.down, true) : fmtBytes(a.down)) }),
								h('span', { class: 'pd-up', text: '\u2191 ' +
									(rate ? fmtBytes(rate.up, true) : fmtBytes(a.up)) })
							])
						]),
						h('div', { class: 'pd-app-bar' }, [
							h('div', { class: 'pd-app-bar-fill', style: 'width:' + pct + '%' })
						])
					);
				});
		}

		/* ---------- drawer content ---------- */

		function kvRows(pairs) {
			return h('ul', { class: 'pd-kv pd-drawer-kv pd-hover' }, pairs.filter(Boolean).map(function (pair) {
				return h('li', { class: 'pd-kv-row' }, [
					h('span', { class: 'pd-kv-label', text: pair[0] }),
					typeof pair[1] === 'string'
						? h('span', { class: 'pd-kv-value' + (pair[2] ? ' ' + pair[2] : ''), text: pair[1] })
						: pair[1]
				]);
			}));
		}

		function paintDrawer() {
			if (!state.drawer || !state.model) return;
			drawerIcon.removeAttribute('style');
			var model = state.model;
			/* never clobber a remark being typed */
			var active = document.activeElement;
			if (active && active.classList &&
				active.classList.contains('pd-remark-input') &&
				drawerBody.contains(active)) return;
			if (state.drawer.kind === 'client') paintClientDrawer(model);
			else if (state.drawer.kind === 'port') paintPortDrawer(model);
			else if (state.drawer.kind === 'app') paintAppDrawer(model);
		}

		function paintClientDrawer(model) {
			var c = (model.clients || []).filter(function (x) {
				return x.key === state.drawer.key;
			})[0];
			if (!c) { closeDrawer(); return; }
			var name = displayName(c);
			drawerTitle.textContent = name;
			drawerSub.textContent = c.brand || groupLabel(c.group);
			if (c.brandGlyph && (c.brandGlyph.p || c.brandGlyph.m)) {
				setChildren(drawerIcon, brandAvatar(c));
				drawerIcon.className = 'pd-drawer-icon pd-drawer-brand';
			} else {
				setChildren(drawerIcon, icon(c.group === 'apple' ? 'phone'
					: c.group === 'xiaomi' ? 'router' : 'monitor'));
				drawerIcon.className = 'pd-drawer-icon pd-avatar-' + c.group;
			}
			var rate = c.mac ? state.clientRates[c.mac] : null;
			var totals = c.mac && model.deviceTraffic
				? model.deviceTraffic.counters[c.mac] : null;
			var history = c.mac ? state.clientHistory[c.mac] || [] : [];
			var source = c.source === 'dhcp' ? t('DHCP lease')
				: c.source === 'dhcp6' ? 'DHCPv6' : t('Host hint');
			var expires = c.expires === false ? t('Static lease')
				: c.expires != null && c.expires > 0 ? t('%s left', fmtDuration(c.expires))
				: '—';
			var remarkInput = h('input', {
				class: 'pd-remark-input', type: 'text', maxlength: '64',
				placeholder: t('Device remark'), 'aria-label': t('Device remark')
			});
			remarkInput.value = remarkFor(c) || '';
			var remarkSave = h('button', {
				class: 'pd-pill-btn pd-remark-save', type: 'button', text: t('Save')
			});
			var saveRemark = function () {
				if (!c.mac) { toast(t('No MAC address'), 'error'); return; }
				var value = remarkInput.value.trim();
				var applyLocal = function () {
					if (value) state.remarks[c.mac] = value;
					else delete state.remarks[c.mac];
					return saveRemarks();
				};
				var done = function (message, kind) {
					if (state.model) paintClients(state.model);
					paintDrawer();
					toast(message, kind);
				};
				if (!actions.setRemark) {
					var persisted = applyLocal();
					done(persisted ? t('Remark saved.')
						: t('Remark kept for this session only.'),
						persisted ? 'ok' : 'error');
					return;
				}
				remarkSave.disabled = true;
				var result;
				try { result = actions.setRemark(c.mac, value); }
				catch (e) { result = Promise.reject(e); }
				Promise.resolve(result).then(function (res) {
					if (res && res.error) throw new Error(String(res.error));
					if (!state.routerRemarks) state.routerRemarks = Object.create(null);
					if (value) state.routerRemarks[c.mac] = value;
					else delete state.routerRemarks[c.mac];
					applyLocal();
					done(t('Remark saved on the router.'), 'ok');
				}, function () {
					/* backend unavailable: keep a local copy, say so */
					applyLocal();
					done(t('Remark kept in this browser only; the router backend did not accept it.'), 'error');
				});
			};
			remarkSave.addEventListener('click', saveRemark);
			remarkInput.addEventListener('keydown', function (ev) {
				if (ev.key === 'Enter') saveRemark();
			});
			var qosSwitch = h('button', {
				class: 'pd-switch', type: 'button', role: 'switch',
				'aria-checked': 'false', disabled: true,
				'aria-label': t('Smart QoS rate limiting'),
				title: t('QoS is not connected yet')
			}, [h('span', { class: 'pd-switch-track' }, [h('span', { class: 'pd-switch-knob' })])]);
			var blocked = !!(c.mac && state.blocks && state.blocks[c.mac]);
			var forceBtn = h('button', {
				class: 'pd-force-btn' + (blocked ? ' pd-force-on' : ''),
				type: 'button', text: blocked ? t('Normal') : t('Block internet')
			});
			if (!c.mac) forceBtn.disabled = true;
			forceBtn.addEventListener('click', function () { toggleBlock(c); });
			var ipValue = h('span', { class: 'pd-kv-value pd-kv-accent' }, [
				c.ip || '—',
				c.ip ? copyButton(function () { return c.ip; }, 'IPv4') : null
			]);
			var totalValue = h('span', { class: 'pd-kv-value' }, totals ? [
				h('span', { class: 'pd-up', text: '↑ ' + fmtBytes(totals.up) }),
				' / ',
				h('span', { class: 'pd-down', text: '↓ ' + fmtBytes(totals.down) })
			] : ['—']);
			setChildren(drawerBody,
				h('div', { class: 'pd-drawer-section pd-remark-section' }, [
					h('div', { class: 'pd-drawer-section-title',
						text: t('Device remark') }),
					h('div', { class: 'pd-remark-row' }, [remarkInput, remarkSave]),
					h('p', { class: 'pd-note',
						text: t('Remarks are saved on the router when the backend is available; otherwise they stay in this browser.') })
				]),
				kvRows([
					['IPv4', ipValue],
					[t('MAC address'), (c.mac || '—').toUpperCase() +
						(c.privateMac ? ' · ' + t('Private / randomised MAC') : '')],
					[t('Access'), [c.access.label, c.access.sub].filter(Boolean).join(' · '), 'pd-kv-accent'],
					c.ip6 ? ['IPv6', c.ip6] : null,
					[t('Lease'), source + ' · ' + expires, 'pd-kv-ok'],
					[t('Live rate') + ' (' + t('Upload') + ' / ' + t('Download') + ')', rate
						? '↑ ' + fmtBytes(rate.up, true) + ' · ↓ ' + fmtBytes(rate.down, true)
						: t('Waiting for next sample')],
					[t('Current-period total'), totalValue]
				]),
				h('div', { class: 'pd-drawer-waves' }, [
					h('div', { class: 'pd-drawer-wave pd-hover' }, [
						h('span', { class: 'pd-drawer-wave-label pd-up', text: '↑ ' + t('Upload') }),
						sparkline(history, 'up')
					]),
					h('div', { class: 'pd-drawer-wave pd-hover' }, [
						h('span', { class: 'pd-drawer-wave-label pd-down', text: '↓ ' + t('Download') }),
						sparkline(history, 'down')
					])
				]),
				h('div', { class: 'pd-drawer-section' }, [
					h('div', { class: 'pd-drawer-section-title', text: t('Gateway policy') }),
					h('div', { class: 'pd-policy-row pd-policy-disabled pd-hover' }, [
						h('div', { class: 'pd-policy-text' }, [
							h('div', { class: 'pd-policy-name' }, [
								t('Smart QoS rate limiting'),
								badge(t('Not connected'), 'muted')
							]),
							h('div', { class: 'pd-policy-sub',
								text: t('QoS is not connected yet: it needs an SQM/QoS backend policy, so this switch is disabled and changes nothing.') })
						]),
						qosSwitch
					]),
					h('div', { class: 'pd-policy-row pd-policy-danger pd-hover' }, [
						h('div', { class: 'pd-policy-text' }, [
							h('div', { class: 'pd-policy-name pd-danger-name',
								text: t('Block internet') }),
							h('div', { class: 'pd-policy-sub',
								text: t('Block this device from the internet and proxy paths.') })
						]),
						forceBtn
					])
				])
			);
		}

		function paintAppDrawer(model) {
			var apps = model.openclash && model.openclash.apps;
			var a = apps ? apps.filter(function (x) {
				return x.key === state.drawer.key;
			})[0] : null;
			if (!a) { closeDrawer(); return; }
			drawerTitle.textContent = a.name;
			drawerSub.textContent = appCategoryLabel(a.category) + ' \u00b7 ' +
				t('Aggregated from OpenClash connections');
			setChildren(drawerIcon, appIconContent(a));
			drawerIcon.className = 'pd-drawer-icon pd-app-brand';
			drawerIcon.style.background = a.bg;
			drawerIcon.style.color = a.fg || '#fff';
			var rate = state.appRates[a.key];
			var tabs = h('div', { class: 'pd-group-bar pd-app-drawer-tabs', role: 'tablist' },
				[['detail', t('Details')], ['qos', 'QoS']].map(function (pair) {
					var btn = h('button', {
						class: 'pd-group-tab' +
							(state.appTab === pair[0] ? ' pd-group-tab-active' : ''),
						type: 'button', role: 'tab',
						'aria-selected': state.appTab === pair[0] ? 'true' : 'false',
						text: pair[1]
					});
					btn.addEventListener('click', function () {
						state.appTab = pair[0];
						paintDrawer();
					});
					return btn;
				}));
			if (state.appTab === 'qos') {
				setChildren(drawerBody, tabs,
					h('div', { class: 'pd-drawer-card pd-hover' }, [
						h('div', { class: 'pd-drawer-card-title', text: t('Per-application rate limit') }),
						h('p', { class: 'pd-note', text: t('Not connected: no SQM/QoS engine is configured on this router, so per-application limits cannot be enforced from here.') })
					]));
				return;
			}
			setChildren(drawerBody, tabs,
				kvRows([
					[t('Download'), (rate ? fmtBytes(rate.down, true) + ' \u00b7 ' : '') + fmtBytes(a.down)],
					[t('Upload'), (rate ? fmtBytes(rate.up, true) + ' \u00b7 ' : '') + fmtBytes(a.up)],
					[t('Connections'), String(a.connections)],
					[t('Devices using it'), String(a.clients)],
					a.rule ? [t('Matched rule'), a.rule] : null,
					a.outbound ? [t('Outbound'), a.outbound] : null,
					[t('Category'), appCategoryLabel(a.category) + ' (' + t('inferred') + ')']
				]),
				kvRows(a.hosts.slice(0, 8).map(function (hh) {
					return [hh.host, '\u2193 ' + fmtBytes(hh.down) +
						' \u00b7 \u2191 ' + fmtBytes(hh.up)];
				})),
				h('p', { class: 'pd-note', text: t('Totals cover live OpenClash connections for this host; they fall as connections close.') }));
		}

		function paintPortDrawer(model) {
			var port = (model.ports || []).filter(function (x) {
				return x.name === state.drawer.key;
			})[0];
			if (!port) { closeDrawer(); return; }
			drawerTitle.textContent = port.name;
			setChildren(drawerIcon, icon('port'));
			drawerIcon.className = 'pd-drawer-icon';
			drawerSub.textContent = [t('Physical interfaces'), port.role,
				port.carrier === false ? t('Not connected') : t('Connected')]
				.filter(Boolean).join(' · ');
			var dev = model.devices ? obj(model.devices[port.name]) : null;
			var stats = dev && (obj(dev.statistics) || obj(dev.stats));
			var onPort = (model.clients || []).filter(function (c) {
				return c.access && c.access.port === port.name;
			});
			setChildren(drawerBody,
				kvRows([
					[t('Role'), port.role || t('Unknown')],
					[t('Link'), port.carrier === false ? t('Not connected')
						: port.speed || t('Connected')],
					[t('MAC address'), port.mac || '—'],
					[t('Since boot'), port.counters
						? '↓ ' + fmtBytes(port.counters.rx) + ' · ↑ ' + fmtBytes(port.counters.tx)
						: '—'],
					stats && num(stats.rx_packets) != null
						? [t('Packets'), '↓ ' + fmtNum(num(stats.rx_packets)) +
							' · ↑ ' + fmtNum(num(stats.tx_packets))] : null,
					stats && (num(stats.rx_errors) || num(stats.tx_errors))
						? [t('Errors'), '↓ ' + fmtNum(num(stats.rx_errors) || 0) +
							' · ↑ ' + fmtNum(num(stats.tx_errors) || 0)] : null,
					dev && dev.mtu != null ? ['MTU', String(dev.mtu)] : null
				]),
				h('div', { class: 'pd-drawer-section' }, [
					h('div', { class: 'pd-drawer-section-title',
						text: t('Clients on this port') + ' (' + onPort.length + ')' }),
					onPort.length
						? h('ul', { class: 'pd-port-clients' }, onPort.map(function (c) {
							var item = h('li', { class: 'pd-port-client pd-hover', tabindex: '0', role: 'button' }, [
								h('span', { class: 'pd-client-name', text: displayName(c) }),
								h('span', { class: 'pd-client-sub', text: c.ip || c.mac || '' })
							]);
							item.addEventListener('click', function () {
								openDrawer('client', c.key);
							});
							return item;
						}))
						: h('p', { class: 'pd-note',
							text: t('No clients recorded on this port.') })
				])
			);
		}

		/* ---------- sampling + update ---------- */

		/* Per-client rates from cumulative counters, sampled slowly:
		 * only a genuinely new collector sample (new sampledAt, or a
		 * changed counter set when the provider gives no timestamp) is
		 * diffed, over the real elapsed window. The 2 s UI refresh never
		 * re-diffs the same counters into a fake 0 or a spike. */
		function sampleClientTraffic(model) {
			var traffic = model.deviceTraffic;
			if (!traffic) {
				state.trafficMeta = { available: false };
				state.ratePrev = null;
				state.clientRates = Object.create(null);
				return;
			}
			var now = Date.now();
			var sampledAt = traffic.sampledAt || now;
			var prev = state.ratePrev;
			if (prev && prev.source === traffic.source &&
				prev.sampledAt === sampledAt) return; /* same sample */
			var windowSec = prev ? (sampledAt - prev.sampledAt) / 1000 : null;
			var usable = prev && prev.source === traffic.source &&
				windowSec >= 2 && windowSec <= 900;
			if (usable) {
				var rates = Object.create(null);
				Object.keys(traffic.counters).forEach(function (mac) {
					var cur = traffic.counters[mac], old = prev.counters[mac];
					if (!old || cur.identity !== old.identity) return;
					if (cur.down < old.down || cur.up < old.up) return; /* reset */
					var rate = {
						down: (cur.down - old.down) / windowSec,
						up: (cur.up - old.up) / windowSec
					};
					rates[mac] = rate;
					var history = state.clientHistory[mac] ||
						(state.clientHistory[mac] = []);
					history.push(rate);
					if (history.length > 24) history.splice(0, history.length - 24);
				});
				state.clientRates = rates;
			}
			state.trafficMeta = {
				available: true, source: traffic.source,
				interval: traffic.interval,
				windowSec: usable ? Math.round(windowSec) : null
			};
			state.ratePrev = {
				source: traffic.source, sampledAt: sampledAt,
				counters: traffic.counters
			};
		}

		function sample(model) {
			var now = Date.now();
			sampleClientTraffic(model);
			if (model.cpu) {
				if (state.cpuPrev && model.cpu.total > state.cpuPrev.total) {
					var totalDelta = model.cpu.total - state.cpuPrev.total;
					var idleDelta = model.cpu.idle - state.cpuPrev.idle;
					state.cpuPct = clamp((1 - idleDelta / totalDelta) * 100, 0, 100);
				}
				state.cpuPrev = model.cpu;
			}
			['wan', 'lan'].forEach(function (key) {
				var ch = state.channels[key];
				var src = trafficSource(model, key);
				if (!src) {
					ch.down = ch.up = ch.totalDown = ch.totalUp = null;
					ch.dev = null;
					return;
				}
				var downBytes = src.swap ? src.tx : src.rx;
				var upBytes = src.swap ? src.rx : src.tx;
				ch.totalDown = downBytes;
				ch.totalUp = upBytes;
				ch.dev = src.dev;
				if (ch.prev && ch.prev.dev === src.dev && now > ch.prev.t) {
					var dt = (now - ch.prev.t) / 1000;
					var dDown = downBytes - ch.prev.down;
					var dUp = upBytes - ch.prev.up;
					if (dDown >= 0 && dUp >= 0) {
						ch.down = dDown / dt;
						ch.up = dUp / dt;
						ch.history.push({ t: now, down: ch.down, up: ch.up });
						if (ch.history.length > 90) ch.history.splice(0, ch.history.length - 90);
					} else {
						ch.down = ch.up = null; /* counter reset */
					}
				}
				ch.prev = { dev: src.dev, t: now, down: downBytes, up: upBytes };
			});
		}

		function update(data) {
			if (state.destroyed) return;
			state.lastData = data;
			var model = buildModel(data, { deviceLabel: opts.deviceLabel });
			state.model = model;
			/* backend block state wins, except for a toggle in flight */
			if (model.remarks) state.routerRemarks = model.remarks;
			if (model.clientBlocks) {
				var merged = Object.create(null);
				Object.keys(model.clientBlocks).forEach(function (mac) {
					merged[mac] = model.clientBlocks[mac];
				});
				Object.keys(state.blockPending).forEach(function (mac) {
					if (state.blocks && mac in state.blocks) merged[mac] = state.blocks[mac];
				});
				state.blocks = merged;
			}
			sample(model);
			sampleApps(model);
			root.setAttribute('aria-busy', 'false');
			paintHero(model);
			paintInternet(model);
			paintTopology(model);
			paintTraffic();
			paintResources(model);
			paintApps(model);
			paintClients(model);
			paintPorts(model);
			paintDrawer();
		}

		function fetchOnce() {
			if (state.destroyed || state.fetching || typeof provider !== 'function')
				return Promise.resolve();
			state.fetching = true;
			var result;
			try { result = provider(); }
			catch (err) { result = Promise.reject(err); }
			return Promise.resolve(result).then(function (data) {
				state.fetching = false;
				if (!state.destroyed) update(data);
			}, function (err) {
				state.fetching = false;
				if (state.destroyed) return;
				root.dataset.error = 'true';
				if (!state.model) update(null); /* explicit No data, not a blank page */
				if (typeof opts.onError === 'function') {
					try { opts.onError(err); } catch (e) { /* ignore */ }
				}
			});
		}

		var resizeObserver = null;
		if (window.ResizeObserver) {
			resizeObserver = new ResizeObserver(function () { drawTopology(); });
			resizeObserver.observe(topoCanvas);
		}

		/* Brand data (hostname rules + MAC OUI) loads on demand; grouping
		 * falls back to hostname heuristics until it arrives, then the
		 * same snapshot is reclassified. */
		if (window.Carbon && typeof window.Carbon.loadBrands === 'function') {
			try {
				window.Carbon.loadBrands().then(function (data) {
					if (data && !state.destroyed && state.lastData) update(state.lastData);
				}, function () {});
			} catch (e) { /* grouping stays hostname-inferred */ }
		}
		if (actions.getClientBlocks) {
			try {
				Promise.resolve(actions.getClientBlocks()).then(function (raw) {
					var blocks = normalizeClientBlocks(raw);
					if (blocks && !state.destroyed) {
						state.blocks = blocks;
						if (state.model) { paintClients(state.model); paintDrawer(); }
					}
				}, function () { /* backend absent: switches fail honestly */ });
			} catch (e) { /* as above */ }
		}

		/* Paint the explicit empty states immediately, then fetch. */
		update(opts.data || null);
		fetchOnce();
		if (intervalMs > 0 && typeof provider === 'function') {
			state.timer = setInterval(function () {
				if (!document.hidden) fetchOnce();
			}, intervalMs);
		}

		return {
			update: update,
			refresh: fetchOnce,
			destroy: function () {
				if (state.destroyed) return;
				state.destroyed = true;
				if (state.timer) clearInterval(state.timer);
				if (state.toastTimer) clearTimeout(state.toastTimer);
				document.removeEventListener('keydown', onDrawerKey);
				if (copyHook) copyHook = null;
				if (resizeObserver) resizeObserver.disconnect();
				if (root.parentNode) root.parentNode.removeChild(root);
			}
		};
	}

	window.PrismDashboard = {
		mount: mount,
		/* exposed for unit tests / debugging; not part of the stable API */
		_internals: {
			buildModel: buildModel,
			deviceLabel: deviceLabel,
			classifyNat: classifyNat,
			parseCpuStat: parseCpuStat,
			parseMeminfo: parseMeminfo,
			normalizeClients: normalizeClients,
			normalizePorts: normalizePorts,
			normalizeOpenClash: normalizeOpenClash,
			classifyClient: classifyClient,
			topologyBranches: topologyBranches,
			topologyLeaves: topologyLeaves,
			visibleTopologyLeaves: visibleTopologyLeaves,
			clientBrandKey: clientBrandKey,
			normalizeDeviceTraffic: normalizeDeviceTraffic,
			normalizeClientBlocks: normalizeClientBlocks,
			normalizeClashConnections: normalizeClashConnections,
			normalizeGatewayLatency: normalizeGatewayLatency,
			normalizeNeighbors: normalizeNeighbors,
			normalizeApStations: normalizeApStations,
			normalizeApps: normalizeApps,
			normalizeUsb: normalizeUsb,
			normalizeUsbPorts: normalizeUsbPorts,
			identifyApp: identifyApp,
			accessFor: accessFor,
			isLanClient: isLanClient,
			lanSubnets: lanSubnets,
			fmtBytes: fmtBytes
		}
	};
})(window, document);
