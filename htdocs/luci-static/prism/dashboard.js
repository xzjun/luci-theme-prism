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
		gauge: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l3.5-4.5"/><circle cx="12" cy="16" r="1.3" fill="currentColor" stroke="none"/>'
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

	function normalizePorts(devices, picks) {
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
	var GROUP_KEYS = ['apple', 'xiaomi', 'pc'];

	function groupLabel(key) {
		if (key === 'apple') return t('Apple ecosystem');
		if (key === 'xiaomi') return t('Xiaomi smart home');
		if (key === 'pc') return t('PC / other');
		return t('All clients');
	}

	function classifyClient(c) {
		var id = null, C = window.Carbon;
		if (C && typeof C.identify === 'function') {
			try { id = C.identify(c.name || '', c.mac || ''); } catch (e) { id = null; }
		}
		var key = id && str(id.key);
		var brand = id && obj(id.brand) && str(id.brand.n);
		var host = c.name || '';
		var group = null, basis = null;
		if (key === 'apple' || key === 'xiaomi') {
			group = key;
			basis = (key === 'apple' ? APPLE_HOST : XIAOMI_HOST).test(host) ? 'hostname' : 'oui';
		} else if (APPLE_HOST.test(host)) { group = 'apple'; basis = 'hostname'; }
		else if (XIAOMI_HOST.test(host)) { group = 'xiaomi'; basis = 'hostname'; }
		else group = 'pc';
		return {
			group: group, brand: brand, brandKey: key,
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

	/* luci.prism_topology wired → mac → bridge/FDB port */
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
			if (!map[mac]) map[mac] = port;
		});
		return map;
	}

	function accessFor(c, model) {
		var st = c.mac && model.stations ? model.stations[c.mac] : null;
		if (st) {
			var ap = st.ifname && model.wireless ? model.wireless[st.ifname] : null;
			return {
				kind: 'wifi',
				label: t('Wi-Fi') + (ap && ap.band ? ' · ' + ap.band : ''),
				sub: [ap && ap.ssid, st.signal != null && st.signal < 0 ? st.signal + ' dBm' : null]
					.filter(Boolean).join(' · ')
			};
		}
		var port = c.mac && model.wired ? model.wired[c.mac] : null;
		if (port) return { kind: 'wired', label: t('Wired'), sub: port, port: port };
		return { kind: 'unknown', label: t('Unknown'), sub: '' };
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

	function buildModel(data) {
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
			wired: normalizeWired(data.topologyWired != null ? data.topologyWired : data.wired)
		};
		if (clients) clients.forEach(function (c) {
			var cls = classifyClient(c);
			c.group = cls.group;
			c.brand = cls.brand;
			c.brandKey = cls.brandKey;
			c.deviceType = cls.type;
			c.privateMac = cls.priv;
			c.groupBasis = cls.basis;
			c.access = accessFor(c, model0);
		});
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
			model: board && str(board.model),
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
			ports: normalizePorts(devices, picks),
			openclash: normalizeOpenClash(data.openclash),
			wireless: model0.wireless,
			stations: model0.stations,
			wired: model0.wired,
			deviceTraffic: normalizeDeviceTraffic(data.deviceTraffic),
			temperatures: normalizeTemperatures(data.temperatures),
			gatewayLatency: normalizeGatewayLatency(data.gatewayLatency),
			clientBlocks: normalizeClientBlocks(data.clientBlocks),
			remarks: normalizeRemarks(data.remarks)
		};
	}

	function trafficSource(model, channel) {
		var devName = null, swap = false;
		if (channel === 'clash') {
			var c = model.openclash && model.openclash.counters;
			return c ? { dev: 'OpenClash', rx: c.rx, tx: c.tx, swap: false } : null;
		}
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
				lan: { prev: null, history: [], down: null, up: null, totalDown: null, totalUp: null, dev: null },
				clash: { prev: null, history: [], down: null, up: null, totalDown: null, totalUp: null, dev: null }
			},
			topoCollapsed: false, clientQuery: '', clientGroup: 'all', chartPoints: [],
			lastData: null,
			/* per-client traffic: slow-sampled counter differences */
			ratePrev: null, clientRates: Object.create(null),
			clientHistory: Object.create(null), trafficMeta: null,
			/* internet-block state: null = backend has not told us yet */
			blocks: null, blockPending: Object.create(null),
			remarks: loadRemarks(), routerRemarks: null, drawer: null, toastTimer: null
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
		var collapseBtn = h('button', { class: 'pd-pill-btn', type: 'button' });
		var topoHeadExtra = h('div', { class: 'pd-topo-capsules' }, [
			connCapsule, natCapsule, collapseBtn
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
		var topoNodes = { wan: [], core: null, branches: [] }; /* {el, kind, leaves:[el]} */

		collapseBtn.addEventListener('click', function () {
			state.topoCollapsed = !state.topoCollapsed;
			paintCollapse();
			drawTopology();
		});
		function paintCollapse() {
			collapseBtn.textContent = state.topoCollapsed ? t('Expand branches') : t('Collapse branches');
			topoCanvas.classList.toggle('pd-topo-collapsed', state.topoCollapsed);
		}
		paintCollapse();

		/* ----- traffic + resources row ----- */
		var row = h('div', { class: 'pd-row' });
		root.appendChild(row);

		var trafficTabs = {};
		var tabBar = h('div', { class: 'pd-tabs', role: 'tablist' });
		[['wan', 'WAN'], ['lan', 'LAN'], ['clash', 'OpenClash']].forEach(function (pair) {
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
		var trafficTotals = h('span', { class: 'pd-traffic-totals' });
		var trafficMeta = h('div', { class: 'pd-traffic-meta' }, [
			h('span', { class: 'pd-legend' }, [
				h('i', { class: 'pd-legend-dot pd-down' }), t('Download'), legendDown
			]),
			h('span', { class: 'pd-legend' }, [
				h('i', { class: 'pd-legend-dot pd-up' }), t('Upload'), legendUp
			]),
			trafficTotals
		]);
		var chartWrap = h('div', { class: 'pd-chart-wrap' });
		var chartSvg = svgEl('svg', {
			class: 'pd-chart', viewBox: '0 0 720 200', preserveAspectRatio: 'none',
			role: 'img', 'aria-label': t('Live Traffic')
		});
		var chartMax = h('span', { class: 'pd-chart-max' });
		var chartTip = h('div', { class: 'pd-chart-tip', hidden: true });
		var chartEmpty = emptyState(t('Waiting for next sample'));
		chartWrap.append(chartSvg, chartMax, chartTip, chartEmpty);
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


		/* ----- clients ----- */
		var clientCount = h('span', { class: 'pd-badge pd-badge-info pd-client-count' });
		var searchInput = h('input', {
			class: 'pd-search-input', type: 'search',
			placeholder: t('Search clients'), 'aria-label': t('Search clients')
		});
		var groupTabs = {};
		var groupBar = h('div', { class: 'pd-group-bar', role: 'tablist',
			'aria-label': t('Client groups (inferred)') });
		['all'].concat(GROUP_KEYS).forEach(function (key) {
			var btn = h('button', {
				class: 'pd-group-tab', type: 'button', role: 'tab',
				'aria-selected': key === state.clientGroup ? 'true' : 'false'
			});
			btn.addEventListener('click', function () {
				state.clientGroup = key;
				if (state.model) paintClients(state.model);
			});
			groupTabs[key] = btn;
			groupBar.appendChild(btn);
		});
		var clientsCard = card('pd-span-12 pd-clients-card', t('Online clients'),
			h('div', { class: 'pd-clients-tools' }, [
				groupBar,
				h('label', { class: 'pd-search' }, [icon('search'), searchInput])
			]));
		clientsCard.head.querySelector('.pd-card-title').appendChild(clientCount);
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
		clientsCard.body.append(clientHead, clientList, clientEmpty, clientMore,
			clientTrafficNote,
			h('p', { class: 'pd-note', text: t('Grouping is inferred from hostname and MAC OUI brand data; randomised MAC addresses may be misclassified.') + ' ' + t('DHCP leases and host hints. May include offline devices.') }));
		root.appendChild(clientsCard.el);
		searchInput.addEventListener('input', function () {
			state.clientQuery = searchInput.value.trim().toLowerCase();
			if (state.model) paintClients(state.model);
		});
		function setClientGroup(key, announce) {
			state.clientGroup = key;
			if (state.model) paintClients(state.model);
			if (clientsCard.el.scrollIntoView)
				clientsCard.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
			if (announce) toast(t('Filtered: %s', groupLabel(key)), 'ok');
		}

		/* ----- physical interfaces ----- */
		var portNote = h('span', { class: 'pd-card-note' });
		var portsCard = card('pd-span-12', t('Physical interfaces'), portNote);
		var portGrid = h('div', { class: 'pd-port-grid' });
		var portEmpty = emptyState(t('No data'));
		portsCard.body.append(portGrid, portEmpty);
		root.appendChild(portsCard.el);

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
			netTiles.proto.sub.textContent = wan.up
				? (wan.uptime != null && num(wan.uptime) != null
					? t('Connected') + ' · ' + fmtDuration(num(wan.uptime)) : t('Connected'))
				: t('Not connected');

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
			if (!has) { topoNodes = { wan: [], core: null, branches: [] }; return; }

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
					[model.model, model.target].filter(Boolean).join(' · ') || t('No data') })
			]);
			if (sigChanged(topoCols[1], core.textContent)) topoCols[1].replaceChildren(core);
			core = topoCols[1].firstChild;
			topoNodes.core = core;

			/* columns 3-4: branches and their leaves */
			var branches = [];
			if (model.lan) {
				var members = [];
				var bridge = model.devices && obj(model.devices[model.lan.l3_device || model.lan.device]);
				arr(bridge && bridge['bridge-members']).forEach(function (m) {
					if (typeof m === 'string' && !/^(phy|wlan|ath|wl\d|ra)/i.test(m)) members.push(m);
				});
				branches.push({
					key: 'lan', kind: 'lan', icon: 'lan',
					title: 'LAN',
					badge: model.clients ? t('%d devices', model.clients.length) : null,
					badgeKind: 'info',
					lines: [[model.lan.l3_device || model.lan.device, members.join(' ') || null]
						.filter(Boolean).join(' · ')],
					/* terminal-group leaves; counts are inferred grouping */
					leaves: model.clients
						? GROUP_KEYS.map(function (key) {
							var n = model.clients.filter(function (c) {
								return c.group === key;
							}).length;
							return {
								title: groupLabel(key),
								sub: t('%d devices', n) + ' →',
								group: key
							};
						})
						: [{ title: t('No data'), sub: '' }]
				});
			}
			var clash = model.openclash;
			branches.push({
				key: 'clash', kind: 'clash', icon: 'shield', title: 'OpenClash',
				badge: !clash ? t('No data source')
					: clash.installed === false ? t('Not installed')
					: clash.running != null ? (clash.running ? t('Running') : t('Stopped'))
					: clash.enabled != null ? (clash.enabled ? t('Enabled') : t('Disabled'))
					: t('No data'),
				badgeKind: clash && (clash.running || clash.enabled) ? 'ok' : 'muted',
				lines: clash ? [[clash.mode, clash.enMode].filter(Boolean).join(' · ') || null,
					clash.node ? t('Current node') + ' · ' + clash.node : clash.version || null,
					clash.delay != null ? t('Node delay') + ' · ' + clash.delay + ' ms'
						: clash.node ? t('Node delay') + ' · ' + t('No data') : null]
					: [t('No data source')],
				leaves: clash && (clash.node || clash.delay != null || clash.mode)
					? [{ title: clash.node || clash.mode || 'OpenClash',
						sub: clash.delay != null ? clash.delay + ' ms' : t('No delay data') }]
					: [{ title: clash ? t('No data') : t('No data source'), sub: '' }]
			});
			model.others.slice(0, 2).forEach(function (i) {
				var addr = ifaceAddrs(i, 'ipv4-address')[0] || ifaceAddrs(i, 'ipv6-address')[0];
				branches.push({
					key: 'if:' + i.interface, kind: 'other', icon: 'globe',
					title: i.interface,
					badge: protoLabel(i.proto), badgeKind: 'muted',
					lines: [addr ? addr.address + (addr.mask != null ? '/' + addr.mask : '') : '—'],
					leaves: [{ title: i.l3_device || i.device || i.interface, sub: '' }]
				});
			});

			keyed(topoCols[2], branches,
				function (b) { return b.key; },
				function () { return h('div', { class: 'pd-node-slot' }); },
				function (slot, b) {
					var node = topoNode(b.kind, b.title, b.badge, b.badgeKind, b.lines);
					if (sigChanged(slot, node.textContent)) slot.replaceChildren(node);
					slot._pdNode = slot.firstChild;
					slot._pdKind = b.kind;
				});
			keyed(topoCols[3], branches,
				function (b) { return b.key; },
				function () { return h('div', { class: 'pd-leaf-group' }); },
				function (group, b) {
					keyed(group, b.leaves,
						function (leaf, idx) { return idx + ':' + leaf.title; },
						function () {
							var leafEl = h('div', { class: 'pd-leaf pd-hover' });
							leafEl.addEventListener('click', function () {
								if (leafEl.dataset.group) setClientGroup(leafEl.dataset.group, true);
							});
							leafEl.addEventListener('keydown', function (ev) {
								if ((ev.key === 'Enter' || ev.key === ' ') && leafEl.dataset.group) {
									ev.preventDefault();
									setClientGroup(leafEl.dataset.group, true);
								}
							});
							return leafEl;
						},
						function (leafEl, leaf) {
							if (leaf.group) {
								leafEl.dataset.group = leaf.group;
								leafEl.classList.add('pd-leaf-link');
								leafEl.setAttribute('role', 'button');
								leafEl.setAttribute('tabindex', '0');
								leafEl.title = t('Filter clients by this group (inferred)');
							} else {
								delete leafEl.dataset.group;
								leafEl.classList.remove('pd-leaf-link');
								leafEl.removeAttribute('role');
								leafEl.removeAttribute('tabindex');
								leafEl.title = '';
							}
							if (!sigChanged(leafEl, leaf.title + '|' + leaf.sub)) return;
							setChildren(leafEl,
								h('span', { class: 'pd-leaf-title', text: leaf.title }),
								leaf.sub ? h('span', { class: 'pd-leaf-sub', text: leaf.sub }) : null);
						});
					group._pdKind = b.kind;
				});
			topoNodes.branches = Array.prototype.map.call(topoCols[2].children, function (slot, i) {
				var group = topoCols[3].children[i];
				return {
					el: slot._pdNode, kind: slot._pdKind,
					leaves: group ? Array.prototype.slice.call(group.children) : []
				};
			});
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
						if (!state.topoCollapsed) b.leaves.forEach(function (leaf) {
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
					var dot = svgEl('circle', { class: 'pd-link-dot', r: link.leaf ? 2.4 : 3 });
					var motion = svgEl('animateMotion', {
						dur: (2.6 + (idx % 4) * 0.45) + 's', repeatCount: 'indefinite',
						path: d, keyPoints: '0;1;0', keyTimes: '0;0.5;1', calcMode: 'linear'
					});
					dot.appendChild(motion);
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
				var fallback = ['wan', 'lan', 'clash'].filter(function (key) {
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
			chartMax.textContent = '';
			if (points.length < 2) return;
			var W = 720, H = 200, PAD = 8;
			var max = 0;
			points.forEach(function (p) { max = Math.max(max, p.down || 0, p.up || 0); });
			max = max > 0 ? max * 1.15 : 1024;
			chartMax.textContent = fmtBytes(max / 1.15, true);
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

		function paintClients(model) {
			var clients = model.clients;
			clientCount.textContent = clients ? clients.length + ' ' + t('Online') : '';
			clientCount.hidden = !clients;
			/* group filter tabs with inferred counts */
			['all'].concat(GROUP_KEYS).forEach(function (key) {
				var n = clients ? clients.filter(function (c) {
					return key === 'all' || c.group === key;
				}).length : 0;
				var btn = groupTabs[key];
				btn.textContent = groupLabel(key) + ' (' + n + ')';
				btn.classList.toggle('pd-group-tab-active', key === state.clientGroup);
				btn.setAttribute('aria-selected', key === state.clientGroup ? 'true' : 'false');
			});
			var query = state.clientQuery;
			var filtered = clients ? clients.filter(function (c) {
				if (state.clientGroup !== 'all' && c.group !== state.clientGroup) return false;
				if (!query) return true;
				return [displayName(c), c.name, c.ip, c.ip6, c.mac, c.brand].some(function (v) {
					return v && v.toLowerCase().indexOf(query) >= 0;
				});
			}) : [];
			var shown = filtered.slice(0, maxClients);
			clientHead.hidden = !shown.length;
			clientEmpty.hidden = shown.length > 0;
			clientEmpty.querySelector('.pd-empty-title').textContent = !clients
				? t('No data') : (query || state.clientGroup !== 'all')
					? t('No matching devices') : t('No devices yet');
			clientMore.textContent = filtered.length > shown.length
				? t('+%d more', filtered.length - shown.length) : '';
			var meta = state.trafficMeta;
			clientTrafficNote.textContent = meta && meta.available
				? t('Per-client rates are averages over the last %s from %s; totals cover the current accounting period, not today.',
					meta.windowSec ? meta.windowSec + ' s' : (meta.interval || '—') + ' s',
					meta.source)
				: t('No per-client traffic source (nlbwmon or nft counters). Rates and totals are unavailable.');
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
					var sig = [name, remark, c.name, c.ip, c.ip6, c.mac, c.group, c.brand,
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
							h('span', { class: 'pd-avatar pd-avatar-' + c.group }, [icon(c.group === 'apple' ? 'phone' : c.group === 'xiaomi' ? 'router' : 'monitor')]),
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
					var sig = [p.name, p.role, p.carrier, p.speed,
						p.counters ? fmtBytes(p.counters.rx) + fmtBytes(p.counters.tx) : p.mac].join('|');
					if (!sigChanged(tileEl, sig)) return;
					setChildren(tileEl,
						h('div', { class: 'pd-port-head' }, [
							h('span', { class: 'pd-port-icon' }, [icon('port')]),
							h('span', { class: 'pd-port-name', text: p.name }),
							p.role ? badge(p.role, p.role === 'WAN' ? 'ok' : 'info') : null
						]),
						h('div', { class: 'pd-port-speed', text: p.carrier === false
							? t('Not connected') : p.speed || (p.carrier ? t('Connected') : '—') }),
						h('div', { class: 'pd-port-sub', text: p.counters
							? t('Since boot') + ' ↓ ' + fmtBytes(p.counters.rx) +
								' · ↑ ' + fmtBytes(p.counters.tx)
							: p.mac || '' })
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
			var model = state.model;
			/* never clobber a remark being typed */
			var active = document.activeElement;
			if (active && active.classList &&
				active.classList.contains('pd-remark-input') &&
				drawerBody.contains(active)) return;
			if (state.drawer.kind === 'client') paintClientDrawer(model);
			else if (state.drawer.kind === 'port') paintPortDrawer(model);
		}

		function paintClientDrawer(model) {
			var c = (model.clients || []).filter(function (x) {
				return x.key === state.drawer.key;
			})[0];
			if (!c) { closeDrawer(); return; }
			var name = displayName(c);
			drawerTitle.textContent = name;
			drawerSub.textContent = c.brand || groupLabel(c.group);
			setChildren(drawerIcon, icon(c.group === 'apple' ? 'phone'
				: c.group === 'xiaomi' ? 'router' : 'monitor'));
			drawerIcon.className = 'pd-drawer-icon pd-avatar-' + c.group;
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
			['wan', 'lan', 'clash'].forEach(function (key) {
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
			var model = buildModel(data);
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
			root.setAttribute('aria-busy', 'false');
			paintHero(model);
			paintInternet(model);
			paintTopology(model);
			paintTraffic();
			paintResources(model);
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
			classifyNat: classifyNat,
			parseCpuStat: parseCpuStat,
			parseMeminfo: parseMeminfo,
			normalizeClients: normalizeClients,
			normalizePorts: normalizePorts,
			normalizeOpenClash: normalizeOpenClash,
			classifyClient: classifyClient,
			normalizeDeviceTraffic: normalizeDeviceTraffic,
			normalizeClientBlocks: normalizeClientBlocks,
			normalizeClashConnections: normalizeClashConnections,
			normalizeGatewayLatency: normalizeGatewayLatency,
			fmtBytes: fmtBytes
		}
	};
})(window, document);
