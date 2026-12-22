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
 *     egressIp, clientBlocks }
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
		gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.5 7.5 0 0 0-2.6-1.5L14 2.6h-4l-.5 2.5A7.5 7.5 0 0 0 6.9 6.6l-2.3-1-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-1a7.5 7.5 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.5 7.5 0 0 0 2.6-1.5l2.3 1 2-3.4z"/>',
		sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
		phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18.5h2"/>',
		monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/>',
		gauge: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l3.5-4.5"/><circle cx="12" cy="16" r="1.3" fill="currentColor" stroke="none"/>',
		play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5l4.5-2.5z"/>',
		game: '<path d="M7 8h10a5 5 0 0 1 5 5v1a3.5 3.5 0 0 1-6.2 2.2L14.5 15h-5l-1.3 1.2A3.5 3.5 0 0 1 2 14v-1a5 5 0 0 1 5-5z"/><path d="M8 11v4M6 13h4M16.5 11.5h.01M18.5 14h.01"/>',
		chat: '<path d="M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>',
		/* standard USB trident: circle / arrow / square terminals */
		sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/>',
		pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
		sunrise: '<path d="M17 18a5 5 0 0 0-10 0"/><path d="M12 2v7M8 6l4-4 4 4M2 18h20M4 22h16"/>',
		sunset: '<path d="M17 18a5 5 0 0 0-10 0"/><path d="M12 9V2M8 6l4 4 4-4M2 18h20M4 22h16"/>',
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
	 * and focus survive the poll refresh. A node already in its slot is
	 * left untouched: appendChild() on an existing child still removes
	 * and reinserts it, which restarts its hover lift every poll — the
	 * card under a resting cursor dropped and re-lifted like a
	 * heartbeat. Only a genuine reorder/new node is moved. */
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
			if (container.children[idx] !== node)
				container.insertBefore(node, container.children[idx] || null);
		});
		Object.keys(map).forEach(function (key) {
			if (!seen[key]) {
				if (map[key].parentNode === container) container.removeChild(map[key]);
				delete map[key];
			}
		});
	}

	/* Skip DOM rebuilds when nothing visible changed (keeps hover alive).
	 * The language is part of the signature: after an in-place
	 * language switch the data is identical but every label must
	 * be rebuilt in the new language on the next poll. */
	function sigChanged(el, sig) {
		var lang = (window.Carbon && window.Carbon.lang) || '';
		var full = lang + '\u0000' + sig;
		if (el._pdSig === full) return false;
		el._pdSig = full;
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

	/* A routable public IPv4 only. The egress probe must never
	 * present the CGNAT/private WAN-interface address (or a
	 * documentation/reserved address from a bogus echo reply) as
	 * the address the internet sees. */
	function isPublicIPv4(ip) {
		var o = parseIPv4(ip);
		if (!o) return false;
		if (o[0] === 0 || o[0] === 10 || o[0] === 127 || o[0] >= 224)
			return false;
		if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return false;
		if (o[0] === 169 && o[1] === 254) return false;
		if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return false;
		if (o[0] === 192 && (o[1] === 168 ||
			(o[1] === 0 && (o[2] === 0 || o[2] === 2)) ||
			(o[1] === 88 && o[2] === 99))) return false;
		if (o[0] === 198 && ((o[1] === 18 || o[1] === 19) ||
			(o[1] === 51 && o[2] === 100))) return false;
		if (o[0] === 203 && o[1] === 0 && o[2] === 113) return false;
		return true;
	}

	function normalizeEgressIp(raw) {
		var ip = typeof raw === 'string' ? raw.trim()
			: obj(raw) && raw.available !== false
				? str(raw.ipv4 || raw.ip || raw.address) : null;
		return ip && isPublicIPv4(ip) ? ip : null;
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

	/* Wi-Fi generation from htmode (HE40/VHT80/HT20/EHT320), iwinfo
	 * hwmodes (802.11ax/ac/n) or an AP-report gen field (wifi6/…).
	 * Null when nothing proves it — the node then shows bands. */
	function wifiGen(value) {
		var vals = Array.isArray(value) ? value : [value], best = 0;
		vals.forEach(function (v) {
			var s = String(v || '').toLowerCase(), g = 0;
			if (/eht|802\.11be|wifi ?7/.test(s)) g = 7;
			else if (/(^|[^a-z])he\d|802\.11ax|wifi ?6/.test(s)) g = 6;
			else if (/vht|802\.11ac|wifi ?5/.test(s)) g = 5;
			else if (/(^|[^a-z])ht\d|802\.11n|wifi ?4/.test(s)) g = 4;
			if (g > best) best = g;
		});
		return best ? 'WiFi ' + best : null;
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
					gen: wifiGen([cfg.htmode, ic.htmode, iw && iw.htmode,
						riw && riw.htmode].concat(
						arr(iw && iw.hwmodes), arr(riw && riw.hwmodes))),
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
			/* negative age = router clock stepped back after the
			 * report was written; the backend already judged
			 * freshness, so clamp instead of dropping the list */
			if (age != null && age < 0) age = 0;
			if (age != null && age > 180) return;
			var name = str(ap.name) || 'AP';
			var count = 0;
			arr(ap.stations).forEach(function (st) {
				if (!obj(st)) return;
				var mac = normMac(st.mac);
				if (!mac || stations[mac]) return;
				stations[mac] = {
					ssid: str(st.ssid),
					band: bandLabel(st.band),
					gen: wifiGen(st.gen),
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
					.filter(Boolean).join(' \u00b7 '),
				band: ap && ap.band || null, gen: ap && ap.gen || null,
				ssid: ap && ap.ssid || null,
				signal: st.signal != null && st.signal < 0 ? st.signal : null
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
				band: reported.band || null, gen: reported.gen || null,
				ssid: reported.ssid || null,
				signal: reported.signal != null && reported.signal < 0
					? reported.signal : null,
				ap: reported.ap || null, confirmed: true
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

	/* Speed class only groups sockets for the empty-tile cap
	 * below (USB3-class vs USB2-class root hub); it is not part
	 * of the socket label — tiles are simply USB-1, USB-2, … in
	 * display order, and the device's real Mbps shows in the
	 * tile sub-line. */
	function usbSpeedClass(speed) {
		return (num(speed) || 0) >= 5000 ? 'usb3' : 'usb2';
	}

	/* Physical USB ports, one tile each, labelled USB-1, USB-2, …
	 * in display order (faster sockets first). The
	 * view provider enumerates root-hub ports from sysfs with their
	 * removable / connect_type flags; removable (hotplug) ports
	 * are physical sockets, and when no port carries those flags
	 * (unknown on boards without ACPI/DT port info) the enumerated
	 * ports are shown minus explicitly fixed/not-used ones. A USB3
	 * socket also appears as a USB2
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
			/* Firmware often marks every controller port hotplug
			 * (real box: 12 logical ports, 8 after companion
			 * folding) while the chassis only wires 4 sockets
			 * (2x USB3 + 2x USB2), and sysfs cannot tell an
			 * unwired hotplug port from an empty socket. Cap
			 * empty tiles at two per version so the section
			 * shows USB-1..USB-4; connected tiles
			 * are always kept, wherever they are plugged in. */
			var connectedByClass = Object.create(null);
			tiles.forEach(function (tile) {
				if (tile.devices.length) {
					var v = usbSpeedClass(tile.speed);
					connectedByClass[v] =
						(connectedByClass[v] || 0) + 1;
				}
			});
			var emptyKept = Object.create(null);
			tiles = tiles.filter(function (tile) {
				if (tile.devices.length) return true;
				var v = usbSpeedClass(tile.speed);
				var allowance = Math.max(0,
					2 - (connectedByClass[v] || 0));
				emptyKept[v] = (emptyKept[v] || 0) + 1;
				return emptyKept[v] <= allowance;
			});
			tiles.forEach(function (tile, i) {
				tile.label = 'USB-' + (i + 1);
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
				removable: str(p.removable),
				connectType: str(p.connectType),
				physical: str(p.removable) === 'removable' ||
					str(p.connectType) === 'hotplug',
				companionBus: num(p.companionBus) || 0,
				companionPort: num(p.companionPort) || 0,
				devices: []
			};
		}).filter(Boolean);
		/* Physical screening, tiered. connect_type=hotplug is
		 * authoritative when the firmware reports it (real N150
		 * box: usb1-port1..8 + usb2-port1..4 hotplug, usb1-port
		 * 9..12 unknown — 12 logical ports, 8 sockets after the
		 * USB2 companions fold into USB3), so unknown ports are
		 * dropped even if removable says otherwise. Without any
		 * hotplug flag, removable=removable decides. */
		var physical = ports.filter(function (p) {
			return p.connectType === 'hotplug';
		});
		if (!physical.length)
			physical = ports.filter(function (p) { return p.physical; });
		/* No port flagged removable/hotplug: boards without ACPI/DT
		 * port info report removable/connect_type as "unknown" for
		 * every socket (and the flags may be unreadable), which used
		 * to hide all empty sockets behind "No USB devices
		 * detected" even though the machine has USB ports. Show the
		 * enumerated root-hub ports themselves, dropping only ports
		 * explicitly marked fixed/hardwired/not used. */
		if (!physical.length)
			physical = ports.filter(function (p) {
				return p.removable !== 'fixed' &&
					p.connectType !== 'hardwired' &&
					p.connectType !== 'not used';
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
		/* DNS tile shows IPv4 servers only; addresses live in the IPv4 / IPv6 tile */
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
		var ports = normalizePorts(devices, picks, normalizeUsb(data.usbDevices));
		if (clients && ports) clients.forEach(function (c) {
			if (!c.access || c.access.kind !== 'wired' || !c.access.port) return;
			var port = ports.filter(function (p) { return p.name === c.access.port; })[0];
			if (port && port.speed)
				c.access.speed = String(port.speed).replace(/\s+[FH]D$/, '');
		});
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
			ports: ports,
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
			egressIp: normalizeEgressIp(data.egressIp),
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

	/* Topology branches: LAN and Wi-Fi only, shown as the name, a
	 * device-count badge and one detail line (LAN port speed such
	 * as 1G; Wi-Fi generation such as WiFi 6, or its bands when no
	 * generation is proven — never invented). Clients are split by their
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
		var lanSpeeds = [];
		(model.ports || []).forEach(function (p) {
			if (p.role !== 'LAN' || p.carrier === false || !p.speed) return;
			var v = String(p.speed).replace(/\s+[FH]D$/, '');
			if (lanSpeeds.indexOf(v) < 0) lanSpeeds.push(v);
		});
		var gens = aps.map(function (ap) { return ap.gen; });
		var bands = aps.map(function (ap) { return ap.band; });
		if (model.apStations) Object.keys(model.apStations.stations)
			.forEach(function (mac) {
				var st = model.apStations.stations[mac];
				gens.push(st.gen); bands.push(st.band);
			});
		var wifiLine = wifiGen(gens) || bands.filter(function (b, i) {
			return b && bands.indexOf(b) === i;
		}).sort().join(' \u00b7 ') || null;
		return [
			{
				key: 'lan', kind: 'lan', icon: 'lan', title: 'LAN',
				badge: clients ? t('%d devices', wired) : null,
				badgeKind: 'info',
				lines: lanSpeeds.length ? [lanSpeeds.join(' \u00b7 ')] : []
			},
			{
				key: 'wifi', kind: 'wifi', icon: 'wifi', title: t('Wi-Fi'),
				badge: wifiBadge, badgeKind: wifiBadgeKind,
				lines: wifiLine && wifiBadgeKind !== 'muted' ? [wifiLine] : []
			}
		];
	}

	/* Leaf link colours: each brand leaf gets its own colour so the
	 * crossing LAN/Wi-Fi streams into different brands are told apart
	 * at a glance (Apple graphite, Xiaomi orange, Espressif red, HP
	 * blue, …) instead of every leaf sharing the branch blue/purple.
	 * The base is the brand glyph's tile colour (glyph.bg); inverted
	 * glyphs (Apple/Sony/ASUS/…: white mark on a black tile, no bg)
	 * take a graphite-family tone, hashed per brand so two such
	 * brands still differ, and a brand with no glyph colour at all
	 * takes a hashed slot from a colourful palette. Light/dark are
	 * both derived up front (CSS picks via [data-darkmode], so a
	 * theme toggle recolours instantly): very light brand colours
	 * (realme yellow, Android green) are deepened for the light
	 * card, very dark ones (Samsung navy, OPPO green, graphite)
	 * are lifted for the dark card, hue always preserved. */
	function hexToHsl(hex) {
		var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
		if (!m) return null;
		var n = parseInt(m[1], 16);
		var r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
		var max = Math.max(r, g, b), min = Math.min(r, g, b);
		var l = (max + min) / 2, h = 0, s = 0, d = max - min;
		if (d) {
			s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
			if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
			else if (max === g) h = ((b - r) / d + 2) / 6;
			else h = ((r - g) / d + 4) / 6;
		}
		return { h: h, s: s, l: l };
	}
	function hslToHex(hsl) {
		var h = hsl.h, s = hsl.s, l = hsl.l;
		var f = function (p, q, t) {
			if (t < 0) t += 1;
			if (t > 1) t -= 1;
			if (t < 1 / 6) return p + (q - p) * 6 * t;
			if (t < 1 / 2) return q;
			if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
			return p;
		};
		var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
		var rgb = s === 0 ? [l, l, l]
			: [f(p, q, h + 1 / 3), f(p, q, h), f(p, q, h - 1 / 3)];
		return '#' + rgb.map(function (v) {
			var hex = Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16);
			return hex.length < 2 ? '0' + hex : hex;
		}).join('');
	}
	var LEAF_GRAPHITE = ['#3a3a3c', '#334155', '#1f2937', '#374151', '#3f3f46', '#2f3e46'];
	var LEAF_GRAPHITE_BY_KEY = { apple: '#3a3a3c', sony: '#334155',
		asus: '#2f3e46', honor: '#3f3f46', dji: '#1f2937' };
	var LEAF_PALETTE = ['#0d9f9b', '#e8870b', '#db2777', '#7c3aed',
		'#0891b2', '#65a30d', '#dc2626', '#2563eb', '#9333ea', '#0f766e'];
	function brandLinkColors(key, brand, glyph) {
		if (key === 'other')
			return { light: '#8e8e93', dark: '#aeaeb2' };
		var base = glyph && glyph.bg;
		if (!hexToHsl(base)) {
			var seed = String(key || brand || ''), hash = 0;
			for (var i = 0; i < seed.length; i++)
				hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
			base = (key === 'apple' || (glyph && glyph.inv))
				? LEAF_GRAPHITE[hash % LEAF_GRAPHITE.length]
				: LEAF_PALETTE[hash % LEAF_PALETTE.length];
			if (LEAF_GRAPHITE_BY_KEY[key]) base = LEAF_GRAPHITE_BY_KEY[key];
		}
		var hsl = hexToHsl(base);
		var n = parseInt(base.slice(1), 16);
		var lin = function (v) {
			v /= 255;
			return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
		};
		var lum = 0.2126 * lin(n >> 16 & 255) + 0.7152 * lin(n >> 8 & 255) +
			0.0722 * lin(n & 255);
		var light = { h: hsl.h, s: hsl.s, l: hsl.l };
		/* HSL lightness alone misses how pale yellow/green/cyan brand
		 * colours look on the light card, so gate on luminance too */
		if (lum > 0.45) light.l = Math.min(light.l, 0.44);
		else if (light.l > 0.68) light.l = 0.58;
		if (light.l < 0.14) light.l = 0.22;
		var dark = { h: hsl.h, s: hsl.s, l: hsl.l };
		if (dark.l < 0.60) dark.l = 0.60;
		if (dark.s > 0.08 && dark.s < 0.18) dark.s = 0.18;
		return { light: hslToHex(light), dark: hslToHex(dark) };
	}

	/* One merged brand-leaf group to the right of the LAN + Wi-Fi
	 * branches, generated from the brands actually present among the
	 * active clients: one leaf per identified brand (with its brand
	 * glyph), unknown/unbranded clients aggregated into a single
	 * "Other devices" leaf, always last. Counts are totals over the
	 * same active clients as the online list, regardless of access
	 * kind, so a leaf's count matches the rows its click filter shows.
	 * Each leaf records the branch(es) its terminals really arrive
	 * on (unknown access keeps both possibilities), and only those
	 * links are drawn. */
	function topologyLeaves(model, isActive) {
		var clients = model.clients
			? model.clients.filter(isActive ||
				function (c) { return c.active; }) : null;
		if (!clients) return [{ title: t('No data'), sub: '', branches: [] }];
		var byKey = Object.create(null), leaves = [];
		clients.forEach(function (c) {
			var key = clientBrandKey(c);
			var leaf = byKey[key];
			if (!leaf) {
				leaf = byKey[key] = { key: key, brand: c.brand || null,
					glyph: c.brandGlyph || null, group: c.group || 'pc', n: 0,
					branches: [] };
				leaves.push(leaf);
			}
			leaf.n++;
			var accessKind = c.access && c.access.kind;
			var leafBranches = accessKind === 'wifi' ? ['wifi']
				: accessKind === 'wired' ? ['lan'] : ['lan', 'wifi'];
			leafBranches.forEach(function (branch) {
				if (leaf.branches.indexOf(branch) < 0) leaf.branches.push(branch);
			});
			if (!leaf.brand && c.brand) leaf.brand = c.brand;
			if (!leaf.glyph && c.brandGlyph) leaf.glyph = c.brandGlyph;
		});
		if (!leaves.length)
			leaves.push({ key: 'other', brand: null, glyph: null, group: 'pc', n: 0, branches: [] });
		leaves.sort(function (a, b) {
			if ((a.key === 'other') !== (b.key === 'other'))
				return a.key === 'other' ? 1 : -1;
			if (b.n !== a.n) return b.n - a.n;
			return brandLeafLabel(a.key, a.brand)
				.localeCompare(brandLeafLabel(b.key, b.brand));
		});
		return leaves.map(function (leaf) {
			var colors = brandLinkColors(leaf.key, leaf.brand, leaf.glyph);
			return { title: brandLeafLabel(leaf.key, leaf.brand),
				sub: t('%d devices', leaf.n) + ' \u2192',
				group: leaf.key, access: 'online',
				brand: leaf.brand, glyph: leaf.glyph, iconGroup: leaf.group,
				branches: (leaf.branches || []).slice(),
				color: colors.light, colorDark: colors.dark };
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

	/* Associated-path highlight for the topology graph. The graph is
	 * layered (WAN -> core -> LAN/Wi-Fi branch -> brand leaf), so a
	 * hovered leaf lights only its own branch(es) plus core/WAN, a
	 * hovered branch lights the leaves actually reached through it,
	 * and WAN/core light the whole downstream tree. Link ids use
	 * "from>to" with the same node ids the renderer stamps on nodes. */
	function topologyHighlightPath(graph, nodeId) {
		if (!graph || !nodeId) return { nodes: [], links: [] };
		var wan = graph.wan || [], branches = graph.branches || [];
		var leaves = graph.leaves || [], core = graph.core || 'core';
		var nodes = [], links = [];
		var addNode = function (id) { if (id && nodes.indexOf(id) < 0) nodes.push(id); };
		var addLink = function (from, to) {
			var id = from + '>' + to;
			if (links.indexOf(id) < 0) links.push(id);
		};
		var addUpstream = function (branchKinds) {
			wan.forEach(function (id) { addNode(id); addLink(id, core); });
			addNode(core);
			(branchKinds || []).forEach(function (kind) {
				addNode('branch:' + kind); addLink(core, 'branch:' + kind);
			});
		};
		var addLeaf = function (leaf, branchKinds) {
			addNode(leaf.id);
			(leaf.branches || []).forEach(function (kind) {
				if (!branchKinds || branchKinds.indexOf(kind) >= 0)
					addLink('branch:' + kind, leaf.id);
			});
		};
		if (nodeId === core || wan.indexOf(nodeId) >= 0) {
			addUpstream(branches);
			leaves.forEach(function (leaf) { addLeaf(leaf, null); });
		} else if (nodeId.indexOf('branch:') === 0) {
			var kind = nodeId.slice(7);
			addUpstream([kind]);
			leaves.forEach(function (leaf) {
				if ((leaf.branches || []).indexOf(kind) >= 0) addLeaf(leaf, [kind]);
			});
		} else {
			var leaf = leaves.filter(function (item) { return item.id === nodeId; })[0];
			if (!leaf) return { nodes: [], links: [] };
			addUpstream(leaf.branches || []);
			addLeaf(leaf, null);
		}
		return { nodes: nodes, links: links };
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
			topoLeavesExpanded: false, topoHighlight: null, topoGraph: null, clientQuery: '', clientTab: 'online', clientAccess: 'all',
			chartPoints: [],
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
				if (weather.timer) clearInterval(weather.timer);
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

		/* ----- weather & environment (above internet information) -----
		 * Real Open-Meteo data fetched by the browser; nothing is
		 * estimated. Default city is Shenzhen (the login-page city);
		 * a manually chosen city is kept in this browser, and IP
		 * location only runs on demand from the drawer (a proxy exit
		 * must never silently move the weather). Preview builds may
		 * inject opts.weatherMock (normalised shape below) instead of
		 * fetching; the card then says so. */
		var WEATHER_PRESETS = {
			shenzhen: { label: 'Shenzhen', lat: 22.5431, lon: 114.0579, tz: 'Asia/Shanghai' },
			beijing: { label: 'Beijing', lat: 39.9042, lon: 116.4074, tz: 'Asia/Shanghai' },
			shanghai: { label: 'Shanghai', lat: 31.2304, lon: 121.4737, tz: 'Asia/Shanghai' },
			singapore: { label: 'Singapore', lat: 1.3521, lon: 103.8198, tz: 'Asia/Singapore' }
		};
		var weather = {
			mode: 'default', cityKey: 'shenzhen',
			label: WEATHER_PRESETS.shenzhen.label,
			lat: WEATHER_PRESETS.shenzhen.lat, lon: WEATHER_PRESETS.shenzhen.lon,
			tz: WEATHER_PRESETS.shenzhen.tz,
			unit: 'C', tab: 'hourly', data: null, live: false,
			loading: false, error: false, seq: 0, timer: null,
			mock: obj(opts.weatherMock) || null
		};
		(function loadWeatherPrefs() {
			try {
				var raw = window.localStorage &&
					window.localStorage.getItem('prism.dashboard.weather.v1');
				var p = raw ? JSON.parse(raw) : null;
				if (!obj(p)) return;
				if (p.unit === 'F' || p.unit === 'C') weather.unit = p.unit;
				if (p.tab === 'daily' || p.tab === 'hourly') weather.tab = p.tab;
				if (p.mode === 'manual' && str(p.label) &&
					num(p.lat) != null && num(p.lon) != null &&
					Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180) {
					weather.mode = 'manual';
					weather.cityKey = WEATHER_PRESETS[p.cityKey] ? p.cityKey : 'custom';
					weather.label = p.label;
					weather.lat = p.lat; weather.lon = p.lon;
					weather.tz = str(p.tz) || weather.tz;
				}
			} catch (e) { /* private mode: defaults stand */ }
		})();
		function saveWeatherPrefs() {
			try {
				if (window.localStorage)
					window.localStorage.setItem('prism.dashboard.weather.v1',
						JSON.stringify({
							mode: weather.mode, cityKey: weather.cityKey,
							label: weather.label, lat: weather.lat, lon: weather.lon,
							tz: weather.tz, unit: weather.unit, tab: weather.tab
						}));
			} catch (e) { /* ignore */ }
		}
		var WEATHER_CITY_LABELS = {
			Shenzhen: t('Shenzhen'), Beijing: t('Beijing'),
			Shanghai: t('Shanghai'), Singapore: t('Singapore')
		};
		function weatherLabelText(label) {
			return WEATHER_CITY_LABELS[label] || label;
		}
		function weatherTemp(c) {
			if (!isNum(c)) return '—';
			return String(weather.unit === 'F'
				? Math.round(c * 9 / 5 + 32) : Math.round(c));
		}
		function weatherCond(icon) {
			return {
				sunny: t('Sunny'), night: t('Clear night'),
				'partly-cloudy': t('Partly cloudy'), cloudy: t('Overcast'),
				fog: t('Fog'), rain: t('Rain'), thunder: t('Thunderstorm'),
				snow: t('Snow')
			}[icon] || t('Cloudy');
		}
		function weatherIconSvg(type) {
			var icons = {
				sunny: '<circle class="pd-wico-pulse" cx="12" cy="12" r="4.5" fill="rgba(245,158,11,.25)"/><path class="pd-wico-spin" d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/>',
				'partly-cloudy': '<circle class="pd-wico-pulse" cx="9.5" cy="9.5" r="4" fill="rgba(245,158,11,.24)"/><path class="pd-wico-rock" d="M9.5 3v1.5M4.5 9.5H3M6 6L5 5"/><path class="pd-wico-float" d="M17.5 19H9a5 5 0 1 1 4.8-6.4A3.5 3.5 0 1 1 17.5 19Z" fill="rgba(148,163,184,.22)"/>',
				cloudy: '<path class="pd-wico-float" d="M17.5 19H8a6 6 0 1 1 5.7-7.8A4 4 0 1 1 17.5 19Z" fill="rgba(148,163,184,.22)"/>',
				fog: '<path class="pd-wico-fog" d="M4 10h16"/><path class="pd-wico-fog pd-wico-fog-rev" d="M3 14h18"/><path class="pd-wico-fog" style="animation-delay:-1.2s" d="M5 18h14"/>',
				rain: '<path class="pd-wico-float" d="M17.5 16H8a5.5 5.5 0 1 1 5.3-7.1A3.8 3.8 0 1 1 17.5 16Z" fill="rgba(148,163,184,.22)"/><path class="pd-wico-rain" d="M9 19l-1 3"/><path class="pd-wico-rain" style="animation-delay:-.4s" d="M13 19l-1 3"/><path class="pd-wico-rain" style="animation-delay:-.8s" d="M17 19l-1 3"/>',
				thunder: '<path class="pd-wico-float" d="M17.5 15.5H8a5.5 5.5 0 1 1 5.3-7.1A3.8 3.8 0 1 1 17.5 15.5Z" fill="rgba(99,102,241,.22)"/><polyline class="pd-wico-bolt" points="13 13 10.5 17.5 13.5 17.5 11.5 22"/>',
				snow: '<path class="pd-wico-float" d="M17.5 16H8a5.5 5.5 0 1 1 5.3-7.1A3.8 3.8 0 1 1 17.5 16Z" fill="rgba(186,230,253,.28)"/><g fill="currentColor" stroke="none"><circle class="pd-wico-snow" cx="9" cy="19.5" r="1.2"/><circle class="pd-wico-snow" style="animation-delay:-.8s" cx="13" cy="21" r="1.2"/><circle class="pd-wico-snow" style="animation-delay:-1.6s" cx="17" cy="19.5" r="1.2"/></g>',
				night: '<path class="pd-wico-sway" d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" fill="rgba(129,140,248,.22)"/><circle class="pd-wico-twinkle" cx="17.5" cy="5.5" r="1" fill="currentColor" stroke="none"/>'
			};
			var span = h('span', { class: 'pd-weather-ico pd-weather-ico-' + (type || 'partly-cloudy'), 'aria-hidden': 'true' });
			span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
				(icons[type] || icons['partly-cloudy']) + '</svg>';
			return span;
		}
		function weatherFx(theme) {
			var fx = h('div', { class: 'pd-weather-fx', 'aria-hidden': 'true' });
			var cloudPath = 'M 36 80 H 124 A 18 18 0 0 0 116 46 A 27 27 0 0 0 64 40 A 18 18 0 0 0 36 50 A 16 16 0 0 0 36 80 Z';
			function cloud(cls, style, fill, opacity) {
				var svg = svgEl('svg', { class: cls, style: style,
					viewBox: '0 0 160 96', fill: 'none' });
				svg.appendChild(svgEl('path', { d: cloudPath, fill: fill,
					'fill-opacity': opacity }));
				return svg;
			}
			function sun(small) {
				var wrap = h('div', { class: 'pd-fx-sun-wrap',
					style: small ? 'top:2px;right:12px;width:86px;height:86px;opacity:.88' : null });
				if (!small) wrap.appendChild(h('div', { class: 'pd-fx-sun-halo-outer' }));
				wrap.append(h('div', { class: 'pd-fx-sun-halo-inner' }),
					h('div', { class: 'pd-fx-sun-core',
						style: small ? 'width:34px;height:34px' : null }));
				return wrap;
			}
			var i;
			if (theme === 'sunny') {
				fx.appendChild(sun(false));
			} else if (theme === 'partly-cloudy') {
				/* solid fill, no gradient id: repaints duplicate/remove
				 * ids and url(#id) paint can vanish (solar-arc pitfall) */
				fx.append(sun(true),
					cloud('pd-fx-white-cloud',
						'top:6px;right:10px;width:146px;height:88px',
						'#ffffff', '.92'),
					cloud('pd-fx-white-cloud',
						'top:54px;right:74px;width:112px;height:68px;animation-delay:-4s',
						'#ffffff', '.78'));
			} else if (theme === 'cloudy') {
				fx.append(
					cloud('pd-fx-dark-cloud',
						'top:-22px;left:-26px;width:236px;height:132px',
						'#334155', '.58'),
					cloud('pd-fx-dark-cloud',
						'top:-10px;right:-28px;width:228px;height:126px;animation-delay:-5s',
						'#475569', '.70'),
					cloud('pd-fx-dark-cloud',
						'top:24px;left:16%;width:196px;height:110px;animation-delay:-2.5s',
						'#cbd5e1', '.30'));
			} else if (theme === 'fog') {
				[['is-left', 'top:16px;height:36px'],
					['is-right', 'top:56px;height:44px;animation-delay:-3s'],
					['is-left', 'top:104px;height:40px;animation-delay:-6s'],
					['is-right', 'bottom:14px;height:34px;animation-delay:-2s']]
					.forEach(function (band) {
						fx.appendChild(h('div', {
							class: 'pd-fx-mist-band ' + band[0], style: band[1] }));
					});
			} else if (theme === 'rain' || theme === 'thunder') {
				var thunder = theme === 'thunder';
				var count = thunder ? 44 : 18;
				for (i = 0; i < count; i++) {
					fx.appendChild(h('span', { class: 'pd-fx-raindrop',
						style: 'left:' + ((i * (100 / count) + (i % 3) * 1.4) % 99).toFixed(1) +
							'%;height:' + (thunder ? 20 : 16) + 'px;animation-duration:' +
							(thunder ? 0.44 + (i % 4) * 0.08
								: 0.68 + (i % 4) * 0.14).toFixed(2) +
							's;animation-delay:-' + ((i % 9) * 0.13).toFixed(2) + 's' }));
				}
				if (thunder) {
					fx.appendChild(h('div', { class: 'pd-fx-flash' }));
					[['top:12px;right:26px;width:44px;height:78px', '#fef08a', '#f59e0b'],
						['top:24px;right:74px;width:28px;height:52px;animation-delay:.18s',
							'#e0e7ff', '#6366f1']].forEach(function (b) {
						var bolt = svgEl('svg', { class: 'pd-fx-bolt-svg',
							style: b[0], viewBox: '0 0 48 84', fill: 'none' });
						bolt.appendChild(svgEl('path', {
							d: 'M28 2 L10 42 H24 L15 80 L40 36 H25 L34 2 Z',
							fill: b[1], stroke: b[2], 'stroke-width': 1.6,
							'stroke-linejoin': 'round' }));
						fx.appendChild(bolt);
					});
				}
			} else if (theme === 'snow') {
				var ground = svgEl('svg', { class: 'pd-scenic-svg',
					viewBox: '0 0 320 220', preserveAspectRatio: 'none' });
				ground.appendChild(svgEl('path', {
					d: 'M0 192 Q 95 174 185 188 T 320 182 L 320 220 L 0 220 Z',
					fill: 'rgba(255,255,255,.22)' }));
				fx.appendChild(ground);
				for (i = 0; i < 20; i++) {
					var size = 3.2 + (i % 3) * 1.3;
					fx.appendChild(h('span', { class: 'pd-fx-snowflake',
						style: 'left:' + ((i * 5.1 + 2) % 97) + '%;width:' + size +
							'px;height:' + size + 'px;animation-duration:' +
							(2.6 + (i % 4) * 0.55).toFixed(1) +
							's;animation-delay:-' + ((i % 7) * 0.42).toFixed(2) + 's' }));
				}
				[22, 68, 84].forEach(function (left, idx) {
					var crystal = svgEl('svg', { class: 'pd-fx-snow-svg',
						style: 'left:' + left + '%;width:16px;height:16px;animation-duration:' +
							(4.2 + idx * 0.7) + 's;animation-delay:-' + (idx * 1.3) + 's',
						viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
						'stroke-width': 2 });
					crystal.appendChild(svgEl('path', {
						d: 'M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07' }));
					fx.appendChild(crystal);
				});
			} else if (theme === 'night') {
				var moon = svgEl('svg', { class: 'pd-fx-moon-svg',
					viewBox: '0 0 48 48', fill: 'none' });
				moon.appendChild(svgEl('path', {
					d: 'M36.5 31.2A16.5 16.5 0 0 1 16.8 11.5c0-1.6.2-3.1.7-4.5A17.5 17.5 0 1 0 41 30.5c-1.4.5-2.9.7-4.5.7Z',
					fill: '#fef08a' }));
				fx.append(moon, h('div', { class: 'pd-fx-meteor' }));
				for (i = 0; i < 24; i++) {
					var ssize = i % 4 === 0 ? 2.8 : 1.8;
					fx.appendChild(h('span', { class: 'pd-fx-star',
						style: 'left:' + ((i * 4.2 + 4) % 95) + '%;top:' +
							(8 + ((i * 17) % 64)) + '%;width:' + ssize + 'px;height:' +
							ssize + 'px;animation-duration:' +
							(1.2 + (i % 4) * 0.45).toFixed(1) + 's' }));
				}
			}
			return fx;
		}

		var weatherBadge = badge(t('Default city'), 'ok');
		/* Per-instance suffix for weather svg gradient ids (hourly
		 * trend): fixed ids duplicated/removed across repaints can
		 * make browsers drop the url(#id) paint entirely. */
		var weatherGradSeq = 0;
		/* Persistent scenic fx node: paintWeather rebuilds the whole
		 * card on every repaint, so a fresh fx layer restarts every
		 * sun/cloud/rain animation from phase 0 and the new card's
		 * gradient background can never transition (new element, and
		 * gradient backgrounds do not interpolate anyway) — switching
		 * scene flashed the whole card. Reuse the fx node while the
		 * theme is unchanged (animation phase survives tab/unit/
		 * refresh repaints), and on a theme change keep the outgoing
		 * fx + its gradient as a fading layer over the new scene. */
		var weatherFxNode = null, weatherFxTheme = null;
		/* Forecast/metrics nodes cached by content signature: a scene
		 * preview switch only changes the scenic card, so rebuilding
		 * the forecast restarted every icon animation from phase 0
		 * (icons visibly jumped) even though their data was identical. */
		var weatherForecastCache = { key: null, node: null };
		var weatherNowCache = null;
		var weatherMetricsCache = { key: null, node: null };
		var weatherTabBtns = {}, weatherUnitBtns = {};
		var weatherTools = h('div', { class: 'pd-weather-tools' });
		var weatherForecastTabs = h('div', { class: 'pd-tabs', role: 'tablist',
			'aria-label': t('Weather') });
		[['hourly', t('Hourly')], ['daily', t('5 days')]]
			.forEach(function (pair) {
				var btn = h('button', { class: 'pd-tab', type: 'button', role: 'tab',
					text: pair[1] });
				btn.addEventListener('click', function () {
					weather.tab = pair[0];
					saveWeatherPrefs();
					paintWeather();
				});
				weatherTabBtns[pair[0]] = btn;
				weatherForecastTabs.appendChild(btn);
			});
		var weatherUnitTabs = h('div', { class: 'pd-tabs', role: 'tablist',
			'aria-label': t('Temperature unit') });
		['C', 'F'].forEach(function (u) {
			var btn = h('button', { class: 'pd-tab', type: 'button', role: 'tab',
				text: '°' + u });
			btn.addEventListener('click', function () {
				weather.unit = u;
				saveWeatherPrefs();
				paintWeather();
			});
			weatherUnitBtns[u] = btn;
			weatherUnitTabs.appendChild(btn);
		});
		var weatherRefreshBtn = h('button', {
			class: 'pd-weather-refresh', type: 'button',
			'aria-label': t('Refresh weather'), title: t('Refresh weather')
		});
		weatherRefreshBtn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>';
		weatherRefreshBtn.addEventListener('click', function () {
			loadWeather(true);
		});
		weatherTools.append(weatherForecastTabs, weatherUnitTabs, weatherRefreshBtn);
		var weatherCard = card('pd-span-12 pd-weather-card',
			t('Weather'), weatherTools);
		weatherCard.head.querySelector('.pd-card-title')
			.prepend(icon('sun'));
		weatherCard.head.querySelector('.pd-card-title')
			.appendChild(weatherBadge);
		var weatherBody = h('div', { class: 'pd-weather-body' });
		weatherCard.body.appendChild(weatherBody);
		root.appendChild(weatherCard.el);
		/* ----- solar terms / Chinese almanac + public holidays -----
		 * Paste inside mount(), after the weather card (uses the mount
		 * scope helpers h/card/badge/icon/t/setChildren and toast).
		 * No globals are created and no inline handlers are used:
		 * every control carries data-action and the two card elements
		 * delegate click/change/keydown.
		 *
		 * Usage:
		 *   var calendarModules = buildCalendarModules();
		 *   root.appendChild(calendarModules.almanacEl);
		 *   root.appendChild(calendarModules.holidayEl);
		 *   // from paintWeather(), when the weather theme changes:
		 *   calendarModules.setWeatherTheme(theme);
		 *   // language switch is handled internally via the
		 *   // prism:languagechange event; repaint() is also exposed
		 *   // for manual refresh. The 2s poll must NOT call repaint().
		 *   // calendarModules.getDayStatus(y, m, d) mirrors the
		 *   // reference holiday lookup for forecast badges.
		 * buildAlmanacCard()/buildHolidayCard() are convenience
		 * wrappers over one shared buildCalendarModules() instance.
		 *
		 * State (selectedYmd, activeTab, region, year, themeMode,
		 * weatherTheme) lives in this closure; repaint() only rebuilds
		 * the card bodies and header badges, so state survives it.
		 * Only themeMode ('sync' follow weather / 'independent') is
		 * persisted, in localStorage prism.dashboard.calendar.v1.
		 * All rendered strings are local constants or algorithm
		 * output (no user input is interpolated into HTML); the one
		 * innerHTML use is the solar-term SVG artwork built from the
		 * fixed scene table plus validated numbers. The date input
		 * value is strictly validated (shape, 1950-2099 range and a
		 * JDN round-trip) before it can move the selected date. */
		var calModulesShared = null;
		var calModuleSeq = 0;

		function buildCalendarModules() {
			calModuleSeq += 1;
			var calSeq = calModuleSeq;
			var calToast = (typeof toast === 'function') ? toast : function () {};
			var CAL_PREFS_KEY = 'prism.dashboard.calendar.v1';
			var CAL_WEATHER_THEMES = ['sunny', 'partly-cloudy', 'cloudy',
				'fog', 'rain', 'thunder', 'snow', 'night'];
			var state = {
				selectedYmd: null, activeTab: 'yiji',
				region: 'CN', year: null, userPinnedYear: false,
				themeMode: 'sync', weatherTheme: 'partly-cloudy',
				termCache: {}, destroyed: false
			};
			(function loadCalPrefs() {
				try {
					var raw = window.localStorage &&
						window.localStorage.getItem(CAL_PREFS_KEY);
					var p = raw ? JSON.parse(raw) : null;
					if (p && (p.themeMode === 'sync' ||
							p.themeMode === 'independent'))
						state.themeMode = p.themeMode;
				} catch (e) { /* private mode: default stands */ }
			})();
			function saveCalPrefs() {
				try {
					if (window.localStorage)
						window.localStorage.setItem(CAL_PREFS_KEY,
							JSON.stringify({ themeMode: state.themeMode }));
				} catch (e) { /* ignore */ }
			}
			/* Chinese proper nouns in a Chinese UI; pinyin/English in
			 * any other UI. Carbon.lang is 'zh' or 'en'; with no
			 * Carbon (preview) the Chinese terms stand, matching the
			 * reference screenshots. */
			function calIsZh() {
				var lang = window.Carbon && window.Carbon.lang;
				return !lang || String(lang).indexOf('zh') === 0;
			}
			function calPad2(n) { return (n < 10 ? '0' : '') + n; }
			function calYmdStr(ymd) {
				return ymd.y + '-' + calPad2(ymd.m) + '-' + calPad2(ymd.d);
			}

			/* ===== almanac data (verbatim from the reference) ===== */
			var CAL_STEMS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
			var CAL_BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
			var CAL_ZODIACS = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
			var CAL_WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
			var CAL_WEEK_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
			var CAL_NAYIN = [
				'海中金', '炉中火', '大林木', '路旁土', '剑锋金', '山头火',
				'涧下水', '城头土', '白蜡金', '杨柳木', '泉中水', '屋上土',
				'霹雳火', '松柏木', '长流水', '沙中金', '山下火', '平地木',
				'壁上土', '金箔金', '覆灯火', '天河水', '大驿土', '钗钏金',
				'桑柘木', '大溪水', '沙中土', '天上火', '石榴木', '大海水'
			];
			var CAL_JIANCHU = ['建', '除', '满', '平', '定', '执', '破', '危', '成', '收', '开', '闭'];
			var CAL_TWELVE_STARS = [
				{ name: '青龙', good: true }, { name: '明堂', good: true },
				{ name: '天刑', good: false }, { name: '朱雀', good: false },
				{ name: '金匮', good: true }, { name: '天德', good: true },
				{ name: '白虎', good: false }, { name: '玉堂', good: true },
				{ name: '天牢', good: false }, { name: '玄武', good: false },
				{ name: '司命', good: true }, { name: '勾陈', good: false }
			];
			var CAL_MANSIONS = [
				{ n: '角木蛟', j: 1 }, { n: '亢金龙', j: 0 }, { n: '氐土貉', j: 0 }, { n: '房日兔', j: 1 },
				{ n: '心月狐', j: 0 }, { n: '尾火虎', j: 1 }, { n: '箕水豹', j: 1 }, { n: '斗木獬', j: 1 },
				{ n: '牛金牛', j: 0 }, { n: '女土蝠', j: 0 }, { n: '虚日鼠', j: 0 }, { n: '危月燕', j: 0 },
				{ n: '室火猪', j: 1 }, { n: '壁水獝', j: 1 }, { n: '奎木狼', j: 0 }, { n: '娄金狗', j: 1 },
				{ n: '胃土雉', j: 1 }, { n: '昴日鸡', j: 0 }, { n: '毕月乌', j: 1 }, { n: '觜火猴', j: 0 },
				{ n: '参水猿', j: 1 }, { n: '井木犴', j: 1 }, { n: '鬼金羊', j: 0 }, { n: '柳土獐', j: 0 },
				{ n: '星日马', j: 0 }, { n: '张月鹿', j: 1 }, { n: '翼火蛇', j: 0 }, { n: '轸水蚓', j: 1 }
			];
			var CAL_TAISHEN = [
				'占门碓 外东南', '碓磨厕 外东南', '厨灶炉 外正南', '仓库门 外正南', '房床栖 外正南', '占门床 外正南',
				'占碓磨 外正南', '厨灶厕 外西南', '仓库炉 外西南', '房床门 外西南', '占门栖 外西南', '碓磨床 外西南',
				'厨灶碓 外西南', '仓库厕 外正西', '房床炉 外正西', '占门门 外正西', '碓磨栖 外正西', '厨灶床 外正西',
				'仓库碓 外西北', '房床厕 外西北', '占门炉 外西北', '碓磨门 外西北', '厨灶栖 外西北', '仓库床 外西北',
				'房床碓 外正北', '占门厕 外正北', '碓磨炉 外正北', '厨灶门 外正北', '仓库栖 外正北', '房床床 房内北',
				'占门碓 房内北', '碓磨厕 房内北', '厨灶炉 房内北', '仓库门 房内北', '房床栖 房内中', '占门床 房内中',
				'占碓磨 房内南', '厨灶厕 房内南', '仓库炉 房内南', '房床门 房内南', '占门栖 房内南', '碓磨床 房内南',
				'厨灶碓 房内东', '仓库厕 房内东', '房床炉 房内东', '占门门 房内东', '碓磨栖 房内东', '厨灶床 房内东',
				'仓库碓 房内东', '房床厕 房内东', '占门炉 房内中', '碓磨门 外东北', '厨灶栖 外东北', '仓库床 外东北',
				'房床碓 外东北', '占门厕 外东北', '碓磨炉 外东北', '厨灶门 外东北', '仓库栖 外东北', '房床床 外东北'
			];
			var CAL_PENGZU_STEM = [
				'甲不开仓财物耗散', '乙不栽植千株不长', '丙不修灶必见灾殃', '丁不剃头头必生疮', '戊不受田田主不祥',
				'己不破券二比并亡', '庚不经络织机虚张', '辛不合酱主人不尝', '壬不泱水更难提防', '癸不词讼理弱敌强'
			];
			var CAL_PENGZU_BRANCH = [
				'子不问卜自惹祸殃', '丑不冠带主不还乡', '寅不祭祀神鬼不尝', '卯不穿井水泉不香', '辰不哭泣必主重丧', '巳不远行财物伏藏',
				'午不苫盖屋主更张', '未不服药毒气入肠', '申不安床鬼祟入房', '酉不会客醉坐颠狂', '戌不吃犬作怪上床', '亥不嫁娶不利新郎'
			];
			var CAL_DIR_MAP = [
				{ xi: '东北', fu: '正北', cai: '东北' }, { xi: '西北', fu: '西南', cai: '正东' },
				{ xi: '西南', fu: '西北', cai: '西南' }, { xi: '正南', fu: '正西', cai: '正南' },
				{ xi: '东南', fu: '东北', cai: '正北' }, { xi: '东北', fu: '正北', cai: '正北' },
				{ xi: '西北', fu: '西南', cai: '正东' }, { xi: '西南', fu: '西北', cai: '正西' },
				{ xi: '正南', fu: '东南', cai: '正南' }, { xi: '东南', fu: '正北', cai: '正北' }
			];
			var CAL_YIJI_MAP = {
				'建': { yi: ['祭祀', '祈福', '求嗣', '斋醮', '纳采', '订盟', '裁衣', '冠笄', '赴任', '出行'], ji: ['动土', '开仓', '掘井', '嫁娶', '破土', '安葬'] },
				'除': { yi: ['祭祀', '祈福', '解除', '沐浴', '扫舍', '治病', '求医', '坏垣', '修饰垣墙'], ji: ['嫁娶', '开市', '交易', '立券', '出行', '赴任', '移徙'] },
				'满': { yi: ['纳采', '订盟', '开市', '交易', '立券', '出行', '会亲友', '安机械', '竖柱', '上梁', '安床', '安门', '解除', '安葬'], ji: ['嫁娶', '动土', '破土', '祈福', '出火', '入宅'] },
				'平': { yi: ['祭祀', '修饰垣墙', '平治道涂', '扫舍', '沐浴', '结网', '塞穴'], ji: ['嫁娶', '移徙', '入宅', '开市', '交易', '破土', '安葬', '出行'] },
				'定': { yi: ['祭祀', '祈福', '纳采', '订盟', '嫁娶', '冠笄', '入学', '裁衣', '会亲友', '移徙', '入宅', '交易', '立券'], ji: ['词讼', '出行', '动土', '破土', '栽种', '掘井'] },
				'执': { yi: ['祭祀', '祈福', '求嗣', '捕捉', '畋猎', '结网', '纳采', '订盟', '解除', '立券'], ji: ['开市', '交易', '移徙', '入宅', '出行', '开仓', '出货财'] },
				'破': { yi: ['破屋', '坏垣', '治病', '求医', '解除', '扫舍'], ji: ['嫁娶', '开市', '交易', '移徙', '入宅', '祈福', '出行', '动土', '诸事不宜'] },
				'危': { yi: ['祭祀', '祈福', '安床', '解除', '纳采', '订盟', '修造', '竖柱', '上梁'], ji: ['登高', '乘船', '出行', '嫁娶', '破土', '掘井', '栽种'] },
				'成': { yi: ['祭祀', '祈福', '纳采', '订盟', '嫁娶', '开市', '交易', '立券', '移徙', '入宅', '出行', '赴任', '入学', '修造', '安床', '安葬'], ji: ['词讼', '争执'] },
				'收': { yi: ['纳财', '纳畜', '开市', '交易', '立券', '祭祀', '祈福', '捕捉', '栽种', '塞穴'], ji: ['安葬', '破土', '启钻', '开仓', '出火', '嫁娶', '出行'] },
				'开': { yi: ['祭祀', '祈福', '求嗣', '纳采', '订盟', '嫁娶', '开市', '交易', '立券', '移徙', '入宅', '出行', '赴任', '修造', '动土', '栽种'], ji: ['安葬', '破土', '启钻', '伐木', '针灸'] },
				'闭': { yi: ['祭祀', '补垣', '塞穴', '结网', '筑堤', '扫舍', '沐浴'], ji: ['开市', '交易', '嫁娶', '出行', '移徙', '入宅', '破土', '针灸'] }
			};
			var CAL_HOUR_RANGES = [
				'23-01', '01-03', '03-05', '05-07', '07-09', '09-11',
				'11-13', '13-15', '15-17', '17-19', '19-21', '21-23'
			];
			var CAL_SOLAR_TERMS = [
				{ name: '小寒', lon: 285, m: 1, d: 5, season: 'winter', sLabel: '冬', pentads: ['雁北乡', '鹊始巢', '雉始雊'], tip: '防风御寒护头足，宜食温热药膳粥品' },
				{ name: '大寒', lon: 300, m: 1, d: 20, season: 'winter', sLabel: '冬', pentads: ['鸡始乳', '征鸟厉疾', '水泽腹坚'], tip: '岁末极寒时节，早睡晚起养藏精气' },
				{ name: '立春', lon: 315, m: 2, d: 4, season: 'spring', sLabel: '春', pentads: ['东风解冻', '蛰虫始振', '鱼陟负冰'], tip: '阳气初升宜春捂，少酸多甘疏肝气' },
				{ name: '雨水', lon: 330, m: 2, d: 19, season: 'spring', sLabel: '春', pentads: ['獭祭鱼', '鸿雁来', '草木萌动'], tip: '春雨渐润重祛湿，清淡饮食护脾胃' },
				{ name: '惊蛰', lon: 345, m: 3, d: 5, season: 'spring', sLabel: '春', pentads: ['桃始华', '仓庚鸣', '鹰化为鸠'], tip: '春雷启蛰多伸展，宜吃梨润肺防春燥' },
				{ name: '春分', lon: 0, m: 3, d: 20, season: 'spring', sLabel: '春', pentads: ['玄鸟至', '雷乃发声', '始电'], tip: '昼夜均分重平衡，起居调和莫过劳' },
				{ name: '清明', lon: 15, m: 4, d: 5, season: 'spring', sLabel: '春', pentads: ['桐始华', '田鼠化为鴽', '虹始见'], tip: '踏青舒怀畅情志，少发补虚调肝阳' },
				{ name: '谷雨', lon: 30, m: 4, d: 20, season: 'spring', sLabel: '春', pentads: ['萍始生', '鸣鸠拂其羽', '戴胜降于桑'], tip: '暮春湿重宜健脾，适量饮茶助清泄' },
				{ name: '立夏', lon: 45, m: 5, d: 5, season: 'summer', sLabel: '夏', pentads: ['蝼蝈鸣', '蚯蚓出', '王瓜生'], tip: '万物繁秀宜养心，午间小憩补精神' },
				{ name: '小满', lon: 60, m: 5, d: 21, season: 'summer', sLabel: '夏', pentads: ['苦菜秀', '靡草死', '麦秋至'], tip: '湿热初显忌生冷，多食苦味清心火' },
				{ name: '芒种', lon: 75, m: 6, d: 6, season: 'summer', sLabel: '夏', pentads: ['螳螂生', '鵙始鸣', '反舌无声'], tip: '暑湿渐盛勤补水，晚睡早起适度出汗' },
				{ name: '夏至', lon: 90, m: 6, d: 21, season: 'summer', sLabel: '夏', pentads: ['鹿角解', '蜩始鸣', '半夏生'], tip: '白昼最长阳极盛，清淡饮食避暑气' },
				{ name: '小暑', lon: 105, m: 7, d: 7, season: 'summer', sLabel: '夏', pentads: ['温风至', '蟋蟀居宇', '鹰始挚'], tip: '伏天将至护脾胃，莫贪冷饮护阳气' },
				{ name: '大暑', lon: 120, m: 7, d: 23, season: 'summer', sLabel: '夏', pentads: ['腐草为萤', '土润溽暑', '大雨时行'], tip: '暑湿交蒸重防暑，静心养神多饮汤' },
				{ name: '立秋', lon: 135, m: 8, d: 7, season: 'autumn', sLabel: '秋', pentads: ['凉风至', '白露生', '寒蝉鸣'], tip: '早晚转凉仍防燥，收敛神气早入眠' },
				{ name: '处暑', lon: 150, m: 8, d: 23, season: 'autumn', sLabel: '秋', pentads: ['鹰乃祭鸟', '天地始肃', '禾乃登'], tip: '暑退秋爽防秋乏，滋阴润肺多食果蔬' },
				{ name: '白露', lon: 165, m: 9, d: 7, season: 'autumn', sLabel: '秋', pentads: ['鸿雁来', '玄鸟归', '群鸟养羞'], tip: '露凝寒生护脐腹，增酸减辛防秋凉' },
				{ name: '秋分', lon: 180, m: 9, d: 23, season: 'autumn', sLabel: '秋', pentads: ['雷始收声', '蛰虫坯户', '水始涸'], tip: '阴阳相半宜温润，常备银耳百合润燥' },
				{ name: '寒露', lon: 195, m: 10, d: 8, season: 'autumn', sLabel: '秋', pentads: ['鸿雁来宾', '雀入大水为蛤', '菊有黄华'], tip: '寒露脚不露，温水泡脚助安眠' },
				{ name: '霜降', lon: 210, m: 10, d: 23, season: 'autumn', sLabel: '秋', pentads: ['豺乃祭兽', '草木黄落', '蛰虫咸俯'], tip: '深秋平补护脾胃，防风保暖备冬衣' },
				{ name: '立冬', lon: 225, m: 11, d: 7, season: 'winter', sLabel: '冬', pentads: ['水始冰', '地始冻', '雉入大水为蜃'], tip: '万物潜藏宜静养，温补益肾避风寒' },
				{ name: '小雪', lon: 240, m: 11, d: 22, season: 'winter', sLabel: '冬', pentads: ['虹藏不见', '天气上升', '闭塞而成冬'], tip: '气温骤降护颈背，适度晒背补阳气' },
				{ name: '大雪', lon: 255, m: 12, d: 7, season: 'winter', sLabel: '冬', pentads: ['鹖鴠不鸣', '虎始交', '荔挺出'], tip: '仲冬进补正当时，温补助阳防寒护足' },
				{ name: '冬至', lon: 270, m: 12, d: 21, season: 'winter', sLabel: '冬', pentads: ['蚯蚓结', '麋角解', '水泉动'], tip: '一阳来复入数九，固本培元慎避大寒' }
			];

			/* English proper-noun tables, index-aligned with the
			 * Chinese tables above. Yi/ji chips show English only
			 * (Chinese kept in the title attribute) so the tag rows
			 * do not overflow; solar terms use the full English name
			 * in headlines/badges and the short form in the 24-term
			 * grid. */
			var CAL_STEM_PY = ['Jia', 'Yi', 'Bing', 'Ding', 'Wu', 'Ji',
				'Geng', 'Xin', 'Ren', 'Gui'];
			var CAL_BRANCH_PY = ['Zi', 'Chou', 'Yin', 'Mao', 'Chen', 'Si',
				'Wu', 'Wei', 'Shen', 'You', 'Xu', 'Hai'];
			var CAL_ZODIAC_EN = ['Rat', 'Ox', 'Tiger', 'Rabbit', 'Dragon',
				'Snake', 'Horse', 'Goat', 'Monkey', 'Rooster', 'Dog', 'Pig'];
			var CAL_MONTH_EN = ['January', 'February', 'March', 'April',
				'May', 'June', 'July', 'August', 'September', 'October',
				'November', 'December'];
			var CAL_WEEK_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday',
				'Thursday', 'Friday', 'Saturday'];
			var CAL_WEEK_EN_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu',
				'Fri', 'Sat'];
			var CAL_SIGN_EN = ['Capricorn', 'Aquarius', 'Pisces', 'Aries',
				'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra',
				'Scorpio', 'Sagittarius', 'Capricorn'];
			var CAL_NAYIN_EN = [
				'Metal in the Sea', 'Fire in the Furnace',
				'Wood of the Great Forest', 'Earth by the Roadside',
				"Metal of the Sword's Edge", 'Fire atop the Mountain',
				'Water in the Stream', 'Earth atop the City Wall',
				'White Wax Metal', 'Willow Wood', 'Water in the Spring',
				'Earth on the Roof', 'Thunderbolt Fire',
				'Pine and Cypress Wood', 'Long-flowing Water',
				'Metal in the Sand', 'Fire at the Foot of the Mountain',
				'Wood on the Plain', 'Earth on the Wall',
				'Gold Foil Metal', 'Fire of the Covered Lamp',
				'Water of the Milky Way',
				'Earth of the Great Post Road',
				'Hairpin and Bracelet Metal', 'Mulberry Wood',
				'Water of the Great Stream', 'Earth in the Sand',
				'Fire in the Sky', 'Pomegranate Wood',
				'Water of the Great Sea'];
			var CAL_JIANCHU_PY = ['Jian', 'Chu', 'Man', 'Ping', 'Ding',
				'Zhi', 'Po', 'Wei', 'Cheng', 'Shou', 'Kai', 'Bi'];
			var CAL_STAR_PY = ['Qinglong', 'Mingtang', 'Tianxing',
				'Zhuque', 'Jinkui', 'Tiande', 'Baihu', 'Yutang',
				'Tianlao', 'Xuanwu', 'Siming', 'Gouchen'];
			var CAL_MANSION_PY = [
				'Jiao Mu Jiao', 'Kang Jin Long', 'Di Tu He', 'Fang Ri Tu',
				'Xin Yue Hu', 'Wei Huo Hu', 'Ji Shui Bao', 'Dou Mu Xie',
				'Niu Jin Niu', 'Nu Tu Fu', 'Xu Ri Shu', 'Wei Yue Yan',
				'Shi Huo Zhu', 'Bi Shui Yu', 'Kui Mu Lang', 'Lou Jin Gou',
				'Wei Tu Zhi', 'Mao Ri Ji', 'Bi Yue Wu', 'Zi Huo Hou',
				'Shen Shui Yuan', 'Jing Mu An', 'Gui Jin Yang',
				'Liu Tu Zhang', 'Xing Ri Ma', 'Zhang Yue Lu',
				'Yi Huo She', 'Zhen Shui Yin'];
			var CAL_TERM_EN = [
				'Minor Cold', 'Major Cold', 'Beginning of Spring',
				'Rain Water', 'Awakening of Insects', 'Spring Equinox',
				'Clear and Bright', 'Grain Rain', 'Beginning of Summer',
				'Grain Buds', 'Grain in Ear', 'Summer Solstice',
				'Minor Heat', 'Major Heat', 'Beginning of Autumn',
				'End of Heat', 'White Dew', 'Autumn Equinox',
				'Cold Dew', 'Frost Descent', 'Beginning of Winter',
				'Minor Snow', 'Major Snow', 'Winter Solstice'];
			var CAL_TERM_EN_SHORT = [
				'Minor Cold', 'Major Cold', 'Spring Begins', 'Rain Water',
				'Insects Awaken', 'Spring Equinox', 'Clear & Bright',
				'Grain Rain', 'Summer Begins', 'Grain Buds',
				'Grain in Ear', 'Summer Solstice', 'Minor Heat',
				'Major Heat', 'Autumn Begins', 'End of Heat', 'White Dew',
				'Autumn Equinox', 'Cold Dew', 'Frost Descent',
				'Winter Begins', 'Minor Snow', 'Major Snow',
				'Winter Solstice'];
			var CAL_PENTAD_EN = [
				['Wild geese head north', 'Magpies start nesting', 'Pheasants begin to call'],
				['Hens start laying', 'Birds of prey hunt fiercely', 'Waters freeze solid'],
				['East wind thaws the ice', 'Hibernating insects stir', 'Fish rise under the ice'],
				['Otters offer fish', 'Wild geese arrive', 'Plants begin to sprout'],
				['Peach trees blossom', 'Orioles sing', 'Hawks turn into doves'],
				['Swallows arrive', 'Thunder begins', 'Lightning begins'],
				['Paulownia blossoms', 'Field mice turn into quails', 'Rainbows appear'],
				['Duckweed appears', 'Doves preen their feathers', 'Hoopoes alight on mulberry trees'],
				['Mole crickets chirp', 'Earthworms emerge', 'Snake gourds sprout'],
				['Bitter herbs flourish', 'Delicate grasses wither', 'Wheat ripens'],
				['Mantises hatch', 'Shrikes begin to sing', 'Mockingbirds fall silent'],
				['Deer shed their antlers', 'Cicadas begin to sing', 'Pinellia sprouts'],
				['Warm winds arrive', 'Crickets move indoors', 'Young hawks learn to hunt'],
				['Fireflies glow in rotting grass', 'Earth is damp and steamy', 'Heavy rains fall'],
				['Cool winds arrive', 'White dew forms', 'Autumn cicadas sing'],
				['Hawks offer their prey', 'Heaven and earth turn stern', 'Grain ripens'],
				['Wild geese arrive', 'Swallows depart', 'Birds store food'],
				['Thunder subsides', 'Insects seal their burrows', 'Waters begin to dry'],
				['Wild geese come as guests', 'Sparrows enter the sea as clams', 'Chrysanthemums bloom yellow'],
				['Jackals offer their prey', 'Plants yellow and fall', 'Insects all lie dormant'],
				['Water begins to freeze', 'Earth begins to freeze', 'Pheasants enter the sea as clams'],
				['Rainbows hide away', 'Qi ascends', 'Cold seals in winter'],
				['Winter birds fall silent', 'Tigers begin to mate', 'Iris shoots emerge'],
				['Earthworms knot together', 'Elk shed their antlers', 'Springs begin to stir']];
			var CAL_TIP_EN = [
				'Guard head and feet against wind and cold; warm soups and congee suit the season.',
				'Deep cold at year end: sleep early, rise late, and store energy.',
				'Yang qi first rises: dress warmly (spring chill lingers), favour sweet over sour to soothe the liver.',
				'Spring rain brings damp: eat lightly to protect spleen and stomach.',
				'Spring thunder wakes life: stretch often and eat pears to moisten the lungs.',
				'Day and night are equal: keep balance in rest and routine.',
				'Go out into the green to lift the spirits; nourish without stirring liver yang.',
				'Late-spring damp calls for spleen care; tea in moderation helps clear it.',
				'All things flourish: nourish the heart and nap at midday.',
				'Damp heat first appears: avoid raw and cold food; bitter flavours clear heart fire.',
				'Heat and damp grow: hydrate, sleep late and rise early, sweat moderately.',
				'Longest day, yang at its peak: eat lightly and avoid summer heat.',
				'Dog days approach: protect the spleen, go easy on cold drinks.',
				'Heat and damp steam together: guard against heatstroke, rest the mind, drink soups.',
				'Mornings and evenings cool: still guard against dryness, settle the spirit and sleep early.',
				'Heat recedes into autumn clarity: ward off autumn fatigue, moisten with fruit and vegetables.',
				'Dew condenses and cold is born: cover the navel, add sour and reduce pungent.',
				'Yin and yang are equal: warm and moisten, keep white fungus and lily at hand.',
				'Cold dew: keep feet covered and soak them warm before sleep.',
				'Late autumn: gentle tonics for the spleen, windproof layers ready for winter.',
				'All things hide away: keep quiet, warm-tonify the kidneys, avoid wind and cold.',
				'Temperatures drop sharply: protect neck and back, sun your back to replenish yang.',
				'Midwinter tonics are timely: warm and support yang, guard the feet from cold.',
				'Yang returns and the coldest count begins: consolidate the root and shun severe cold.'];
			var CAL_YIJI_EN = {
				'祭祀': 'Sacrifice', '祈福': 'Pray for blessings',
				'求嗣': 'Pray for a child', '斋醮': 'Taoist rite',
				'纳采': 'Betrothal gifts', '订盟': 'Engagement',
				'裁衣': 'Cut clothes', '冠笄': 'Coming-of-age rite',
				'赴任': 'Take up a post', '出行': 'Travel',
				'动土': 'Break ground', '开仓': 'Open the granary',
				'掘井': 'Dig a well', '嫁娶': 'Marriage',
				'破土': 'Break earth for burial', '安葬': 'Burial',
				'解除': 'Remove ill luck', '沐浴': 'Bathe',
				'扫舍': 'Clean house', '治病': 'Treat illness',
				'求医': 'See a doctor', '坏垣': 'Demolish walls',
				'修饰垣墙': 'Repair walls', '开市': 'Open for business',
				'交易': 'Trade', '立券': 'Sign contracts',
				'移徙': 'Move house', '会亲友': 'Meet family & friends',
				'安机械': 'Install machinery', '竖柱': 'Raise pillars',
				'上梁': 'Raise the roof beam', '安床': 'Set up a bed',
				'安门': 'Install a door', '出火': 'Move the stove',
				'入宅': 'Move into a new home', '平治道涂': 'Repair roads',
				'结网': 'Weave nets', '塞穴': 'Plug holes',
				'入学': 'Start school', '词讼': 'Litigation',
				'栽种': 'Planting', '捕捉': 'Catching',
				'畋猎': 'Hunting', '出货财': 'Ship out goods',
				'破屋': 'Demolish a house',
				'诸事不宜': 'Nothing advisable', '登高': 'Climb heights',
				'乘船': 'Boat travel', '争执': 'Disputes',
				'纳财': 'Receive wealth', '纳畜': 'Take in livestock',
				'启钻': 'Open a grave', '伐木': 'Fell timber',
				'针灸': 'Acupuncture', '补垣': 'Mend walls',
				'筑堤': 'Build dikes'
			};
			var CAL_PENGZU_STEM_EN = [
				'Jia: do not open the granary, lest wealth scatter',
				'Yi: do not plant, lest seedlings fail to grow',
				'Bing: do not repair the stove, lest disaster follow',
				'Ding: do not shave the head, lest sores form',
				'Wu: do not accept fields, lest the owner meet ill luck',
				'Ji: do not void contracts, lest both parties lose',
				'Geng: do not warp the loom, lest weaving come to nothing',
				'Xin: do not make sauce, lest the host not taste it',
				'Ren: do not dam water, lest it be hard to guard against',
				'Gui: do not litigate, lest your case be weak'];
			var CAL_PENGZU_BRANCH_EN = [
				'Zi: do not consult divination, lest trouble follow',
				'Chou: do not don cap and sash, lest one not return home',
				'Yin: do not offer sacrifice, lest spirits not partake',
				'Mao: do not dig a well, lest the water be foul',
				'Chen: do not weep, lest bereavement double',
				'Si: do not travel far, lest wealth be hidden away',
				'Wu: do not thatch the roof, lest the house be redone',
				'Wei: do not take medicine, lest toxins enter',
				'Shen: do not set up a bed, lest spirits enter the room',
				'You: do not entertain guests, lest drunken folly follow',
				'Xu: do not eat dog meat, lest strangeness come to bed',
				'Hai: do not marry, lest it harm the groom'];
			var CAL_DIR_EN = {
				'正东': 'due east', '正南': 'due south',
				'正西': 'due west', '正北': 'due north',
				'东北': 'northeast', '东南': 'southeast',
				'西南': 'southwest', '西北': 'northwest',
				'东': 'east', '南': 'south', '西': 'west', '北': 'north',
				'中': 'centre'
			};
			var CAL_FESTIVAL_EN = {
				'元旦': "New Year's Day", '劳动节': 'Labour Day',
				'国庆节': 'National Day', '圣诞节': 'Christmas Day',
				'春节': 'Spring Festival', '元宵节': 'Lantern Festival',
				'龙抬头': 'Dragon Head-raising Day',
				'端午节': 'Dragon Boat Festival', '七夕节': 'Qixi Festival',
				'中元节': 'Ghost Festival', '中秋节': 'Mid-Autumn Festival',
				'重阳节': 'Double Ninth Festival', '腊八节': 'Laba Festival',
				'北方小年': 'Northern Little New Year',
				'南方小年': 'Southern Little New Year',
				'除夕': "New Year's Eve"
			};
			var CAL_LUNAR_MONTH_PY = ['Zhengyue', 'Eryue', 'Sanyue',
				'Siyue', 'Wuyue', 'Liuyue', 'Qiyue', 'Bayue', 'Jiuyue',
				'Shiyue', 'Dongyue', 'Layue'];

			/* ===== almanac algorithms (reference logic, ES5) ===== */
			/* Current Beijing time (UTC+8) components. */
			function almNowUtc8() {
				var d = new Date(Date.now() + 8 * 3600000);
				return {
					y: d.getUTCFullYear(), m: d.getUTCMonth() + 1,
					d: d.getUTCDate(), h: d.getUTCHours(),
					min: d.getUTCMinutes()
				};
			}
			/* Julian day number for a Gregorian date. */
			function almToJdn(y, m, d) {
				var a = Math.floor((14 - m) / 12);
				var yy = y + 4800 - a;
				var mm = m + 12 * a - 3;
				return d + Math.floor((153 * mm + 2) / 5) + 365 * yy +
					Math.floor(yy / 4) - Math.floor(yy / 100) +
					Math.floor(yy / 400) - 32045;
			}
			/* Gregorian date back from a Julian day number. */
			function almFromJdn(jdn) {
				var l = jdn + 68569;
				var n = Math.floor((4 * l) / 146097);
				var l2 = l - Math.floor((146097 * n + 3) / 4);
				var i = Math.floor((4000 * (l2 + 1)) / 1461001);
				var l3 = l2 - Math.floor((1461 * i) / 4) + 31;
				var j = Math.floor((80 * l3) / 2447);
				var d = l3 - Math.floor((2447 * j) / 80);
				var l4 = Math.floor(j / 11);
				var m = j + 2 - 12 * l4;
				var y = 100 * (n - 49) + i + l4;
				return { y: y, m: m, d: d };
			}
			/* Meeus apparent solar longitude + VSOP87D main
			 * perturbation terms (planets/Moon, 19 terms) + nutation
			 * (four terms) + aberration. jd is TT; checked against
			 * the Hong Kong Observatory 2026-2027 term table to the
			 * minute in the reference. */
			function almSunLon(jd) {
				var DEG = Math.PI / 180;
				var T = (jd - 2451545.0) / 36525.0;
				var tau = T / 10;
				var L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
				var M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
				var e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
				var C = (1.914602 - 0.004817 * T - 0.000014 * T * T) *
						Math.sin(M * DEG) +
					(0.019993 - 0.000101 * T) * Math.sin(2 * M * DEG) +
					0.000289 * Math.sin(3 * M * DEG);
				/* VSOP87D Earth heliocentric longitude L0 main terms
				 * [A(1e-8 rad), B(rad), C(rad/millennium)]; the
				 * geocentric solar longitude takes the same delta. */
				var VSOP_L0 = [
					[3497, 2.7441, 5753.3849], [3418, 2.8289, 3.5231],
					[3136, 3.6277, 77713.7715], [2676, 4.4181, 7860.4194],
					[2343, 6.1352, 3930.2097], [1324, 0.7425, 11506.7698],
					[1273, 2.0371, 529.6910], [1199, 1.1096, 1577.3435],
					[990, 5.233, 5884.927], [902, 2.045, 26.298],
					[857, 3.508, 398.149], [780, 1.179, 5223.694],
					[753, 2.533, 5507.553], [492, 4.205, 775.523],
					[357, 2.920, 0.067], [317, 5.849, 11790.629],
					[284, 1.899, 796.298], [271, 0.315, 10977.079],
					[243, 0.345, 5486.778]
				];
				var pert = 0, i;
				for (i = 0; i < VSOP_L0.length; i++)
					pert += VSOP_L0[i][0] * 1e-8 *
						Math.cos(VSOP_L0[i][1] + VSOP_L0[i][2] * tau);
				pert /= DEG;
				/* Sun-Earth distance for aberration (VSOP87D R0). */
				var VSOP_R0 = [
					[3084, 5.1985, 77713.7715], [1628, 1.1739, 5753.3849],
					[1576, 2.8469, 7860.4194], [925, 5.453, 11506.770],
					[542, 4.564, 3930.210], [472, 3.661, 5884.927],
					[346, 0.964, 5507.553], [329, 5.900, 5223.694],
					[307, 0.299, 5573.143]
				];
				var r = 1.000001018 * (1 - e * e) /
					(1 + e * Math.cos((M + C) * DEG));
				for (i = 0; i < VSOP_R0.length; i++)
					r += VSOP_R0[i][0] * 1e-8 *
						Math.cos(VSOP_R0[i][1] + VSOP_R0[i][2] * tau);
				/* Nutation in longitude (Meeus four terms). */
				var omega = (125.04452 - 1934.136261 * T) * DEG;
				var ls = (280.4665 + 36000.7698 * T) * DEG;
				var lm = (218.3165 + 481267.8813 * T) * DEG;
				var dpsi = (-17.20 * Math.sin(omega) -
					1.32 * Math.sin(2 * ls) - 0.23 * Math.sin(2 * lm) +
					0.21 * Math.sin(2 * omega)) / 3600;
				var appLon = L0 + C + pert + dpsi - (20.4898 / 3600) / r;
				return ((appLon % 360) + 360) % 360;
			}
			/* Delta T = TT - UTC in seconds: leap-second table +
			 * 32.184 after 1972, coarse polynomial before. */
			function almDeltaT(year) {
				var leap = [[1972, 10], [1973, 11], [1974, 12],
					[1975, 13], [1976, 14], [1977, 15], [1978, 16],
					[1979, 17], [1980, 18], [1981, 19], [1982, 20],
					[1983, 21], [1985, 22], [1988, 23], [1990, 24],
					[1991, 25], [1992, 26], [1993, 27], [1994, 28],
					[1996, 29], [1997, 30], [1999, 31], [2006, 32],
					[2009, 33], [2012, 34], [2015, 35], [2017, 37]];
				var i, s, tt;
				if (year >= 1972) {
					s = 10;
					for (i = 0; i < leap.length; i++)
						if (year >= leap[i][0]) s = leap[i][1];
					return s + 32.184;
				}
				tt = year - 1950;
				return 29.07 + 0.407 * tt - tt * tt / 233 +
					tt * tt * tt / 2547;
			}
			/* Newton-solve one solar term instant for a year (UTC ms,
			 * displayed in Beijing time, rounded to the minute). */
			function almTermInstant(year, termDef) {
				var jd = almToJdn(year, termDef.m, termDef.d) - 0.5;
				var i, lon, diff;
				for (i = 0; i < 6; i++) {
					lon = almSunLon(jd);
					diff = ((lon - termDef.lon + 540) % 360) - 180;
					jd -= diff / 0.98564736;
					if (Math.abs(diff) < 0.0001) break;
				}
				var utcMs = (jd - 2440587.5) * 86400000 -
					almDeltaT(year) * 1000;
				var cst = new Date(utcMs + 8 * 3600000 + 30000);
				var y = cst.getUTCFullYear();
				var m = cst.getUTCMonth() + 1;
				var d = cst.getUTCDate();
				var out = {}, k;
				for (k in termDef)
					if (Object.prototype.hasOwnProperty.call(termDef, k))
						out[k] = termDef[k];
				out.year = y; out.m = m; out.d = d;
				out.jdn = almToJdn(y, m, d);
				out.utcMs = utcMs;
				out.dateStr = calPad2(m) + '/' + calPad2(d);
				out.timeStr = calPad2(cst.getUTCHours()) + ':' +
					calPad2(cst.getUTCMinutes());
				return out;
			}
			function almYearTerms(year) {
				if (!state.termCache[year]) {
					state.termCache[year] = CAL_SOLAR_TERMS.map(
						function (def, idx) {
							var term = almTermInstant(year, def);
							term.idx = idx;
							return term;
						});
				}
				return state.termCache[year];
			}
			function almSignIdx(m, d) {
				var bounds = [20, 19, 21, 20, 21, 22, 23, 23, 23, 24,
					23, 22];
				return d < bounds[m - 1] ? m - 1 : m;
			}
			function almLunarInfo(y, m, d) {
				var noonUtc = new Date(Date.UTC(y, m - 1, d, 4, 0, 0));
				try {
					var fmt = new Intl.DateTimeFormat(
						'zh-Hans-u-ca-chinese',
						{ year: 'numeric', month: 'long', day: 'numeric' });
					var parts = fmt.formatToParts(noonUtc);
					var rawMonth = '', rawDay = '', i;
					for (i = 0; i < parts.length; i++) {
						if (parts[i].type === 'month')
							rawMonth = String(parts[i].value).trim();
						if (parts[i].type === 'day')
							rawDay = String(parts[i].value).trim();
					}
					var isLeap = rawMonth.indexOf('闰') >= 0;
					var mClean = rawMonth.replace('闰', '');
					var monthMap = {
						'一月': '正月', '1月': '正月', '二月': '二月',
						'2月': '二月', '三月': '三月', '3月': '三月',
						'四月': '四月', '4月': '四月', '五月': '五月',
						'5月': '五月', '六月': '六月', '6月': '六月',
						'七月': '七月', '7月': '七月', '八月': '八月',
						'8月': '八月', '九月': '九月', '9月': '九月',
						'十月': '十月', '10月': '十月', '十一月': '冬月',
						'11月': '冬月', '十二月': '腊月', '12月': '腊月'
					};
					var monthStr = (isLeap ? '闰' : '') +
						(monthMap[mClean] || mClean);
					var dayNum = parseInt(rawDay, 10);
					var cnDays = ['', '初一', '初二', '初三', '初四',
						'初五', '初六', '初七', '初八', '初九', '初十',
						'十一', '十二', '十三', '十四', '十五', '十六',
						'十七', '十八', '十九', '二十', '廿一', '廿二',
						'廿三', '廿四', '廿五', '廿六', '廿七', '廿八',
						'廿九', '三十'];
					var dayStr = (!isNaN(dayNum) && cnDays[dayNum]) ?
						cnDays[dayNum] : rawDay;
					var monthNumMap = { '正月': 1, '二月': 2, '三月': 3,
						'四月': 4, '五月': 5, '六月': 6, '七月': 7,
						'八月': 8, '九月': 9, '十月': 10, '冬月': 11,
						'腊月': 12 };
					var baseM = monthMap[mClean] || mClean;
					return {
						monthStr: monthStr, dayStr: dayStr,
						monthNum: monthNumMap[baseM] || 1,
						dayNum: isNaN(dayNum) ? 1 : dayNum,
						isLeap: isLeap
					};
				} catch (e) {
					return { monthStr: '', dayStr: '', monthNum: 1,
						dayNum: 1, isLeap: false };
				}
			}
			function almFindGzIdx(stem, branch) {
				var i;
				for (i = 0; i < 60; i++)
					if (i % 10 === stem && i % 12 === branch) return i;
				return 0;
			}
			/* Everything the almanac card shows for one date.
			 * Index fields (yearStem, mansionIdx, etc.) are added on
			 * top of the reference result so the English rendering
			 * can use the pinyin/English tables; the computation
			 * itself is unchanged. */
			function almComputeDay(y, m, d) {
				var jdn = almToJdn(y, m, d);
				var dow = (jdn + 1) % 7; /* 0 = Sunday */
				var lunar = almLunarInfo(y, m, d);
				var pool = almYearTerms(y - 1).concat(almYearTerms(y),
					almYearTerms(y + 1));
				pool.sort(function (a, b) { return a.utcMs - b.utcMs; });
				var curIdx = 0, i;
				for (i = 0; i < pool.length; i++) {
					if (pool[i].jdn <= jdn) curIdx = i;
					else break;
				}
				var curTerm = pool[curIdx];
				var nextTerm = pool[curIdx + 1] || pool[curIdx];
				var isTermToday = curTerm.jdn === jdn;
				var termTotalDays = Math.max(1, nextTerm.jdn - curTerm.jdn);
				var termDayNum = jdn - curTerm.jdn + 1;
				var daysToNext = Math.max(0, nextTerm.jdn - jdn);
				var pentadIdx = Math.min(2,
					Math.floor((termDayNum - 1) / 5));
				/* Year pillar turns at Lichun (Beginning of Spring). */
				var liChun = null, yearTerms = almYearTerms(y);
				for (i = 0; i < yearTerms.length; i++)
					if (yearTerms[i].name === '立春') liChun = yearTerms[i];
				var baziYear = jdn >= liChun.jdn ? y : y - 1;
				var yearGzIdx = ((baziYear - 4) % 60 + 60) % 60;
				var yearStem = yearGzIdx % 10;
				var yearBranch = yearGzIdx % 12;
				/* Month pillar turns at the latest jie term
				 * (ecliptic longitude % 30 === 15). */
				var jieTerm = curTerm;
				for (i = curIdx; i >= 0; i--) {
					if (pool[i].lon % 30 === 15) { jieTerm = pool[i]; break; }
				}
				var mOrder = Math.floor(
					((jieTerm.lon - 315 + 360) % 360) / 30);
				var monthStem = ((yearStem % 5) * 2 + 2 + mOrder) % 10;
				var monthBranch = (2 + mOrder) % 12;
				var monthGzIdx = almFindGzIdx(monthStem, monthBranch);
				/* Day pillar from the Julian day number. */
				var dayGzIdx = ((jdn + 49) % 60 + 60) % 60;
				var dayStem = dayGzIdx % 10;
				var dayBranch = dayGzIdx % 12;
				/* Hour pillars (five-rat rule); midday preview when
				 * the selected date is not today. */
				var nowU = almNowUtc8();
				var isToday = (y === nowU.y && m === nowU.m && d === nowU.d);
				var activeHourBranch = isToday ?
					Math.floor(((nowU.h + 1) % 24) / 2) : 6;
				var hourStemBase = (dayStem % 5) * 2;
				var hourItems = [];
				for (i = 0; i < 12; i++) {
					var hStem = (hourStemBase + i) % 10;
					var startStarBranch = (8 + 2 * (dayBranch % 6)) % 12;
					var starIdx = (i - startStarBranch + 12) % 12;
					var star = CAL_TWELVE_STARS[starIdx];
					var clashB = (i + 6) % 12;
					hourItems.push({
						branchIdx: i, stemIdx: hStem, starIdx: starIdx,
						clashBranchIdx: clashB,
						gz: CAL_STEMS[hStem] + CAL_BRANCHES[i],
						range: CAL_HOUR_RANGES[i],
						starName: star.name, good: star.good,
						clash: '冲' + CAL_ZODIACS[clashB],
						isNow: isToday && i === activeHourBranch
					});
				}
				/* Jianchu officer, day star, clash/sha, mansion. */
				var jianChuIdx = (dayBranch - monthBranch + 12) % 12;
				var jianChu = CAL_JIANCHU[jianChuIdx];
				var dayStarStart = (8 + 2 * (monthBranch % 6)) % 12;
				var dayStarIdx = (dayBranch - dayStarStart + 12) % 12;
				var dayStar = CAL_TWELVE_STARS[dayStarIdx];
				var clashGzStem = dayStem < 6 ? dayStem + 4 : dayStem - 4;
				var clashBranch = (dayBranch + 6) % 12;
				var shaMap = ['南', '东', '北', '西'];
				var shaDir = shaMap[dayBranch % 4];
				var mansionIdx = ((jdn + 11) % 28 + 28) % 28;
				var mansion = CAL_MANSIONS[mansionIdx];
				var sunLon = almSunLon(jdn + 0.0);
				/* Shujiu (coldest-nine) / sanfu (dog days) tag. */
				var specialTag = '', specialTagEn = '';
				var prevDz = null, prevXz = null;
				for (i = curIdx; i >= 0; i--) {
					if (!prevDz && pool[i].name === '冬至') prevDz = pool[i];
					if (!prevXz && pool[i].name === '夏至') prevXz = pool[i];
					if (prevDz && prevXz) break;
				}
				if (prevDz && jdn - prevDz.jdn >= 0 &&
						jdn - prevDz.jdn < 81) {
					var dj = jdn - prevDz.jdn;
					var jiuNames = ['一', '二', '三', '四', '五', '六',
						'七', '八', '九'];
					specialTag = jiuNames[Math.floor(dj / 9)] + '九第' +
						((dj % 9) + 1) + '天';
					specialTagEn = 'Shujiu period ' +
						(Math.floor(dj / 9) + 1) + ', day ' +
						((dj % 9) + 1);
				} else {
					var liQiuAfterXz = null;
					if (prevXz) {
						for (i = 0; i < pool.length; i++) {
							if (pool[i].name === '立秋' &&
									pool[i].jdn > prevXz.jdn) {
								liQiuAfterXz = pool[i];
								break;
							}
						}
					}
					if (prevXz && liQiuAfterXz && jdn >= prevXz.jdn &&
							jdn <= liQiuAfterXz.jdn + 25) {
						var g = 0, chuFu = 0, zhongFu = 0, moFu = 0, k;
						for (k = prevXz.jdn; k <= liQiuAfterXz.jdn + 10; k++) {
							if (((k + 49) % 10 + 10) % 10 === 6) {
								g++;
								if (g === 3) chuFu = k;
								if (g === 4) zhongFu = k;
							}
							if (!moFu && k >= liQiuAfterXz.jdn &&
									((k + 49) % 10 + 10) % 10 === 6)
								moFu = k;
						}
						if (jdn >= chuFu && jdn < zhongFu) {
							specialTag = '初伏第' + (jdn - chuFu + 1) + '天';
							specialTagEn = 'First fu period, day ' +
								(jdn - chuFu + 1);
						} else if (jdn >= zhongFu && jdn < moFu) {
							specialTag = '中伏第' + (jdn - zhongFu + 1) + '天';
							specialTagEn = 'Middle fu period, day ' +
								(jdn - zhongFu + 1);
						} else if (jdn >= moFu && jdn < moFu + 10) {
							specialTag = '末伏第' + (jdn - moFu + 1) + '天';
							specialTagEn = 'Last fu period, day ' +
								(jdn - moFu + 1);
						}
					}
				}
				/* Common Gregorian and lunar festivals. */
				var festivals = [];
				var solarFest = { '1-1': '元旦', '5-1': '劳动节',
					'10-1': '国庆节', '12-25': '圣诞节' };
				if (solarFest[m + '-' + d]) festivals.push(solarFest[m + '-' + d]);
				if (!lunar.isLeap) {
					var lunarFest = {
						'1-1': '春节', '1-15': '元宵节', '2-2': '龙抬头',
						'5-5': '端午节', '7-7': '七夕节', '7-15': '中元节',
						'8-15': '中秋节', '9-9': '重阳节', '12-8': '腊八节',
						'12-23': '北方小年', '12-24': '南方小年'
					};
					if (lunarFest[lunar.monthNum + '-' + lunar.dayNum])
						festivals.push(
							lunarFest[lunar.monthNum + '-' + lunar.dayNum]);
					var tmr = almFromJdn(jdn + 1);
					var tomorrowLunar = almLunarInfo(tmr.y, tmr.m, tmr.d);
					if (tomorrowLunar.monthNum === 1 &&
							tomorrowLunar.dayNum === 1 &&
							!tomorrowLunar.isLeap)
						festivals.push('除夕');
				}
				if (isTermToday) festivals.unshift(curTerm.name + '交节');
				var yiji = CAL_YIJI_MAP[jianChu] || CAL_YIJI_MAP['成'];
				var signIdx = almSignIdx(m, d);
				var signsZh = ['摩羯座', '水瓶座', '双鱼座', '白羊座',
					'金牛座', '双子座', '巨蟹座', '狮子座', '处女座',
					'天秤座', '天蝎座', '射手座', '摩羯座'];
				return {
					y: y, m: m, d: d, jdn: jdn, isToday: isToday, dow: dow,
					weekShort: CAL_WEEK_CN[dow], weekFull: CAL_WEEK_FULL[dow],
					zodiacSign: signsZh[signIdx], signIdx: signIdx,
					lunar: lunar, baziYear: baziYear,
					yearStem: yearStem, yearBranch: yearBranch,
					monthStem: monthStem, monthBranch: monthBranch,
					dayStem: dayStem, dayBranch: dayBranch,
					yearGz: CAL_STEMS[yearStem] + CAL_BRANCHES[yearBranch],
					yearZodiac: CAL_ZODIACS[yearBranch],
					yearNaYin: CAL_NAYIN[Math.floor(yearGzIdx / 2)],
					yearNaYinIdx: Math.floor(yearGzIdx / 2),
					monthGz: CAL_STEMS[monthStem] + CAL_BRANCHES[monthBranch],
					monthNaYin: CAL_NAYIN[Math.floor(monthGzIdx / 2)],
					monthNaYinIdx: Math.floor(monthGzIdx / 2),
					dayGz: CAL_STEMS[dayStem] + CAL_BRANCHES[dayBranch],
					dayNaYin: CAL_NAYIN[Math.floor(dayGzIdx / 2)],
					dayNaYinIdx: Math.floor(dayGzIdx / 2),
					curHour: hourItems[activeHourBranch],
					curHourNaYin: CAL_NAYIN[Math.floor(almFindGzIdx(
						(hourStemBase + activeHourBranch) % 10,
						activeHourBranch) / 2)],
					curHourNaYinIdx: Math.floor(almFindGzIdx(
						(hourStemBase + activeHourBranch) % 10,
						activeHourBranch) / 2),
					hourItems: hourItems,
					jianChu: jianChu, jianChuIdx: jianChuIdx,
					dayStar: dayStar, dayStarIdx: dayStarIdx,
					clashText: '冲' + CAL_ZODIACS[clashBranch] + '(' +
						CAL_STEMS[clashGzStem] + CAL_BRANCHES[clashBranch] +
						') · 煞' + shaDir,
					clashStemIdx: clashGzStem, clashBranchIdx: clashBranch,
					shaDir: shaDir,
					mansion: mansion, mansionIdx: mansionIdx,
					taishen: CAL_TAISHEN[dayGzIdx],
					pengzu1: CAL_PENGZU_STEM[dayStem],
					pengzu2: CAL_PENGZU_BRANCH[dayBranch],
					dirs: CAL_DIR_MAP[dayStem], yiji: yiji,
					curTerm: curTerm, nextTerm: nextTerm,
					isTermToday: isTermToday, termDayNum: termDayNum,
					termTotalDays: termTotalDays, daysToNext: daysToNext,
					pentadIdx: pentadIdx, sunLon: sunLon,
					specialTag: specialTag, specialTagEn: specialTagEn,
					festivals: festivals, yearTerms: yearTerms
				};
			}
			/* Per-term animated vector scene (100x100 viewport,
			 * clipped into the round medallion). Scene table is the
			 * reference artwork; only the gradient id gains the
			 * instance suffix so duplicate ids cannot drop paint. */
			function almTermArt(name) {
				function sky(c1, c2, c3, angle) {
					if (!angle)
						angle = 'x1="0" y1="0" x2="0" y2="1"';
					return '<defs><linearGradient id="almTermBg' + calSeq +
						'" ' + angle + '>' +
						'<stop offset="0%" stop-color="' + c1 + '"/>' +
						'<stop offset="56%" stop-color="' + c2 + '"/>' +
						'<stop offset="100%" stop-color="' + c3 + '"/>' +
						'</linearGradient></defs>' +
						'<rect width="100" height="100" fill="url(#almTermBg' +
						calSeq + ')"/>';
				}
				function flakes(count, fast) {
					var out = '', i, cx, cy, r, dur, delay;
					for (i = 0; i < count; i++) {
						cx = 8 + ((i * 19 + (i % 3) * 7) % 84);
						cy = -4 - (i % 5) * 8;
						r = 1.2 + (i % 3) * 0.9;
						dur = (fast ? 1.15 + (i % 4) * 0.2 :
							2.6 + (i % 5) * 0.48).toFixed(2);
						delay = ((i * 0.37) % 3.2).toFixed(2);
						out += '<circle class="' +
							(fast ? 'alm-anim-snow-fast' : 'alm-anim-snow') +
							'" cx="' + cx + '" cy="' + cy + '" r="' + r +
							'" fill="#fff" opacity="' +
							(0.65 + (i % 3) * 0.14).toFixed(2) +
							'" style="animation-duration:' + dur +
							's;animation-delay:-' + delay + 's;"/>';
					}
					return out;
				}
				function rains(count, color) {
					if (!color) color = '#e0f2fe';
					var out = '', i, x, y, dur, delay;
					for (i = 0; i < count; i++) {
						x = 14 + ((i * 13) % 76);
						y = 18 + (i % 3) * 6;
						dur = (0.78 + (i % 4) * 0.14).toFixed(2);
						delay = ((i * 0.21) % 1.2).toFixed(2);
						out += '<line class="alm-anim-rain" x1="' + x +
							'" y1="' + y + '" x2="' + (x - 4) + '" y2="' +
							(y + 12) + '" stroke="' + color +
							'" stroke-width="1.6" stroke-linecap="round" ' +
							'style="animation-duration:' + dur +
							's;animation-delay:-' + delay + 's;"/>';
					}
					return out;
				}
				var scenes = {
					'立春': ((sky('#0e7490', '#10b981', '#d1fae5')) +
					'\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="72" cy="30" r="14" fill="#fef08a" opacity=".75"/>\n' +
					'<path class="alm-anim-drift" d="M8 28 Q30 22 52 28 T94 26" fill="none" stroke="rgba(255,255,255,.5)" stroke-width="2" stroke-linecap="round"/>\n' +
					'<path d="M0 78 Q34 62 66 76 T100 68 V100 H0 Z" fill="#047857" opacity=".75"/>\n' +
					'<g class="alm-anim-bottom alm-anim-sway">\n' +
					'<path d="M18 92 Q34 66 54 48" fill="none" stroke="#5c4033" stroke-width="3.2" stroke-linecap="round"/>\n' +
					'<path d="M36 67 Q28 54 36 46 Q45 55 36 67 Z" fill="#86efac"/>\n' +
					'<path d="M47 56 Q56 44 66 47 Q59 58 47 56 Z" fill="#4ade80"/>\n' +
					'<circle cx="55" cy="46" r="3" fill="#fbcfe8"/>\n' +
					'</g>'),
					'雨水': ((sky('#2c4f67', '#4a85a3', '#a6d4e6')) +
					'\n' +
					'<path class="alm-anim-drift" d="M22 28h54a12 12 0 0 0 1-24 16 16 0 0 0-30-3 11 11 0 0 0-25 10 9 9 0 0 0 0 17Z" fill="rgba(241,245,249,.88)"/>\n' +
					'						' +
					(rains(7)) +
					'\n' +
					'<rect x="0" y="74" width="100" height="26" fill="#0369a1" opacity=".55"/>\n' +
					'<ellipse class="alm-anim-box alm-anim-ripple" cx="38" cy="82" rx="10" ry="3.2" fill="none" stroke="#e0f2fe" stroke-width="1.3"/>\n' +
					'<ellipse class="alm-anim-box alm-anim-ripple" cx="64" cy="86" rx="9" ry="2.8" fill="none" stroke="#bae6fd" stroke-width="1.2" style="animation-delay:-1.1s;"/>'),
					'惊蛰': ((sky('#0f172a', '#115e59', '#0284c7')) +
					'\n' +
					'<path class="alm-anim-drift" d="M18 30h62a13 13 0 0 0 2-26 17 17 0 0 0-33-2 12 12 0 0 0-31 11 10 10 0 0 0 0 17Z" fill="#334155"/>\n' +
					'<polygon class="alm-anim-lightning" points="52,24 38,52 49,52 41,78 65,44 53,44" fill="#fde047"/>\n' +
					'<path d="M0 84 Q50 72 100 84 V100 H0 Z" fill="#065f46"/>\n' +
					'<g class="alm-anim-bottom alm-anim-sway">\n' +
					'<path d="M30 88 Q24 72 18 68" fill="none" stroke="#86efac" stroke-width="2.4" stroke-linecap="round"/>\n' +
					'<path d="M30 88 Q36 72 42 70" fill="none" stroke="#4ade80" stroke-width="2.4" stroke-linecap="round"/>\n' +
					'<circle cx="70" cy="78" r="4" fill="#fda4af"/>\n' +
					'</g>'),
					'春分': ('<defs>\n' +
					'<linearGradient id="almSpL" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0284c7"/><stop offset="100%" stop-color="#fef08a"/></linearGradient>\n' +
					'<linearGradient id="almSpR" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#3730a3"/></linearGradient>\n' +
					'</defs>\n' +
					'<rect width="50" height="100" fill="url(#almSpL)"/>\n' +
					'<rect x="50" width="50" height="100" fill="url(#almSpR)"/>\n' +
					'<path d="M50 0 C68 25 32 75 50 100 V100 H100 V0 Z" fill="url(#almSpR)" opacity=".45"/>\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="26" cy="34" r="11" fill="#fef08a"/>\n' +
					'<path d="M74 22a10 10 0 1 0 10 12 8 8 0 0 1-10-12Z" fill="#e0e7ff"/>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="82" cy="54" r="1.8" fill="#fff"/>\n' +
					'<g class="alm-anim-float">\n' +
					'<path d="M30 56 Q44 44 52 54 Q62 42 74 52 Q61 54 53 60 Q45 55 30 56 Z" fill="#0f172a"/>\n' +
					'<path d="M46 56 L50 70 L55 58 Z" fill="#f8fafc"/>\n' +
					'</g>\n' +
					'<path d="M0 80 Q50 72 100 80 V100 H0 Z" fill="rgba(16,185,129,.72)"/>'),
					'清明': ((sky('#0284c7', '#38bdf8', '#bbf7d0')) +
					'\n' +
					'<path d="M0 78 Q28 60 58 75 T100 66 V100 H0 Z" fill="#15803d" opacity=".82"/>\n' +
					'<g class="alm-anim-top alm-anim-sway-top">\n' +
					'<path d="M18 -2 Q24 28 16 54 M28 -2 Q35 24 29 48 M8 -2 Q12 24 7 44" fill="none" stroke="#16a34a" stroke-width="2" stroke-linecap="round"/>\n' +
					'<ellipse cx="18" cy="24" rx="2.5" ry="5" fill="#4ade80"/>\n' +
					'<ellipse cx="29" cy="32" rx="2.5" ry="5" fill="#86efac"/>\n' +
					'</g>\n' +
					'<g class="alm-anim-float">\n' +
					'<path d="M68 42 Q62 56 54 78" fill="none" stroke="rgba(255,255,255,.65)" stroke-width="1"/>\n' +
					'<polygon points="68,20 79,31 68,42 57,31" fill="#f43f5e" stroke="#fef08a" stroke-width="1.2"/>\n' +
					'<path d="M68 42 Q74 48 68 54 T70 62" fill="none" stroke="#fde047" stroke-width="1.6" stroke-linecap="round"/>\n' +
					'</g>\n' +
					'<circle class="alm-anim-leaf" cx="46" cy="18" r="2.6" fill="#fbcfe8"/>'),
					'谷雨': ((sky('#0f766e', '#2dd4bf', '#e0f2fe')) +
					'\n' +
					'						' +
					(rains(6, '#f0f9ff')) +
					'\n' +
					'<g class="alm-anim-bottom alm-anim-breathe">\n' +
					'<ellipse cx="32" cy="78" rx="14" ry="7" transform="rotate(-24 32 78)" fill="#15803d"/>\n' +
					'<ellipse cx="68" cy="78" rx="14" ry="7" transform="rotate(24 68 78)" fill="#166534"/>\n' +
					'<circle cx="50" cy="64" r="17" fill="#f472b6"/>\n' +
					'<circle cx="42" cy="56" r="9" fill="#fbcfe8"/>\n' +
					'<circle cx="58" cy="56" r="9" fill="#fbcfe8"/>\n' +
					'<circle cx="50" cy="52" r="9" fill="#fce7f3"/>\n' +
					'<circle cx="50" cy="62" r="5" fill="#fde047"/>\n' +
					'</g>'),
					'立夏': ((sky('#0369a1', '#14b8a6', '#fde68a')) +
					'\n' +
					'<g class="alm-anim-box alm-anim-spin" opacity=".45">\n' +
					'<line x1="68" y1="6" x2="68" y2="54" stroke="#fef08a" stroke-width="2.4"/>\n' +
					'<line x1="44" y1="30" x2="92" y2="30" stroke="#fef08a" stroke-width="2.4"/>\n' +
					'<line x1="51" y1="13" x2="85" y2="47" stroke="#fef08a" stroke-width="2"/>\n' +
					'<line x1="85" y1="13" x2="51" y2="47" stroke="#fef08a" stroke-width="2"/>\n' +
					'</g>\n' +
					'<circle cx="68" cy="30" r="12" fill="#fde047"/>\n' +
					'<path d="M0 72 Q26 52 54 68 T100 58 V100 H0 Z" fill="#15803d"/>\n' +
					'<path d="M0 84 Q34 70 72 82 T100 76 V100 H0 Z" fill="#22c55e"/>\n' +
					'<circle class="alm-anim-firefly" cx="28" cy="56" r="2.2" fill="#fef08a"/>\n' +
					'<circle class="alm-anim-firefly" cx="46" cy="48" r="1.8" fill="#fef9c3" style="animation-delay:-1.2s;"/>'),
					'小满': ((sky('#0284c7', '#84cc16', '#fef08a')) +
					'\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="50" cy="44" r="18" fill="#fef08a" opacity=".55"/>\n' +
					'<g class="alm-anim-bottom alm-anim-sway">\n' +
					'<path d="M26 98 Q24 62 34 32" fill="none" stroke="#ca8a04" stroke-width="2.4"/>\n' +
					'<ellipse cx="30" cy="40" rx="4" ry="8" transform="rotate(-18 30 40)" fill="#facc15"/>\n' +
					'<ellipse cx="35" cy="48" rx="4" ry="8" transform="rotate(20 35 48)" fill="#fde047"/>\n' +
					'<path d="M52 98 Q50 56 60 22" fill="none" stroke="#a16207" stroke-width="2.6"/>\n' +
					'<ellipse cx="56" cy="32" rx="4.4" ry="9" transform="rotate(-16 56 32)" fill="#eab308"/>\n' +
					'<ellipse cx="62" cy="42" rx="4.4" ry="9" transform="rotate(18 62 42)" fill="#fde047"/>\n' +
					'<path d="M76 98 Q78 64 70 36" fill="none" stroke="#ca8a04" stroke-width="2.3"/>\n' +
					'<ellipse cx="73" cy="44" rx="4" ry="8" transform="rotate(-14 73 44)" fill="#facc15"/>\n' +
					'</g>'),
					'芒种': ((sky('#0f766e', '#d97706', '#fde047')) +
					'\n' +
					'<path d="M0 72 Q50 56 100 72 V100 H0 Z" fill="#92400e" opacity=".45"/>\n' +
					'<g class="alm-anim-bottom alm-anim-sway">\n' +
					'<path d="M24 98 Q26 60 40 30 M50 98 Q52 54 64 24 M74 98 Q70 60 80 34" fill="none" stroke="#fef08a" stroke-width="2.2"/>\n' +
					'<path d="M38 30 L32 16 M40 30 L42 14 M62 24 L56 10 M64 24 L68 10 M79 34 L76 20 M80 34 L86 22" stroke="#fef9c3" stroke-width="1.1" stroke-linecap="round"/>\n' +
					'<ellipse cx="38" cy="40" rx="4.2" ry="9" transform="rotate(14 38 40)" fill="#f59e0b"/>\n' +
					'<ellipse cx="61" cy="36" rx="4.5" ry="10" transform="rotate(12 61 36)" fill="#fbbf24"/>\n' +
					'<ellipse cx="78" cy="46" rx="4" ry="9" transform="rotate(10 78 46)" fill="#f59e0b"/>\n' +
					'</g>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="28" cy="32" r="2" fill="#fff"/>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="76" cy="24" r="1.8" fill="#fef08a" style="animation-delay:-1s;"/>'),
					'夏至': ((sky('#0c4a6e', '#0284c7', '#fb923c')) +
					'\n' +
					'<g class="alm-anim-box alm-anim-spin">\n' +
					'<path d="M50 4V14 M50 44V54 M25 29H35 M65 29H75 M32 11L39 18 M61 40L68 47 M68 11L61 18 M39 40L32 47" stroke="#fde047" stroke-width="2.6" stroke-linecap="round"/>\n' +
					'</g>\n' +
					'<circle cx="50" cy="29" r="12" fill="#fef08a"/>\n' +
					'<rect x="0" y="68" width="100" height="32" fill="#0369a1"/>\n' +
					'<line class="alm-anim-box alm-anim-shimmer" x1="28" y1="88" x2="72" y2="88" stroke="#fde68a" stroke-width="2" stroke-linecap="round"/>\n' +
					'<ellipse cx="50" cy="74" rx="22" ry="6" fill="#15803d"/>\n' +
					'<path d="M50 56 Q40 64 42 73 Q50 75 58 73 Q60 64 50 56 Z" fill="#f9a8d4"/>\n' +
					'<path d="M50 59 Q34 65 36 74 L50 74 Z" fill="#f472b6"/>\n' +
					'<path d="M50 59 Q66 65 64 74 L50 74 Z" fill="#fbcfe8"/>'),
					'小暑': ((sky('#0f2942', '#115e59', '#0f766e')) +
					'\n' +
					'<path d="M0 78 Q50 68 100 78 V100 H0 Z" fill="#042f2e"/>\n' +
					'<path d="M22 98 Q18 68 28 52 M48 98 Q54 66 44 48 M78 98 Q74 72 86 58" fill="none" stroke="#14b8a6" stroke-width="2.2" stroke-linecap="round"/>\n' +
					'<circle class="alm-anim-firefly" cx="26" cy="40" r="2.6" fill="#fde047"/>\n' +
					'<circle class="alm-anim-firefly" cx="62" cy="30" r="3" fill="#fef08a" style="animation-delay:-1.1s;"/>\n' +
					'<circle class="alm-anim-firefly" cx="44" cy="54" r="2.2" fill="#d9f99d" style="animation-delay:-1.9s;"/>\n' +
					'<circle class="alm-anim-firefly" cx="76" cy="46" r="2.5" fill="#fde047" style="animation-delay:-.6s;"/>'),
					'大暑': ((sky('#7c2d12', '#ea580c', '#fde047')) +
					'\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="50" cy="46" r="22" fill="#fef08a"/>\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="50" cy="46" r="29" fill="none" stroke="#fde68a" stroke-width="2" opacity=".45"/>\n' +
					'<path class="alm-anim-heat" d="M22 68 Q34 58 46 68 T78 68" fill="none" stroke="#fff7ed" stroke-width="2" stroke-linecap="round"/>\n' +
					'<path class="alm-anim-heat" d="M16 80 Q32 70 48 80 T84 80" fill="none" stroke="#ffedd5" stroke-width="2" stroke-linecap="round" style="animation-delay:-1.2s;"/>\n' +
					'<path d="M0 84 Q50 74 100 84 V100 H0 Z" fill="#9a3412"/>'),
					'立秋': ((sky('#1d4ed8', '#38bdf8', '#fed7aa')) +
					'\n' +
					'<path class="alm-anim-drift" d="M6 34 Q36 26 62 34 T98 28" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="2" stroke-linecap="round"/>\n' +
					'<path d="M0 78 Q34 62 66 76 T100 70 V100 H0 Z" fill="#b45309" opacity=".82"/>\n' +
					'<g class="alm-anim-leaf">\n' +
					'<path d="M52 24 C64 20 68 34 56 44 C44 38 40 28 52 24 Z" fill="#f59e0b" stroke="#fef08a" stroke-width="1"/>\n' +
					'<path d="M52 24 L56 44" stroke="#78350f" stroke-width="1"/>\n' +
					'</g>'),
					'处暑': ((sky('#1e40af', '#0284c7', '#dbeafe')) +
					'\n' +
					'<circle cx="28" cy="30" r="10" fill="#fef08a" opacity=".9"/>\n' +
					'<path class="alm-anim-drift" d="M12 42h38a8 8 0 0 0 0-16 10 10 0 0 0-19-1 8 8 0 0 0-19 7 5 5 0 0 0 0 10Z" fill="rgba(255,255,255,.84)"/>\n' +
					'<g class="alm-anim-float" stroke="#0f172a" stroke-width="2" fill="none" stroke-linecap="round">\n' +
					'<path d="M46 56 Q52 50 56 56 Q60 50 66 56"/>\n' +
					'<path d="M58 44 Q62 40 66 44 Q70 40 74 44"/>\n' +
					'<path d="M34 66 Q38 62 42 66 Q46 62 50 66"/>\n' +
					'</g>\n' +
					'<path d="M0 82 Q50 74 100 82 V100 H0 Z" fill="#64748b" opacity=".55"/>'),
					'白露': ((sky('#1e293b', '#334155', '#94a3b8')) +
					'\n' +
					'<circle cx="72" cy="26" r="9" fill="#f1f5f9" opacity=".88"/>\n' +
					'<g class="alm-anim-bottom alm-anim-sway">\n' +
					'<path d="M18 98 Q36 58 76 42" fill="none" stroke="#86efac" stroke-width="2.4" stroke-linecap="round"/>\n' +
					'<path d="M12 96 Q32 70 68 62" fill="none" stroke="#4ade80" stroke-width="2.1" stroke-linecap="round"/>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="46" cy="54" r="5" fill="#e0f2fe" stroke="#fff" stroke-width="1"/>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="62" cy="48" r="4" fill="#bae6fd" stroke="#fff" stroke-width="1" style="animation-delay:-.8s;"/>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="50" cy="68" r="3.4" fill="#fff" style="animation-delay:-1.5s;"/>\n' +
					'</g>'),
					'秋分': ('<defs>\n' +
					'<linearGradient id="almAuL" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#c2410c"/><stop offset="100%" stop-color="#fde68a"/></linearGradient>\n' +
					'<linearGradient id="almAuR" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#312e81"/></linearGradient>\n' +
					'</defs>\n' +
					'<rect width="50" height="100" fill="url(#almAuL)"/>\n' +
					'<rect x="50" width="50" height="100" fill="url(#almAuR)"/>\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="50" cy="42" r="16" fill="#fef08a"/>\n' +
					'<rect x="0" y="68" width="100" height="32" fill="rgba(15,23,42,.38)"/>\n' +
					'<line class="alm-anim-box alm-anim-shimmer" x1="26" y1="78" x2="74" y2="78" stroke="#fde68a" stroke-width="2" stroke-linecap="round"/>\n' +
					'<circle class="alm-anim-snow" cx="24" cy="18" r="2.2" fill="#facc15"/>\n' +
					'<circle class="alm-anim-snow" cx="76" cy="10" r="2.2" fill="#fde047" style="animation-delay:-1.4s;"/>\n' +
					'<circle class="alm-anim-snow" cx="62" cy="24" r="1.8" fill="#fef08a" style="animation-delay:-2.3s;"/>'),
					'寒露': ((sky('#1e1b4b', '#4338ca', '#b45309')) +
					'\n' +
					'<circle cx="72" cy="24" r="8" fill="#e0e7ff"/>\n' +
					'<g class="alm-anim-bottom alm-anim-breathe">\n' +
					'<ellipse cx="50" cy="64" rx="16" ry="5" fill="#fbbf24"/>\n' +
					'<ellipse cx="50" cy="64" rx="16" ry="5" transform="rotate(35 50 64)" fill="#f59e0b"/>\n' +
					'<ellipse cx="50" cy="64" rx="16" ry="5" transform="rotate(70 50 64)" fill="#fde047"/>\n' +
					'<ellipse cx="50" cy="64" rx="16" ry="5" transform="rotate(105 50 64)" fill="#fbbf24"/>\n' +
					'<ellipse cx="50" cy="64" rx="16" ry="5" transform="rotate(140 50 64)" fill="#f59e0b"/>\n' +
					'<circle cx="50" cy="64" r="6" fill="#fef08a"/>\n' +
					'</g>\n' +
					'<circle class="alm-anim-snow" cx="24" cy="16" r="1.8" fill="#e0e7ff"/>\n' +
					'<circle class="alm-anim-snow" cx="76" cy="18" r="1.8" fill="#bae6fd" style="animation-delay:-1.7s;"/>'),
					'霜降': ((sky('#312e81', '#9a3412', '#fb923c')) +
					'\n' +
					'<g class="alm-anim-bottom alm-anim-sway">\n' +
					'<path d="M50 86 V62" stroke="#451a03" stroke-width="2.6" stroke-linecap="round"/>\n' +
					'<path d="M50 22 L56 42 L76 34 L63 52 L72 64 L54 58 L50 72 L46 58 L28 64 L37 52 L24 34 L44 42 Z" fill="#ef4444" stroke="#fed7aa" stroke-width="1"/>\n' +
					'</g>\n' +
					'<path class="alm-anim-box alm-anim-twinkle" d="M24 26v8M20 30h8" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>\n' +
					'<path class="alm-anim-box alm-anim-twinkle" d="M78 24v8M74 28h8" stroke="#e0f2fe" stroke-width="1.6" stroke-linecap="round" style="animation-delay:-1s;"/>\n' +
					'<path d="M0 84 Q50 76 100 84 V100 H0 Z" fill="rgba(241,245,249,.62)"/>'),
					'立冬': ((sky('#0f172a', '#1e3a8a', '#60a5fa')) +
					'\n' +
					'<path d="M0 64 Q30 50 58 64 T100 58 V100 H0 Z" fill="#1e293b"/>\n' +
					'<rect x="0" y="68" width="100" height="32" fill="#38bdf8" opacity=".48"/>\n' +
					'<path d="M16 74 L44 82 L68 72 L86 88" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.2"/>\n' +
					'<line class="alm-anim-box alm-anim-shimmer" x1="22" y1="86" x2="78" y2="86" stroke="#e0f2fe" stroke-width="1.8" stroke-linecap="round"/>\n' +
					'						' +
					(flakes(5))),
					'小雪': ((sky('#1e293b', '#334155', '#94a3b8')) +
					'\n' +
					'<path d="M0 76 Q26 56 54 72 T100 62 V100 H0 Z" fill="#475569"/>\n' +
					'<path d="M0 76 Q26 56 54 72 T100 62" fill="none" stroke="#f8fafc" stroke-width="2.4"/>\n' +
					'<path d="M10 92 Q28 74 44 66" fill="none" stroke="#1e293b" stroke-width="2.4" stroke-linecap="round"/>\n' +
					'						' +
					(flakes(9))),
					'大雪': ((sky('#0b192e', '#1d416e', '#60a5fa')) +
					'\n' +
					'<g class="alm-anim-box alm-anim-spin" transform="translate(0,0)" opacity=".92">\n' +
					'<g stroke="#e0f2fe" stroke-width="1.8" stroke-linecap="round" transform="translate(34 34)">\n' +
					'<line x1="0" y1="-13" x2="0" y2="13"/>\n' +
					'<line x1="-11.3" y1="-6.5" x2="11.3" y2="6.5"/>\n' +
					'<line x1="-11.3" y1="6.5" x2="11.3" y2="-6.5"/>\n' +
					'<path d="M-3 -9L0 -6L3 -9 M-3 9L0 6L3 9"/>\n' +
					'</g>\n' +
					'</g>\n' +
					'<path d="M0 78 Q30 62 60 76 T100 66 V100 H0 Z" fill="#dbeafe"/>\n' +
					'<path d="M0 84 Q42 74 82 86 T100 82 V100 H0 Z" fill="#ffffff"/>\n' +
					'<polygon points="74,48 64,68 84,68" fill="#0f2942"/>\n' +
					'<polygon points="74,40 66,56 82,56" fill="#1e3a5f"/>\n' +
					'<path d="M68 55 L74 40 L80 55" fill="none" stroke="#f8fafc" stroke-width="2.2" stroke-linejoin="round"/>\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="56" cy="70" r="3.4" fill="#fb7185"/>\n' +
					'<circle cx="56" cy="70" r="1.4" fill="#fef08a"/>\n' +
					'						' +
					(flakes(14))),
					'冬至': ((sky('#020617', '#0f172a', '#1e3a8a')) +
					'\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="26" cy="24" r="1.8" fill="#fff"/>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="52" cy="18" r="2.2" fill="#e0f2fe" style="animation-delay:-.8s;"/>\n' +
					'<circle class="alm-anim-box alm-anim-twinkle" cx="76" cy="28" r="1.7" fill="#fff" style="animation-delay:-1.5s;"/>\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="50" cy="72" r="24" fill="#f59e0b" opacity=".32"/>\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="50" cy="72" r="15" fill="#fde047"/>\n' +
					'<path d="M0 72 Q50 58 100 72 V100 H0 Z" fill="#e2e8f0"/>\n' +
					'<circle class="alm-anim-firefly" cx="42" cy="52" r="2" fill="#fef08a"/>\n' +
					'<circle class="alm-anim-firefly" cx="60" cy="48" r="1.8" fill="#fde047" style="animation-delay:-1.1s;"/>'),
					'小寒': ((sky('#0c4a6e', '#1d4ed8', '#bae6fd')) +
					'\n' +
					'<path d="M0 80 Q44 46 86 24" fill="none" stroke="#3b2f2f" stroke-width="4" stroke-linecap="round"/>\n' +
					'<path d="M36 58 Q30 42 22 34 M56 44 Q64 56 76 58" fill="none" stroke="#3b2f2f" stroke-width="2.4" stroke-linecap="round"/>\n' +
					'<circle cx="24" cy="36" r="6" fill="#fb7185"/>\n' +
					'<circle cx="24" cy="36" r="2" fill="#fde047"/>\n' +
					'<circle cx="52" cy="48" r="7" fill="#f43f5e"/>\n' +
					'<circle cx="52" cy="48" r="2.2" fill="#fde047"/>\n' +
					'<circle cx="72" cy="56" r="5" fill="#fda4af"/>\n' +
					'<circle cx="72" cy="56" r="1.8" fill="#fef08a"/>\n' +
					'<circle cx="76" cy="28" r="5.5" fill="#fb7185"/>\n' +
					'						' +
					(flakes(7))),
					'大寒': ((sky('#082f49', '#0369a1', '#e0f2fe')) +
					'\n' +
					'<g class="alm-anim-box alm-anim-twinkle" fill="rgba(224,242,254,.92)">\n' +
					'<polygon points="14,0 24,0 19,28"/>\n' +
					'<polygon points="30,0 44,0 37,38"/>\n' +
					'<polygon points="52,0 64,0 58,24"/>\n' +
					'<polygon points="72,0 84,0 78,34"/>\n' +
					'</g>\n' +
					'						' +
					(flakes(12, true)) +
					'\n' +
					'<path d="M0 80 Q50 68 100 80 V100 H0 Z" fill="#f0f9ff"/>\n' +
					'<circle class="alm-anim-box alm-anim-breathe" cx="50" cy="78" r="4" fill="#fb7185" opacity=".9"/>')
				};
				return scenes[name] || scenes['立春'];
			}
			/* Mini moon-gate scene for each cell of the all-year
			 * terms grid: same reference artwork as the medallion,
			 * gradient ids suffixed per cell so 24 inline scenes
			 * cannot collide and drop each other's paint. */
			function almTermMiniSvg(term) {
				var suffix = '-m' + term.idx;
				var art = almTermArt(term.name)
					.replace(/almTermBg\d+/g, 'almTermBg' + calSeq + suffix)
					.replace(/almSpL/g, 'almSpL' + suffix)
					.replace(/almSpR/g, 'almSpR' + suffix)
					.replace(/almAuL/g, 'almAuL' + suffix)
					.replace(/almAuR/g, 'almAuR' + suffix);
				return '<svg viewBox="0 0 100 100" aria-hidden="true">' +
					art + '</svg>';
			}

			/* ===== public holidays (CN State Council / SG MOM) ===== */
			var CAL_HOL_DATA = {
				CN: {
					source: '国务院办公厅 2026–2027',
					years: {
						2026: [
							{ id: 'cn-26-ny', name: '元旦', start: '2026-01-01', end: '2026-01-03', days: 3, note: '周四至周六', makeup: ['2026-01-04'] },
							{ id: 'cn-26-cny', name: '春节', start: '2026-02-15', end: '2026-02-23', days: 9, note: '腊月廿八至初七', makeup: ['2026-02-14', '2026-02-28'] },
							{ id: 'cn-26-qm', name: '清明节', start: '2026-04-04', end: '2026-04-06', days: 3, note: '周六至周一', makeup: [] },
							{ id: 'cn-26-ld', name: '劳动节', start: '2026-05-01', end: '2026-05-05', days: 5, note: '周五至周二', makeup: ['2026-05-09'] },
							{ id: 'cn-26-dw', name: '端午节', start: '2026-06-19', end: '2026-06-21', days: 3, note: '周五至周日', makeup: [] },
							{ id: 'cn-26-ma', name: '中秋节', start: '2026-09-25', end: '2026-09-27', days: 3, note: '周五至周日', makeup: [] },
							{ id: 'cn-26-nd', name: '国庆节', start: '2026-10-01', end: '2026-10-07', days: 7, note: '周四至周三', makeup: ['2026-09-20', '2026-10-10'] }
						],
						2027: [
							{ id: 'cn-27-ny', name: '元旦', start: '2027-01-01', end: '2027-01-03', days: 3, note: '周五至周日', makeup: [] },
							{ id: 'cn-27-cny', name: '春节', start: '2027-02-05', end: '2027-02-13', days: 9, note: '除夕至初八', makeup: ['2027-01-31', '2027-02-14'] },
							{ id: 'cn-27-qm', name: '清明节', start: '2027-04-03', end: '2027-04-05', days: 3, note: '周六至周一', makeup: [] },
							{ id: 'cn-27-ld', name: '劳动节', start: '2027-05-01', end: '2027-05-05', days: 5, note: '周六至周三', makeup: ['2027-05-08'] },
							{ id: 'cn-27-dw', name: '端午节', start: '2027-06-09', end: '2027-06-09', days: 1, note: '周三单日', makeup: [] },
							{ id: 'cn-27-ma', name: '中秋节', start: '2027-09-15', end: '2027-09-15', days: 1, note: '周三单日', makeup: [] },
							{ id: 'cn-27-nd', name: '国庆节', start: '2027-10-01', end: '2027-10-07', days: 7, note: '周五至周四', makeup: ['2027-09-26', '2027-10-09'] }
						]
					}
				},
				SG: {
					source: '新加坡人力部 MOM 2026–2027',
					years: {
						2026: [
							{ id: 'sg-26-ny', name: '元旦', en: "New Year's Day", start: '2026-01-01', end: '2026-01-01', days: 1, note: '周四', makeup: [] },
							{ id: 'sg-26-cny', name: '农历新年', en: 'Chinese New Year', start: '2026-02-17', end: '2026-02-18', days: 2, note: '周二至周三', makeup: [] },
							{ id: 'sg-26-hrp', name: '开斋节', en: 'Hari Raya Puasa', start: '2026-03-21', end: '2026-03-21', days: 1, note: '周六', makeup: [] },
							{ id: 'sg-26-gf', name: '耶稣受难日', en: 'Good Friday', start: '2026-04-03', end: '2026-04-03', days: 1, note: '周五 · 长周末', makeup: [] },
							{ id: 'sg-26-ld', name: '劳动节', en: 'Labour Day', start: '2026-05-01', end: '2026-05-01', days: 1, note: '周五 · 长周末', makeup: [] },
							{ id: 'sg-26-hrh', name: '哈芝节', en: 'Hari Raya Haji', start: '2026-05-27', end: '2026-05-27', days: 1, note: '周三', makeup: [] },
							{ id: 'sg-26-vd', name: '卫塞节', en: 'Vesak Day', start: '2026-05-31', end: '2026-06-01', days: 2, note: '周日 · 周一补假', observed: '2026-06-01', makeup: [] },
							{ id: 'sg-26-nd', name: '国庆日', en: 'National Day', start: '2026-08-09', end: '2026-08-10', days: 2, note: '周日 · 周一补假', observed: '2026-08-10', makeup: [] },
							{ id: 'sg-26-dp', name: '屠妖节', en: 'Deepavali', start: '2026-11-08', end: '2026-11-09', days: 2, note: '周日 · 周一补假', observed: '2026-11-09', makeup: [] },
							{ id: 'sg-26-xm', name: '圣诞节', en: 'Christmas Day', start: '2026-12-25', end: '2026-12-25', days: 1, note: '周五 · 长周末', makeup: [] }
						],
						2027: [
							{ id: 'sg-27-ny', name: '元旦', en: "New Year's Day", start: '2027-01-01', end: '2027-01-01', days: 1, note: '周五 · 长周末', makeup: [] },
							{ id: 'sg-27-cny', name: '农历新年', en: 'Chinese New Year', start: '2027-02-06', end: '2027-02-08', days: 3, note: '周六日 · 周一补假', observed: '2027-02-08', makeup: [] },
							{ id: 'sg-27-hrp', name: '开斋节', en: 'Hari Raya Puasa', start: '2027-03-10', end: '2027-03-10', days: 1, note: '周三', makeup: [] },
							{ id: 'sg-27-gf', name: '耶稣受难日', en: 'Good Friday', start: '2027-03-26', end: '2027-03-26', days: 1, note: '周五 · 长周末', makeup: [] },
							{ id: 'sg-27-ld', name: '劳动节', en: 'Labour Day', start: '2027-05-01', end: '2027-05-01', days: 1, note: '周六', makeup: [] },
							{ id: 'sg-27-hrh', name: '哈芝节', en: 'Hari Raya Haji', start: '2027-05-17', end: '2027-05-17', days: 1, note: '周一 · 长周末', makeup: [] },
							{ id: 'sg-27-vd', name: '卫塞节', en: 'Vesak Day', start: '2027-05-20', end: '2027-05-20', days: 1, note: '周四', makeup: [] },
							{ id: 'sg-27-nd', name: '国庆日', en: 'National Day', start: '2027-08-09', end: '2027-08-09', days: 1, note: '周一 · 长周末', makeup: [] },
							{ id: 'sg-27-dp', name: '屠妖节', en: 'Deepavali', start: '2027-10-28', end: '2027-10-28', days: 1, note: '周四', makeup: [] },
							{ id: 'sg-27-xm', name: '圣诞节', en: 'Christmas Day', start: '2027-12-25', end: '2027-12-25', days: 1, note: '周六', makeup: [] }
						]
					}
				}
			};
			var CAL_HOL_NAME_EN = {
				'元旦': "New Year's Day", '春节': 'Spring Festival',
				'清明节': 'Qingming Festival', '劳动节': 'Labour Day',
				'端午节': 'Dragon Boat Festival',
				'中秋节': 'Mid-Autumn Festival', '国庆节': 'National Day',
				'农历新年': 'Chinese New Year', '开斋节': 'Hari Raya Puasa',
				'耶稣受难日': 'Good Friday', '哈芝节': 'Hari Raya Haji',
				'卫塞节': 'Vesak Day', '国庆日': 'National Day',
				'屠妖节': 'Deepavali', '圣诞节': 'Christmas Day'
			};
			var CAL_HOL_NOTE_EN = {
				'周四至周六': 'Thu to Sat', '腊月廿八至初七': '28th of Layue to 7th of Zhengyue',
				'周六至周一': 'Sat to Mon', '周五至周二': 'Fri to Tue',
				'周五至周日': 'Fri to Sun', '周四至周三': 'Thu to Wed',
				'除夕至初八': "New Year's Eve to 8th of Zhengyue",
				'周六至周三': 'Sat to Wed', '周三单日': 'Wednesday only',
				'周五至周四': 'Fri to Thu', '周四': 'Thursday',
				'周二至周三': 'Tue to Wed', '周六': 'Saturday',
				'周五 · 长周末': 'Friday · long weekend', '周五': 'Friday',
				'周三': 'Wednesday', '周日 · 周一补假': 'Sunday · Monday observed',
				'周六日 · 周一补假': 'Sat-Sun · Monday observed',
				'周一 · 长周末': 'Monday · long weekend', '周四 · 长周末': 'Thursday · long weekend'
			};
			function holYears(region) {
				return Object.keys(CAL_HOL_DATA[region].years)
					.map(function (k) { return Number(k); })
					.sort(function (a, b) { return a - b; });
			}
			function holYearRangeText(region) {
				var ys = holYears(region);
				return ys[0] + '–' + ys[ys.length - 1];
			}
			function holParseYmd(str) {
				var p = String(str).split('-');
				return { y: Number(p[0]), m: Number(p[1]), d: Number(p[2]) };
			}
			function holToJdnStr(str) {
				var p = holParseYmd(str);
				return almToJdn(p.y, p.m, p.d);
			}
			function holFmtMd(str) { return str.slice(5).replace('-', '/'); }
			function holFmtDow(str) {
				var dow = (holToJdnStr(str) + 1) % 7;
				return calIsZh() ? CAL_WEEK_CN[dow] :
					CAL_WEEK_EN_SHORT[dow];
			}
			function holClone(h, year) {
				var out = {}, k;
				for (k in h)
					if (Object.prototype.hasOwnProperty.call(h, k))
						out[k] = h[k];
				if (year != null) out.year = year;
				out.startJdn = holToJdnStr(h.start);
				out.endJdn = holToJdnStr(h.end);
				return out;
			}
			/* All holidays of a region across the table years,
			 * sorted by start date. */
			function holPool(region) {
				var yearsObj = CAL_HOL_DATA[region].years;
				var list = [];
				Object.keys(yearsObj).sort().forEach(function (yr) {
					yearsObj[yr].forEach(function (h) {
						list.push(holClone(h, Number(yr)));
					});
				});
				return list.sort(function (a, b) {
					return a.startJdn - b.startJdn;
				});
			}
			/* Day status for the almanac badge / forecast lookup.
			 * Years outside the official table return null: no data
			 * is invented for them. */
			function holDayStatus(y, m, d) {
				var ymd = calYmdStr({ y: y, m: m, d: d });
				var regionData = CAL_HOL_DATA[state.region];
				var yearList = regionData && regionData.years[y];
				if (!yearList) return null;
				var targetJdn = almToJdn(y, m, d), i, h;
				for (i = 0; i < yearList.length; i++) {
					h = yearList[i];
					if (targetJdn >= holToJdnStr(h.start) &&
							targetJdn <= holToJdnStr(h.end)) {
						var isObs = h.observed === ymd;
						return {
							type: 'holiday', observed: isObs,
							shortLabel: isObs ? '补' : '休',
							name: h.name, en: h.en || CAL_HOL_NAME_EN[h.name],
							title: isObs ? h.name + ' · 补假' :
								h.name + ' · 法定休'
						};
					}
					if ((h.makeup || []).indexOf(ymd) >= 0) {
						return {
							type: 'makeup', observed: false,
							shortLabel: '班', name: h.name + '调休',
							en: (h.en || CAL_HOL_NAME_EN[h.name] || h.name) +
								' makeup workday',
							baseName: h.name,
							baseEn: h.en || CAL_HOL_NAME_EN[h.name],
							title: h.name + ' · 调休上班'
						};
					}
				}
				return null;
			}
			function holContext(refYmd) {
				var refJdn = almToJdn(refYmd.y, refYmd.m, refYmd.d);
				var pool = holPool(state.region);
				var active = null, prev = null, next = null, i, h;
				for (i = 0; i < pool.length; i++) {
					h = pool[i];
					if (refJdn >= h.startJdn && refJdn <= h.endJdn)
						active = h;
					else if (h.endJdn < refJdn) prev = h;
					else if (!next && h.startJdn > refJdn) next = h;
				}
				return { refJdn: refJdn, pool: pool, active: active,
					prev: prev, next: next };
			}
			/* Default display year: the active/next holiday's year
			 * (mid-December 2026 already shows the 2027 table). */
			function holPickYear(refYmd) {
				var ctx = holContext(refYmd);
				var ys = holYears(state.region);
				if (ctx.active) return ctx.active.year;
				if (ctx.next) return ctx.next.year;
				return CAL_HOL_DATA[state.region].years[refYmd.y] ?
					refYmd.y : ys[ys.length - 1];
			}
			function holName(h) {
				if (!h) return '';
				return calIsZh() ? h.name :
					(h.en || CAL_HOL_NAME_EN[h.name] || h.name);
			}
			function holNote(h) {
				return calIsZh() ? h.note :
					(CAL_HOL_NOTE_EN[h.note] || h.note);
			}
			function holSourceText() {
				return state.region === 'CN' ?
					t('State Council General Office %s',
						holYearRangeText('CN')) :
					t('Singapore MOM %s', holYearRangeText('SG'));
			}

			/* ===== localisation helpers for proper nouns ===== */
			function gzText(stemIdx, branchIdx) {
				return calIsZh() ?
					CAL_STEMS[stemIdx] + CAL_BRANCHES[branchIdx] :
					CAL_STEM_PY[stemIdx] + '-' + CAL_BRANCH_PY[branchIdx];
			}
			function termName(term) {
				return calIsZh() ? term.name : CAL_TERM_EN[term.idx];
			}
			function seasonName(season) {
				if (season === 'spring') return t('Spring');
				if (season === 'summer') return t('Summer');
				if (season === 'autumn') return t('Autumn');
				return t('Winter');
			}
			function nayinText(idx) {
				return calIsZh() ? CAL_NAYIN[idx] : CAL_NAYIN_EN[idx];
			}
			function festivalText(name, info) {
				if (calIsZh()) return name;
				if (CAL_FESTIVAL_EN[name]) return CAL_FESTIVAL_EN[name];
				/* term-start chip, e.g. the Winter Solstice one */
				if (name === info.curTerm.name + '交节')
					return t('%s begins', CAL_TERM_EN[info.curTerm.idx]);
				return name;
			}
			function taishenText(zh) {
				if (calIsZh()) return zh;
				var parts = String(zh).split(' ');
				var chars = {
					'占': 'occupies', '门': 'door', '碓': 'mortar',
					'磨': 'millstone', '厕': 'toilet', '厨': 'kitchen',
					'灶': 'stove', '炉': 'furnace', '仓': 'granary',
					'库': 'storehouse', '房': 'bedroom', '床': 'bed',
					'栖': 'perch'
				};
				var words = [], i, loc = parts[1] || '', locEn;
				for (i = 0; i < parts[0].length; i++)
					words.push(chars[parts[0].charAt(i)] ||
						parts[0].charAt(i));
				if (loc.indexOf('外') === 0)
					locEn = 'outside, to the ' +
						(CAL_DIR_EN[loc.slice(1)] || loc.slice(1));
				else if (loc.indexOf('房内') === 0)
					locEn = 'inside the room, ' +
						(CAL_DIR_EN[loc.slice(2)] || loc.slice(2));
				else locEn = CAL_DIR_EN[loc] || loc;
				if (words[0] === 'occupies')
					return 'Occupies: ' + words.slice(1).join(' · ') +
						' — ' + locEn;
				return words.join(' · ') + ' — ' + locEn;
			}
			function dirText(zh) {
				return calIsZh() ? zh : (CAL_DIR_EN[zh] || zh);
			}
			/* Strict date-input validation: shape, supported range
			 * and a real calendar date (JDN round-trip). */
			function calParseDateInput(val) {
				var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
					String(val == null ? '' : val));
				if (!m) return null;
				var ymd = { y: Number(m[1]), m: Number(m[2]),
					d: Number(m[3]) };
				if (ymd.y < 1950 || ymd.y > 2099 ||
						ymd.m < 1 || ymd.m > 12 ||
						ymd.d < 1 || ymd.d > 31)
					return null;
				var back = almFromJdn(almToJdn(ymd.y, ymd.m, ymd.d));
				if (back.y !== ymd.y || back.m !== ymd.m ||
						back.d !== ymd.d)
					return null;
				return ymd;
			}
			function calClampSelected() {
				var jdn = almToJdn(state.selectedYmd.y,
					state.selectedYmd.m, state.selectedYmd.d);
				var lo = almToJdn(1950, 1, 1), hi = almToJdn(2099, 12, 31);
				if (jdn < lo) state.selectedYmd = almFromJdn(lo);
				else if (jdn > hi) state.selectedYmd = almFromJdn(hi);
			}
			function calIsTodayYmd(ymd) {
				var n = almNowUtc8();
				return n.y === ymd.y && n.m === ymd.m && n.d === ymd.d;
			}

			/* ===== card skeletons (headers/toolbars persist) ===== */
			function calIcon(kind) {
				var span = h('span', { class: 'pd-icon',
					'aria-hidden': 'true',
					style: kind === 'almanac' ?
						'color:var(--a-c1)' : 'color:var(--h-accent)' });
				span.innerHTML = kind === 'almanac' ?
					'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
					'<circle cx="12" cy="12" r="9"/>' +
					'<path d="M12 3a4.5 4.5 0 0 0 0 9 4.5 4.5 0 0 1 0 9" stroke-linecap="round"/>' +
					'<circle cx="12" cy="7.5" r="1.2" fill="currentColor" stroke="none"/>' +
					'<circle cx="12" cy="16.5" r="1.2" fill="none"/></svg>' :
					'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
					'<rect x="3" y="4" width="18" height="17" rx="3"/>' +
					'<line x1="8" y1="2" x2="8" y2="6"/>' +
					'<line x1="16" y1="2" x2="16" y2="6"/>' +
					'<line x1="3" y1="9.5" x2="21" y2="9.5"/>' +
					'<path d="M12 12.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1.1-2 1.1.4-2.2-1.6-1.5 2.2-.3z" fill="currentColor" stroke="none"/></svg>';
				return span;
			}
			function calTabBtn(action, value, label) {
				return h('button', {
					class: 'pd-tab', type: 'button', role: 'tab',
					'data-action': action, 'data-value': value, text: label
				});
			}
			function calThemeBtn() {
				/* Icon-only palette button; the colour-scheme
				 * wording lives in title/aria-label, and a small
				 * dot shows follow-weather vs seasonal mode. */
				var btn = h('button', {
					class: 'pd-pill-btn pd-cal-theme-btn', type: 'button',
					'data-action': 'theme-toggle'
				});
				btn.innerHTML =
					'<svg viewBox="0 0 24 24" width="17" height="17" ' +
					'fill="none" stroke="currentColor" stroke-width="1.8" ' +
					'stroke-linecap="round" stroke-linejoin="round" ' +
					'aria-hidden="true">' +
					'<path d="M12 21a9 9 0 1 1 9-9c0 2-1.6 3.2-3.4 3.2H15a2.4 2.4 0 0 0-1.8 4c.5.6.2 1.8-1.2 1.8z"/>' +
					'<circle cx="7.5" cy="10.5" r="1.15" fill="currentColor" stroke="none"/>' +
					'<circle cx="12" cy="7.5" r="1.15" fill="currentColor" stroke="none"/>' +
					'<circle cx="16.5" cy="10.5" r="1.15" fill="currentColor" stroke="none"/></svg>' +
					'<span class="pd-cal-theme-dot" aria-hidden="true"></span>';
				return btn;
			}
			function calFx(cls, kids) {
				return h('div', { class: cls, 'aria-hidden': 'true' },
					kids || [h('div', { class: 'pd-fx-glass-glow' }),
						h('div', { class: 'pd-fx-glass-glow-soft' })]);
			}

			/* --- almanac header --- */
			var almSeasonBadge = badge('', 'info');
			var almOfficerBadge = badge('', 'muted');
			var almHolidayBadge = badge('', 'muted');
			almHolidayBadge.hidden = true;
			var almDateLabel = h('span', { class: 'pd-alm-date-text' });
			var almDateInput = h('input', {
				type: 'date', class: 'pd-alm-native-date',
				min: '1950-01-01', max: '2099-12-31',
				'data-action': 'alm-date'
			});
			var almPrevBtn = h('button', {
				class: 'pd-alm-nav-btn', type: 'button',
				'data-action': 'alm-prev', text: '‹'
			});
			var almNextBtn = h('button', {
				class: 'pd-alm-nav-btn', type: 'button',
				'data-action': 'alm-next', text: '›'
			});
			var almTodayBtn = h('button', {
				class: 'pd-alm-today-btn', type: 'button',
				'data-action': 'alm-today'
			});
			var almDateNav = h('div', { class: 'pd-alm-date-nav' }, [
				almPrevBtn,
				h('label', { class: 'pd-alm-date-picker-wrap' },
					[almDateLabel, almDateInput]),
				almNextBtn, almTodayBtn
			]);
			var almTabBtns = {
				yiji: calTabBtn('alm-tab', 'yiji', ''),
				hours: calTabBtn('alm-tab', 'hours', ''),
				terms: calTabBtn('alm-tab', 'terms', '')
			};
			var almTabs = h('div', { class: 'pd-tabs', role: 'tablist' },
				[almTabBtns.yiji, almTabBtns.hours, almTabBtns.terms]);
			var almThemeBtn = calThemeBtn();
			var almTools = h('div', { class: 'pd-weather-tools' },
				[almDateNav, almTabs, almThemeBtn]);
			var almanacCard = card('pd-span-12 pd-almanac-card',
				t('Solar terms & Chinese almanac'), almTools);
			var almTitleEl = almanacCard.head.querySelector('.pd-card-title');
			almTitleEl.prepend(calIcon('almanac'));
			almTitleEl.append(almSeasonBadge, almOfficerBadge,
				almHolidayBadge);
			var almTitleText = almTitleEl.childNodes[1];
			var almLunarBox = h('div', { class: 'pd-alm-lunar-box' });
			var almSolarBox = h('div', { class: 'pd-alm-solar-box' });
			var almRightBox = h('div', { class: 'pd-alm-right-box' });
			var almBody = h('div', { class: 'pd-almanac-body' },
				[almLunarBox, almSolarBox, almRightBox]);
			almanacCard.body.appendChild(almBody);
			almanacCard.el.setAttribute('data-season', 'winter');

			/* --- holiday header --- */
			var holNextBadge = badge('', 'muted');
			holNextBadge.className = 'pd-badge pd-badge-hol-rest';
			var holSourceBadge = badge('', 'muted');
			var holRegionBtns = {
				CN: calTabBtn('hol-region', 'CN', ''),
				SG: calTabBtn('hol-region', 'SG', '')
			};
			var holRegionTabs = h('div', { class: 'pd-tabs', role: 'tablist' },
				[holRegionBtns.CN, holRegionBtns.SG]);
			var holYearTabs = h('div', { class: 'pd-tabs', role: 'tablist' });
			var holYearBtns = {};
			var holYearTabsRegion = null;
			function holSyncYearTabs() {
				if (holYearTabsRegion === state.region) return;
				holYearTabsRegion = state.region;
				holYearBtns = {};
				setChildren.apply(null, [holYearTabs].concat(
					holYears(state.region).map(function (yr) {
						var btn = calTabBtn('hol-year', String(yr),
							String(yr));
						holYearBtns[yr] = btn;
						return btn;
					})));
			}
			holSyncYearTabs();
			var holThemeBtn = calThemeBtn();
			var holTools = h('div', { class: 'pd-weather-tools' },
				[holRegionTabs, holYearTabs, holThemeBtn]);
			var holidayCard = card('pd-span-12 pd-holiday-card',
				t('Public holidays & adjusted workdays'), holTools);
			var holTitleEl = holidayCard.head.querySelector('.pd-card-title');
			holTitleEl.prepend(calIcon('holiday'));
			holTitleEl.append(holNextBadge, holSourceBadge);
			var holTitleText = holTitleEl.childNodes[1];
			var holHeroBox = h('div', { class: 'pd-hol-hero' });
			var holGridBox = h('div', { class: 'pd-hol-grid is-cn' });
			var holPanel = h('div', { class: 'pd-hol-panel' }, [
				calFx('pd-hol-fx'), holGridBox
			]);
			var holBody = h('div', { class: 'pd-holiday-body' },
				[holHeroBox, holPanel]);
			holidayCard.body.appendChild(holBody);
			holidayCard.el.setAttribute('data-region', state.region);

			function calApplyThemeAttrs() {
				[almanacCard.el, holidayCard.el].forEach(function (el) {
					el.setAttribute('data-theme-mode', state.themeMode);
					el.setAttribute('data-weather-theme',
						state.weatherTheme);
				});
			}
			function calThemeBtnText() {
				return state.themeMode === 'sync' ?
					t('Colours: follow weather') :
					t('Colours: seasonal / festive');
			}
			function calSyncHeaders(info) {
				var zh = calIsZh();
				almTitleText.nodeValue =
					t('Solar terms & Chinese almanac');
				holTitleText.nodeValue =
					t('Public holidays & adjusted workdays');
				almTabs.setAttribute('aria-label',
					t('Solar terms & Chinese almanac'));
				almTabBtns.yiji.textContent = t('Almanac do & avoid');
				almTabBtns.hours.textContent = t('Twelve hours');
				almTabBtns.terms.textContent = t('Terms of the year');
				Object.keys(almTabBtns).forEach(function (k) {
					var on = state.activeTab === k;
					almTabBtns[k].classList.toggle('pd-tab-active', on);
					almTabBtns[k].setAttribute('aria-selected',
						on ? 'true' : 'false');
				});
				almPrevBtn.title = t('Previous day');
				almPrevBtn.setAttribute('aria-label', t('Previous day'));
				almNextBtn.title = t('Next day');
				almNextBtn.setAttribute('aria-label', t('Next day'));
				almDateNav.querySelector('.pd-alm-date-picker-wrap')
					.title = t('Pick any date');
				almDateInput.setAttribute('aria-label', t('Pick any date'));
				almTodayBtn.textContent = zh ? '今' : 'Now';
				almTodayBtn.title = t('Today');
				almTodayBtn.setAttribute('aria-label',
					t('Today'));
				almTodayBtn.hidden = info.isToday;
				var ymdStr = calYmdStr(state.selectedYmd);
				almDateLabel.textContent = ymdStr + ' ' +
					(zh ? info.weekShort : CAL_WEEK_EN_SHORT[info.dow]);
				if (almDateInput.value !== ymdStr)
					almDateInput.value = ymdStr;
				almSeasonBadge.textContent = zh ?
					info.curTerm.sLabel + ' · ' + info.curTerm.name +
						(info.isTermToday ? '交节' : '') :
					seasonName(info.curTerm.season) + ' · ' +
						CAL_TERM_EN[info.curTerm.idx] +
						(info.isTermToday ?
							' · ' + t('begins today') : '');
				almOfficerBadge.textContent = zh ?
					info.jianChu + '日 · ' + info.dayStar.name +
						(info.dayStar.good ? '黄道' : '黑道') :
					CAL_JIANCHU_PY[info.jianChuIdx] + ' day · ' +
						CAL_STAR_PY[info.dayStarIdx] + ', ' +
						(info.dayStar.good ? t('Yellow Path') :
							t('Black Path'));
				almOfficerBadge.className = 'pd-badge ' +
					(info.dayStar.good ? 'pd-badge-ok' : 'pd-badge-warn');
				var holStatus = holDayStatus(state.selectedYmd.y,
					state.selectedYmd.m, state.selectedYmd.d);
				if (holStatus) {
					almHolidayBadge.hidden = false;
					almHolidayBadge.textContent = zh ? holStatus.title :
						(holStatus.type === 'holiday' ?
							t('%s · public holiday', holStatus.en) :
							t('%s · adjusted workday',
								holStatus.baseEn || holStatus.en));
					almHolidayBadge.className = 'pd-badge ' +
						(holStatus.type === 'holiday' ?
							'pd-badge-hol-rest' : 'pd-badge-hol-work');
				} else {
					almHolidayBadge.hidden = true;
					almHolidayBadge.textContent = '';
				}
				holRegionBtns.CN.textContent = t('China (statutory)');
				holRegionBtns.SG.textContent = t('Singapore PH');
				Object.keys(holRegionBtns).forEach(function (k) {
					var on = state.region === k;
					holRegionBtns[k].classList.toggle('pd-tab-active', on);
					holRegionBtns[k].setAttribute('aria-selected',
						on ? 'true' : 'false');
				});
				holSyncYearTabs();
				Object.keys(holYearBtns).forEach(function (k) {
					var on = Number(k) === state.year;
					holYearBtns[k].classList.toggle('pd-tab-active', on);
					holYearBtns[k].setAttribute('aria-selected',
						on ? 'true' : 'false');
				});
				holSourceBadge.textContent = holSourceText();
				[almThemeBtn, holThemeBtn].forEach(function (btn) {
					btn.title = calThemeBtnText() + ' · ' +
						t('Toggle colour scheme');
					btn.setAttribute('aria-label', btn.title);
					btn.classList.toggle('is-seasonal',
						state.themeMode !== 'sync');
				});
				almanacCard.el.setAttribute('data-season',
					info.curTerm.season);
				holidayCard.el.setAttribute('data-region', state.region);
				calApplyThemeAttrs();
			}

			/* ===== almanac painting ===== */
			function almWheelSvg(info) {
				var clipId = 'almTermMedallionClip' + calSeq;
				var glossId = 'almGlassGloss' + calSeq;
				var label = calIsZh() ?
					info.curTerm.name + '特色动态微景（点击切换预览下一个节气）' :
					t('%s animated scene (click to preview the next term)',
						CAL_TERM_EN[info.curTerm.idx]);
				return '<svg class="pd-alm-wheel-svg" viewBox="0 0 112 112" ' +
					'aria-label="' + label + '">' +
					'<defs><clipPath id="' + clipId + '">' +
					'<circle cx="56" cy="56" r="50"/></clipPath>' +
					'<radialGradient id="' + glossId + '" cx="32%" cy="24%" r="70%">' +
					'<stop offset="0%" stop-color="rgba(255,255,255,0.28)"/>' +
					'<stop offset="42%" stop-color="rgba(255,255,255,0.04)"/>' +
					'<stop offset="100%" stop-color="rgba(15,23,42,0.24)"/>' +
					'</radialGradient></defs>' +
					'<circle cx="56" cy="56" r="52" fill="rgba(15,23,42,0.22)" ' +
					'stroke="rgba(255,255,255,0.38)" stroke-width="1.2"/>' +
					'<g class="pd-alm-medallion-hit" data-action="alm-preview-next">' +
					'<title>' + label + '</title>' +
					'<g clip-path="url(#' + clipId + ')">' +
					'<g transform="translate(6 6) scale(1)">' +
					almTermArt(info.curTerm.name) + '</g>' +
					'<circle cx="56" cy="56" r="50" fill="url(#' + glossId +
					')" pointer-events="none"/></g>' +
					'<circle cx="56" cy="56" r="50" fill="none" ' +
					'stroke="rgba(255,255,255,0.46)" stroke-width="1.2" ' +
					'pointer-events="none"/></g></svg>';
			}
			function almChip(cls, text, title) {
				return h('span', { class: 'pd-alm-chip ' + (cls || ''),
					text: text, title: title || null });
			}
			function paintAlmanac(info) {
				var zh = calIsZh();
				var holStatus = holDayStatus(info.y, info.m, info.d);
				/* left column: lunar date, four pillars, Pengzu */
				var chipsRight = [];
				if (holStatus) {
					chipsRight.push(almChip(
						holStatus.type === 'holiday' ?
							'is-hol-rest' : 'is-hol-work',
						zh ? holStatus.shortLabel + ' · ' + holStatus.name :
							(holStatus.type === 'holiday' ?
								(holStatus.observed ? t('Observed') :
									t('Day off')) + ' · ' + holStatus.en :
								t('Work') + ' · ' + holStatus.en)));
				}
				info.festivals.forEach(function (f) {
					if (holStatus && (f === holStatus.name ||
							holStatus.name.indexOf(f) >= 0 ||
							f.indexOf(holStatus.name) >= 0))
						return;
					chipsRight.push(almChip('is-festival',
						festivalText(f, info), zh ? null : f));
				});
				if (info.specialTag)
					chipsRight.push(almChip('is-accent',
						zh ? info.specialTag : info.specialTagEn));
				if (!holStatus &&
						!CAL_HOL_DATA[state.region].years[info.y]) {
					chipsRight.push(almChip('',
						t('No %s holiday data for %d',
							state.region, info.y)));
				}
				var solarHero = zh ?
					info.m + '月' + info.d + '日' :
					CAL_MONTH_EN[info.m - 1] + ' ' + info.d;
				var lunarDate = zh ?
					'农历' + info.lunar.monthStr + info.lunar.dayStr :
					'Lunar ' + (info.lunar.isLeap ?
						t('Leap %s', CAL_LUNAR_MONTH_PY[info.lunar.monthNum - 1]) :
						CAL_LUNAR_MONTH_PY[info.lunar.monthNum - 1]) +
						' ' + info.lunar.dayNum;
				var lunarSub = zh ? [
					h('span', { text: '农历' + info.baziYear + '年' }),
					h('span', { text: '·' }),
					h('span', { text: info.yearGz + info.yearZodiac + '年' }),
					h('span', { text: '·' }),
					h('span', { class: 'pd-alm-lunar-nayin',
						text: info.dayNaYin })
				] : [
					h('span', { text: t('Lunar year %d', info.baziYear) }),
					h('span', { text: '·' }),
					h('span', { text: gzText(info.yearStem, info.yearBranch) +
						' ' + CAL_ZODIAC_EN[info.yearBranch] + ' ' +
						t('year') }),
					h('span', { text: '·' }),
					h('span', { class: 'pd-alm-lunar-nayin',
						text: CAL_NAYIN_EN[info.dayNaYinIdx] })
				];
				function pillar(label, stemIdx, branchIdx, nayinIdx, isDay) {
					return h('div', {
						class: 'pd-alm-pillar' + (isDay ? ' is-day' : '')
					}, [
						h('span', { class: 'pd-alm-pillar-lbl', text: label }),
						h('span', { class: 'pd-alm-pillar-val',
							text: gzText(stemIdx, branchIdx) }),
						h('span', { class: 'pd-alm-pillar-nayin',
							text: nayinText(nayinIdx) })
					]);
				}
				setChildren(almLunarBox,
					calFx('pd-alm-fx', [
						h('div', { class: 'pd-fx-glass-glow' }),
						h('div', { class: 'pd-fx-glass-ring' }),
						h('div', { class: 'pd-fx-glass-bokeh',
							style: 'top:54px;right:76px;width:18px;height:18px;' }),
						h('div', { class: 'pd-fx-glass-bokeh',
							style: 'bottom:64px;left:22px;width:11px;height:11px;animation-direction:alternate-reverse;' })
					]),
					h('div', { class: 'pd-alm-watermark',
						'aria-hidden': 'true',
						text: zh ? info.curTerm.name.slice(0, 1) :
							CAL_TERM_EN[info.curTerm.idx].slice(0, 1) }),
					h('div', null, [
						h('div', { class: 'pd-alm-top-pills' }, [
							almChip('', zh ?
								info.weekFull + ' · ' + info.zodiacSign :
								CAL_WEEK_EN[info.dow] + ' · ' +
									CAL_SIGN_EN[info.signIdx]),
							h('div', { class: 'pd-alm-chips-right' },
								chipsRight)
						]),
						h('div', { class: 'pd-alm-lunar-hero',
							style: 'margin-top:10px;' }, [
							h('div', { class: 'pd-alm-solar-date',
								text: solarHero }),
							h('div', { class: 'pd-alm-lunar-date',
								text: lunarDate }),
							h('div', { class: 'pd-alm-lunar-sub' }, lunarSub)
						])
					]),
					h('div', { class: 'pd-alm-pillars' }, [
						pillar(t('Year pillar'), info.yearStem,
							info.yearBranch, info.yearNaYinIdx, false),
						pillar(t('Month pillar'), info.monthStem,
							info.monthBranch, info.monthNaYinIdx, false),
						pillar(t('Day pillar'), info.dayStem,
							info.dayBranch, info.dayNaYinIdx, true),
						pillar(info.isToday ? t('Current hour') :
								t('Midday hour'),
							info.curHour.stemIdx, info.curHour.branchIdx,
							info.curHourNaYinIdx, false)
					]),
					h('div', { class: 'pd-alm-pengzu' }, [
						h('div', { class: 'pd-alm-pengzu-row' }, [
							h('span', { class: 'pd-alm-pengzu-lbl',
								text: t('Pengzu\'s taboos') }),
							h('span', { class: 'pd-alm-pengzu-val',
								text: zh ?
									info.pengzu1 + ' · ' + info.pengzu2 :
									CAL_PENGZU_STEM_EN[info.dayStem] + ' · ' +
										CAL_PENGZU_BRANCH_EN[info.dayBranch] })
						]),
						h('div', { class: 'pd-alm-pengzu-row' }, [
							h('span', { class: 'pd-alm-pengzu-lbl',
								text: t('Fetal deity today') }),
							h('span', { class: 'pd-alm-pengzu-val',
								text: taishenText(info.taishen) })
						])
					]));
				/* middle column: term medallion + pentad progress */
				var pct = Math.max(4, Math.min(100, Math.round(
					(info.termDayNum / info.termTotalDays) * 100)));
				var wheelWrap = h('div', { class: 'pd-alm-wheel-wrap' });
				var wheelHost = h('div', { class: 'pd-alm-wheel-host' });
				wheelHost.innerHTML = almWheelSvg(info);
				wheelWrap.append(wheelHost, h('button', {
					class: 'pd-alm-wheel-caption', type: 'button',
					'data-action': 'alm-preview-next',
					title: t('Preview the next solar term')
				}, [
					h('span', { class: 'pd-alm-wheel-term',
						text: termName(info.curTerm) }),
					h('span', { class: 'pd-alm-wheel-deg',
						text: Math.round(info.sunLon) + '°' })
				]));
				var pentadLabels = [t('First pentad'), t('Second pentad'),
					t('Third pentad')];
				setChildren(almSolarBox,
					calFx('pd-alm-fx', [
						h('div', { class: 'pd-fx-glass-glow-soft' }),
						h('div', { class: 'pd-fx-glass-glow',
							style: 'width:150px;height:150px;top:-40px;right:-40px;opacity:.75;' })
					]),
					h('div', { class: 'pd-alm-solar-top' }, [
						wheelWrap,
						h('div', { class: 'pd-alm-solar-info' }, [
							h('div', { class: 'pd-alm-term-headline' }, [
								h('span', { class: 'pd-alm-term-name',
									text: termName(info.curTerm) }),
								h('span', { class: 'pd-alm-term-time',
									text: t('Begins %s %s',
										info.curTerm.dateStr,
										info.curTerm.timeStr) })
							]),
							h('div', { class: 'pd-alm-term-next' }, [
								h('span', { text: t('Next term: %s (%s %s)',
									termName(info.nextTerm),
									info.nextTerm.dateStr,
									info.nextTerm.timeStr) }),
								h('b', { text: info.daysToNext === 0 ?
									t('today') : info.daysToNext === 1 ?
									t('1 day away') :
									t('%d days away', info.daysToNext) })
							]),
							h('div', { class: 'pd-alm-progress-track' }, [
								h('div', { class: 'pd-alm-progress-fill',
									style: 'width:' + pct + '%;' })
							]),
							h('div', { class: 'pd-alm-progress-meta' }, [
								h('span', { text: t('Day %d of %d',
									info.termDayNum, info.termTotalDays) }),
								h('span', { text: t('Ecliptic longitude %d° → %d°',
									info.curTerm.lon, info.nextTerm.lon) })
							])
						])
					]),
					h('div', { class: 'pd-alm-pentads' },
						info.curTerm.pentads.map(function (txt, idx) {
							return h('div', {
								class: 'pd-alm-pentad' +
									(idx === info.pentadIdx ?
										' is-active' : '')
							}, [
								h('span', { text: pentadLabels[idx] }),
								h('strong', { text: zh ? txt :
									CAL_PENTAD_EN[info.curTerm.idx][idx],
									title: zh ? null : txt })
							]);
						})),
					h('div', { class: 'pd-alm-tip' }, [
						h('span', { class: 'pd-alm-tip-label',
							text: t('Seasonal wellness') }),
						zh ? info.curTerm.tip :
							CAL_TIP_EN[info.curTerm.idx]
					]));
				/* right column: active tab panel */
				var rightKids = [calFx('pd-alm-fx', [
					h('div', { class: 'pd-fx-glass-glow',
						style: 'opacity:.65;' }),
					h('div', { class: 'pd-fx-glass-glow-soft',
						style: 'opacity:.7;' })
				])];
				if (state.activeTab === 'yiji') {
					function tagRow(sealCls, sealText, terms, tagCls) {
						return h('div', { class: 'pd-alm-yiji-row' }, [
							h('span', { class: 'pd-alm-seal ' + sealCls,
								text: sealText }),
							h('div', { class: 'pd-alm-tags' },
								terms.map(function (term) {
									return h('span', {
										class: 'pd-alm-tag ' + tagCls,
										text: zh ? term :
											(CAL_YIJI_EN[term] || term),
										title: zh ? null : term
									});
								}))
						]);
					}
					function kv(label, value, cls) {
						return h('div', { class: 'pd-alm-kv-item' }, [
							h('div', { class: 'pd-alm-kv-lbl', text: label }),
							h('div', { class: 'pd-alm-kv-val ' + (cls || ''),
								text: value })
						]);
					}
					rightKids.push(h('div', { class: 'pd-alm-yiji-wrap' }, [
						tagRow('is-yi', zh ? '宜' : 'Yi', info.yiji.yi, 'is-yi'),
						tagRow('is-ji', zh ? '忌' : 'Ji', info.yiji.ji, 'is-ji')
					]));
					rightKids.push(h('div', { class: 'pd-alm-kv-grid' }, [
						kv(t('Clash & sha direction'), zh ? info.clashText :
							t('Clashes with %s (%s) · Sha to the %s',
								CAL_ZODIAC_EN[info.clashBranchIdx],
								gzText(info.clashStemIdx,
									info.clashBranchIdx),
								dirText(info.shaDir))),
						kv(t('Auspicious directions'), zh ?
							'财神' + info.dirs.cai + ' · 喜神' + info.dirs.xi +
								' · 福神' + info.dirs.fu :
							t('Wealth %s · Joy %s · Fortune %s',
								dirText(info.dirs.cai), dirText(info.dirs.xi),
								dirText(info.dirs.fu))),
						kv(t('Day officer & star'), zh ?
							info.jianChu + '日 · ' + info.dayStar.name + '（' +
								(info.dayStar.good ? '黄道吉日' : '黑道日') + '）' :
							t('%s day · %s (%s)',
								CAL_JIANCHU_PY[info.jianChuIdx],
								CAL_STAR_PY[info.dayStarIdx],
								info.dayStar.good ?
									t('auspicious Yellow Path') :
									t('Black Path day')),
							info.dayStar.good ? 'is-ok' : 'is-warn'),
						kv(t('Twenty-eight mansions'), zh ?
							info.mansion.n + '（' +
								(info.mansion.j ? '吉' : '凶') + '）' :
							t('%s mansion (%s)',
								CAL_MANSION_PY[info.mansionIdx],
								info.mansion.j ? t('auspicious') :
									t('inauspicious')),
							info.mansion.j ? 'is-ok' : 'is-warn'),
						kv(info.isToday ? t('Current hour') :
								t('Midday hour'), zh ?
							info.curHour.gz + '时 · ' +
								info.curHour.starName +
								(info.curHour.good ? '黄道' : '黑道') +
								' · ' + info.curHour.clash :
							gzText(info.curHour.stemIdx,
								info.curHour.branchIdx) + ' · ' +
								CAL_STAR_PY[info.curHour.starIdx] + ', ' +
								(info.curHour.good ? t('Yellow Path') :
									t('Black Path')) + ' · ' +
								t('Clashes with %s',
									CAL_ZODIAC_EN[
										info.curHour.clashBranchIdx]),
							info.curHour.good ? 'is-ok' : 'is-warn'),
						/* Mansion quadrant: CAL_MANSIONS is ordered
						 * east / north / west / south, seven each. */
						kv(zh ? '二十八宿四象' : 'Mansion quadrant', zh ?
							['东方青龙', '北方玄武', '西方白虎',
								'南方朱雀'][Math.floor(
									info.mansionIdx / 7)] :
							['East · Azure Dragon',
								'North · Black Tortoise',
								'West · White Tiger',
								'South · Vermilion Bird'][Math.floor(
									info.mansionIdx / 7)])
					]));
				} else if (state.activeTab === 'hours') {
					rightKids.push(h('div', { class: 'pd-alm-hours-grid' },
						info.hourItems.map(function (item) {
							return h('div', {
								class: 'pd-alm-hour-card' +
									(item.isNow ? ' is-now' : '')
							}, [
								h('div', { class: 'pd-alm-hour-top' }, [
									h('span', { class: 'pd-alm-hour-gz',
										text: zh ? item.gz + '时' :
											gzText(item.stemIdx,
												item.branchIdx) + ' ' +
												t('hour') }),
									h('span', {
										class: 'pd-alm-hour-badge ' +
											(item.good ? 'is-ji' : 'is-xiong'),
										text: item.good ? t('Lucky') : t('Unlucky')
									})
								]),
								h('div', { class: 'pd-alm-hour-meta',
									text: zh ?
										item.range + '时 · ' + item.clash :
										item.range + ' · ' + t('Clashes with %s',
											CAL_ZODIAC_EN[item.clashBranchIdx]) }),
								h('div', { class: 'pd-alm-hour-star',
									text: (zh ?
										item.starName +
											(item.good ? '黄道' : '黑道') :
										CAL_STAR_PY[item.starIdx] + ', ' +
											(item.good ? t('Yellow Path') :
												t('Black Path'))) +
										(item.isNow ?
											' · ' + t('now') : '') })
							]);
						})));
				} else {
					var sColor = { spring: '#6ee7b7', summer: '#fde047',
						autumn: '#fdba74', winter: '#bae6fd' };
					rightKids.push(h('div', { class: 'pd-alm-terms-grid' },
						info.yearTerms.map(function (term) {
							var isCur = term.name === info.curTerm.name &&
								term.year === info.curTerm.year;
							var isNext = term.name === info.nextTerm.name &&
								term.year === info.nextTerm.year;
							var art = h('span', {
								class: 'pd-alm-mini-art',
								'aria-hidden': 'true' });
							art.innerHTML = almTermMiniSvg(term);
							return h('button', {
								class: 'pd-alm-term-mini' +
									(isCur ? ' is-current' : '') +
									(isNext ? ' is-next' : ''),
								type: 'button', 'data-action': 'alm-term',
								'data-date': calYmdStr({ y: term.year, m: term.m, d: term.d }),
								title: t('%s %d · begins %s %s',
									termName(term), term.year,
									term.dateStr, term.timeStr)
							}, [
								art,
								h('span', { class: 'pd-alm-mini-name' }, [
									h('span', {
										class: 'pd-alm-season-dot',
										style: 'background:' +
											sColor[term.season]
									}),
									h('span', { text: zh ? term.name :
										CAL_TERM_EN_SHORT[term.idx] })
								]),
								h('span', { class: 'pd-alm-mini-date',
									text: term.dateStr })
							]);
						})));
				}
				setChildren.apply(null, [almRightBox].concat(rightKids));
			}

			/* ===== holiday painting ===== */
			function holPill(cls, text) {
				return h('span', { class: 'pd-hol-pill ' + (cls || ''),
					text: text });
			}
			function paintHoliday() {
				var zh = calIsZh();
				var refYmd = state.selectedYmd;
				var refStr = calYmdStr(refYmd);
				var ctx = holContext(refYmd);
				var rawYearList =
					CAL_HOL_DATA[state.region].years[state.year] || [];
				var yearList = rawYearList.map(function (hday) {
					return holClone(hday, state.year);
				});
				var refStatus = holDayStatus(refYmd.y, refYmd.m, refYmd.d);
				var rangeText = holYearRangeText(state.region);
				/* header badge */
				if (ctx.active) {
					holNextBadge.textContent = t('On holiday: %s (day %d of %d)',
						holName(ctx.active),
						ctx.refJdn - ctx.active.startJdn + 1,
						ctx.active.days);
					holNextBadge.className = 'pd-badge pd-badge-hol-rest';
				} else if (refStatus && refStatus.type === 'makeup') {
					holNextBadge.textContent = zh ?
						'今日调休上班 · ' + refStatus.name :
						t('Adjusted workday today · %s',
							refStatus.baseEn || refStatus.en);
					holNextBadge.className = 'pd-badge pd-badge-hol-work';
				} else if (ctx.next) {
					holNextBadge.textContent =
						ctx.next.startJdn - ctx.refJdn === 1 ?
							t('Next: %s · in 1 day', holName(ctx.next)) :
							t('Next: %s · in %d days', holName(ctx.next),
								ctx.next.startJdn - ctx.refJdn);
					holNextBadge.className = 'pd-badge pd-badge-hol-rest';
				} else {
					holNextBadge.textContent = t('Beyond the %s official table', rangeText);
					holNextBadge.className = 'pd-badge';
				}
				/* countdown hero */
				var focus = ctx.active || ctx.next ||
					yearList[yearList.length - 1] || null;
				var passedCount = yearList.filter(function (hday) {
					return hday.endJdn < ctx.refJdn;
				}).length;
				var isRefToday = calIsTodayYmd(refYmd);
				var topPill = holPill('is-accent', isRefToday ?
					t('Until the next holiday') :
					t('Counting from %s', holFmtMd(refStr)));
				var numVal = '—', numUnit = t('days to go');
				var subMeta = [], progressPct = 0, progressLeft = '';
				var progressRight = t('%d: %d of %d groups passed',
					state.year, passedCount, yearList.length);
				function rangeOf(hday, withDow) {
					if (hday.start === hday.end)
						return holFmtMd(hday.start) + (withDow ?
							' (' + holFmtDow(hday.start) + ')' : '');
					return holFmtMd(hday.start) + ' — ' +
						holFmtMd(hday.end);
				}
				if (ctx.active) {
					var dayNo = ctx.refJdn - ctx.active.startJdn + 1;
					var remDays = ctx.active.endJdn - ctx.refJdn;
					topPill = holPill('is-rest',
						t('On holiday now · day %d', dayNo));
					numVal = remDays === 0 ? t('Last') : String(remDays);
					numUnit = remDays === 0 ? t('day of the holiday') :
						t('days until work resumes');
					subMeta = [rangeOf(focus, false) + ' · ' + holNote(focus)];
					progressPct = Math.round(
						(dayNo / Math.max(1, focus.days)) * 100);
					progressLeft = t('Holiday progress: day %d of %d',
						dayNo, focus.days);
				} else if (ctx.next) {
					var diff = ctx.next.startJdn - ctx.refJdn;
					numVal = String(diff);
					numUnit = diff === 1 ? t('day until the holiday') :
						t('days until the holiday');
					var makeupDesc;
					if ((ctx.next.makeup || []).length) {
						makeupDesc = t('Adjusted workdays: %s',
							ctx.next.makeup.map(function (md) {
								return holFmtMd(md) + '(' +
									holFmtDow(md) + ')';
							}).join(zh ? '、' : ', '));
					} else {
						makeupDesc = state.region === 'CN' ?
							t('No adjusted workday — uninterrupted break') :
							(zh ? (ctx.next.en || ctx.next.note) :
								holNote(ctx.next));
					}
					subMeta = [rangeOf(ctx.next, true) + ' · ' +
						(ctx.next.days === 1 ? t('1 day in total') :
							t('%d days in total', ctx.next.days)),
						makeupDesc];
					if (ctx.prev) {
						var span = Math.max(1,
							ctx.next.startJdn - ctx.prev.endJdn);
						progressPct = Math.max(6, Math.min(98, Math.round(
							((ctx.refJdn - ctx.prev.endJdn) / span) * 100)));
						progressLeft = ctx.refJdn - ctx.prev.endJdn === 1 ?
							t('1 day since the last holiday') :
							t('%d days since the last holiday',
								ctx.refJdn - ctx.prev.endJdn);
					} else {
						progressPct = Math.max(8, Math.min(95,
							Math.round(100 - (diff / 60) * 100)));
						progressLeft = t('Approaching the first %d holiday',
							ctx.next.year);
					}
				} else {
					topPill = holPill('',
						t('Outside the %s data range', rangeText));
					numVal = String(yearList.length);
					numUnit = t('holiday groups this year');
					subMeta = [t('No official %s holiday data beyond %s; pick a date in %s for an exact countdown.',
						state.region, rangeText, rangeText)];
					progressPct = 100;
					progressLeft = t('Full %d holiday table', state.year);
				}
				var statusPill = refStatus ?
					holPill(refStatus.type === 'holiday' ?
						'is-rest' : 'is-work',
						(zh ? refStatus.shortLabel :
							(refStatus.type === 'holiday' ?
								(refStatus.observed ? t('Observed') :
									t('Day off')) : t('Work'))) + ' · ' +
							(refStatus.type === 'holiday' ?
								t('On holiday') : t('Adjusted workday'))) :
					holPill('is-ok', isRefToday ?
						t('Working day today') : t('Regular day'));
				var heroKids = [
					calFx('pd-hol-fx', [
						h('div', { class: 'pd-fx-glass-glow' }),
						h('div', { class: 'pd-fx-glass-ring' }),
						h('div', { class: 'pd-fx-glass-bokeh',
							style: 'top:64px;right:82px;width:18px;height:18px;' }),
						h('div', { class: 'pd-fx-glass-bokeh',
							style: 'bottom:86px;left:24px;width:12px;height:12px;animation-direction:alternate-reverse;' })
					]),
					h('div', { class: 'pd-hol-watermark',
						'aria-hidden': 'true',
						text: focus ?
							(zh ? focus.name.slice(0, 1) :
								holName(focus).slice(0, 1)) :
							(zh ? '假' : 'H') }),
					h('div', null, [
						h('div', { class: 'pd-hol-hero-top' },
							[topPill, statusPill]),
						h('div', { class: 'pd-hol-countdown-row' }, [
							h('span', { class: 'pd-hol-days-num',
								text: numVal }),
							h('span', { class: 'pd-hol-days-unit',
								text: numUnit })
						]),
						h('div', { class: 'pd-hol-next-name',
							text: focus ?
								(focus.year || state.year) + ' ' +
									holName(focus) :
								t('Holiday overview') }),
						h('div', { class: 'pd-hol-next-meta' },
							subMeta.reduce(function (acc, line, idx) {
								if (idx) acc.push(h('br'));
								acc.push(line);
								return acc;
							}, []))
					]),
					h('div', { class: 'pd-hol-progress-wrap' }, [
						h('div', { class: 'pd-hol-progress-track' }, [
							h('div', { class: 'pd-hol-progress-fill',
								style: 'width:' + progressPct + '%;' })
						]),
						h('div', { class: 'pd-hol-progress-meta' }, [
							h('span', { text: progressLeft }),
							h('span', { text: progressRight })
						]),
						focus ? h('button', {
							class: 'pd-hol-jump-btn', type: 'button',
							'data-action': 'hol-jump',
							'data-date': focus.start,
							text: t('View %s in the almanac',
								holName(focus))
						}) : null
					])
				];
				setChildren.apply(null, [holHeroBox].concat(heroKids));
				/* year grid */
				holGridBox.className = 'pd-hol-grid ' +
					(state.region === 'CN' ? 'is-cn' : 'is-sg');
				if (!yearList.length) {
					setChildren(holGridBox, h('div', {
						class: 'pd-hol-empty',
						text: t('No official holiday data for %d (%s). Available: %s.',
							state.year, state.region, rangeText)
					}));
					return;
				}
				var gridKids = yearList.map(function (hday, idx) {
					var isActive = ctx.refJdn >= hday.startJdn &&
						ctx.refJdn <= hday.endJdn;
					var isPast = hday.endJdn < ctx.refJdn;
					var isNext = !ctx.active && ctx.next &&
						ctx.next.id === hday.id;
					var diffDays = hday.startJdn - ctx.refJdn;
					var statusText = isPast ? t('Ended') :
						isActive ? t('On holiday') :
							diffDays === 1 ? t('in 1 day') :
								t('in %d days', diffDays);
					var footTag;
					if (state.region === 'CN') {
						footTag = (hday.makeup || []).length ?
							h('span', { class: 'pd-hol-makeup-tag',
								text: t('Work %s', hday.makeup.map(
									holFmtMd).join('·')) }) :
							h('span', {
								class: 'pd-hol-makeup-tag is-free',
								text: t('No adjusted workday') });
					} else if (hday.observed) {
						footTag = h('span', {
							class: 'pd-hol-makeup-tag is-free',
							text: t('Incl. observed day') });
					} else {
						footTag = h('span', {
							class: 'pd-hol-status',
							style: 'opacity:.75;',
							text: zh ? (hday.en || '') : hday.name });
					}
					return h('div', {
						class: 'pd-hol-item' +
							(isActive ? ' is-active' :
								isNext ? ' is-next' :
									isPast ? ' is-past' : ''),
						role: 'button', tabindex: '0',
						style: 'animation-delay:' + (idx * 60) + 'ms',
						'data-action': 'hol-jump',
						'data-date': hday.start,
						title: t('Show %s in the almanac above',
							hday.start)
					}, [
						h('div', null, [
							h('div', { class: 'pd-hol-item-head' }, [
								h('span', { class: 'pd-hol-item-name',
									text: holName(hday) }),
								h('span', { class: 'pd-hol-item-days',
									text: hday.days === 1 ? t('1 day off') :
										t('%d days off', hday.days) })
							]),
							h('div', { class: 'pd-hol-item-range',
								style: 'margin-top:5px;',
								text: hday.start === hday.end ?
									holFmtMd(hday.start) :
									holFmtMd(hday.start) + ' - ' +
										holFmtMd(hday.end) }),
							h('div', { class: 'pd-hol-item-note',
								style: 'margin-top:2px;',
								text: holNote(hday) })
						]),
						h('div', { class: 'pd-hol-item-foot' },
							[footTag, h('span', {
								class: 'pd-hol-status', text: statusText
							})])
					]);
				});
				if (state.region === 'CN') {
					var totalDays = yearList.reduce(function (sum, hday) {
						return sum + hday.days;
					}, 0);
					var allMakeups = [];
					yearList.forEach(function (hday) {
						(hday.makeup || []).forEach(function (md) {
							allMakeups.push({ d: md, name: hday.name,
								en: holName(hday) });
						});
					});
					allMakeups.sort(function (a, b) {
						return a.d < b.d ? -1 : (a.d > b.d ? 1 : 0);
					});
					gridKids.push(h('div', {
						class: 'pd-hol-summary-card',
						style: 'animation-delay:' +
							(yearList.length * 60) + 'ms'
					}, [
						h('div', { class: 'pd-hol-summary-title' }, [
							h('span', { text: t('%d adjusted-workday quick check',
								state.year) }),
							h('span', { class: 'pd-hol-summary-total',
								text: t('%d days total', totalDays) })
						]),
						h('div', { class: 'pd-hol-makeup-list' },
							allMakeups.map(function (mk) {
								return h('button', {
									class: 'pd-hol-makeup-btn',
									type: 'button',
									'data-action': 'hol-jump',
									'data-date': mk.d,
									title: t('%s adjusted workday (%s) — view in the almanac',
										mk.en, holFmtDow(mk.d)),
									text: t('Work %s', holFmtMd(mk.d))
								});
							})),
						h('div', {
							class: 'pd-hol-summary-tip',
							title: t('Some observances: half day for International Women\'s Day / Youth Day / Army Day · 1 day for Children\'s Day'),
							text: t('%d weekend makeup workdays this year (click to view in the almanac)',
								allMakeups.length)
						})
					]));
				}
				setChildren.apply(null, [holGridBox].concat(gridKids));
			}

			/* ===== repaint / actions / delegated events ===== */
			function repaint() {
				if (state.destroyed || !state.selectedYmd) return;
				if (!state.userPinnedYear)
					state.year = holPickYear(state.selectedYmd);
				var info = almComputeDay(state.selectedYmd.y,
					state.selectedYmd.m, state.selectedYmd.d);
				calSyncHeaders(info);
				paintAlmanac(info);
				paintHoliday();
			}
			function calSetSelected(ymd) {
				state.selectedYmd = ymd;
				calClampSelected();
				repaint();
			}
			function calJumpToDate(val) {
				var ymd = calParseDateInput(val);
				if (!ymd) {
					calToast(t('Invalid date'), 'error');
					repaint(); /* restores the input value */
					return false;
				}
				calSetSelected(ymd);
				return true;
			}
			function calFindHolidayByDate(dateStr) {
				var pool = holPool(state.region), i;
				for (i = 0; i < pool.length; i++) {
					if (pool[i].start === dateStr) return pool[i];
					if ((pool[i].makeup || []).indexOf(dateStr) >= 0)
						return pool[i];
				}
				return null;
			}
			function calHandleAction(action, el, ev) {
				var value = el.getAttribute('data-value');
				var dateStr = el.getAttribute('data-date');
				if (action === 'alm-prev' || action === 'alm-next') {
					var delta = action === 'alm-prev' ? -1 : 1;
					calSetSelected(almFromJdn(almToJdn(
						state.selectedYmd.y, state.selectedYmd.m,
						state.selectedYmd.d) + delta));
				} else if (action === 'alm-today') {
					var n = almNowUtc8();
					calSetSelected({ y: n.y, m: n.m, d: n.d });
					calToast(t('Back to today (Beijing time)'), 'ok');
				} else if (action === 'alm-tab') {
					if (value === 'yiji' || value === 'hours' ||
							value === 'terms') {
						state.activeTab = value;
						repaint();
					}
				} else if (action === 'alm-term') {
					calJumpToDate(dateStr);
				} else if (action === 'alm-preview-next') {
					var info = almComputeDay(state.selectedYmd.y,
						state.selectedYmd.m, state.selectedYmd.d);
					var next = info.nextTerm;
					if (calJumpToDate(calYmdStr({ y: next.year, m: next.m, d: next.d })))
						calToast(t('Solar term preview: %s (%s · longitude %d°) · use Today to return',
							termName(next), next.dateStr, next.lon), 'ok');
				} else if (action === 'theme-toggle') {
					state.themeMode = state.themeMode === 'sync' ?
						'independent' : 'sync';
					saveCalPrefs();
					repaint();
					calToast(state.themeMode === 'sync' ?
						t('Colours now follow the weather atmosphere') :
						t('Independent theme colours (seasonal terms · festive holidays)'),
						'ok');
				} else if (action === 'hol-region') {
					if (value === 'CN' || value === 'SG') {
						state.region = value;
						state.userPinnedYear = false;
						repaint();
						calToast(value === 'CN' ?
							t('Switched to China statutory holidays & adjusted workdays') :
							t('Switched to Singapore public holidays (MOM)'),
							'ok');
					}
				} else if (action === 'hol-year') {
					var yr = Number(value);
					if (CAL_HOL_DATA[state.region].years[yr]) {
						state.year = yr;
						state.userPinnedYear = true;
						repaint();
					}
				} else if (action === 'hol-jump') {
					var hday = calFindHolidayByDate(dateStr);
					if (calJumpToDate(dateStr)) {
						if (almanacCard.el.scrollIntoView)
							almanacCard.el.scrollIntoView({
								behavior: 'smooth', block: 'nearest'
							});
						calToast(t('Almanac moved to %s (%s)',
							hday ? holName(hday) : dateStr,
							holFmtMd(dateStr)), 'ok');
					}
				}
			}
			function calActionEl(ev, rootEl) {
				var node = ev.target;
				while (node && node !== rootEl) {
					if (node.getAttribute &&
							node.getAttribute('data-action'))
						return node;
					node = node.parentNode;
				}
				return null;
			}
			function calOnClick(ev) {
				var el = calActionEl(ev, this);
				if (!el || el.getAttribute('data-action') === 'alm-date')
					return;
				calHandleAction(el.getAttribute('data-action'), el, ev);
			}
			function calOnChange(ev) {
				var el = calActionEl(ev, this);
				if (el && el.getAttribute('data-action') === 'alm-date')
					calJumpToDate(el.value);
			}
			function calOnKeydown(ev) {
				if (ev.key !== 'Enter' && ev.key !== ' ') return;
				var el = calActionEl(ev, this);
				/* buttons/inputs keep their native keyboard behaviour;
				 * only the role=button holiday items need this */
				if (!el || el.tagName === 'BUTTON' ||
						el.tagName === 'INPUT')
					return;
				ev.preventDefault();
				calHandleAction(el.getAttribute('data-action'), el, ev);
			}
			[almanacCard.el, holidayCard.el].forEach(function (el) {
				el.addEventListener('click', calOnClick);
				el.addEventListener('change', calOnChange);
				el.addEventListener('keydown', calOnKeydown);
			});
			function calOnLanguageChange() {
				if (!state.destroyed) repaint();
			}
			document.addEventListener('prism:languagechange',
				calOnLanguageChange);
			function setWeatherTheme(theme) {
				if (CAL_WEATHER_THEMES.indexOf(theme) < 0) return;
				if (state.weatherTheme === theme) {
					calApplyThemeAttrs();
					return;
				}
				state.weatherTheme = theme;
				calApplyThemeAttrs();
			}
			/* initial state: today in Beijing time, smart year */
			var calNow = almNowUtc8();
			state.selectedYmd = { y: calNow.y, m: calNow.m, d: calNow.d };
			state.year = holPickYear(state.selectedYmd);
			repaint();
			return {
				almanacEl: almanacCard.el,
				holidayEl: holidayCard.el,
				setWeatherTheme: setWeatherTheme,
				repaint: repaint,
				getDayStatus: holDayStatus,
				setDate: calJumpToDate,
				destroy: function () {
					state.destroyed = true;
					document.removeEventListener(
						'prism:languagechange', calOnLanguageChange);
					[almanacCard.el, holidayCard.el].forEach(
						function (el) {
							el.removeEventListener('click', calOnClick);
							el.removeEventListener('change', calOnChange);
							el.removeEventListener('keydown', calOnKeydown);
						});
				}
			};
		}
		function buildAlmanacCard() {
			if (!calModulesShared)
				calModulesShared = buildCalendarModules();
			return calModulesShared.almanacEl;
		}
		function buildHolidayCard() {
			if (!calModulesShared)
				calModulesShared = buildCalendarModules();
			return calModulesShared.holidayEl;
		}

		var calendarModules = buildCalendarModules();
		root.appendChild(calendarModules.almanacEl);
		root.appendChild(calendarModules.holidayEl);
		/* in-place language switch: repaint the weather card from
		 * the cached raw data (labels are computed at paint time);
		 * other modules rebuild on the next poll via sigChanged */
		document.addEventListener('prism:languagechange', function () {
			if (!state.destroyed) paintWeather();
		});

		function weatherSolar(data, scenic) {
			function toMin(hhmm) {
				var p = String(hhmm || '06:30').split(':');
				return (+p[0] || 0) * 60 + (+p[1] || 0);
			}
			var rise = toMin(data.sunrise), set = toMin(data.sunset);
			var now = new Date();
			var cur = now.getHours() * 60 + now.getMinutes();
			if (data.tz) {
				try {
					var parts = new Intl.DateTimeFormat('en-GB', {
						timeZone: data.tz, hour: '2-digit', minute: '2-digit',
						hour12: false
					}).format(now).split(':');
					cur = (+parts[0]) * 60 + (+parts[1]);
				} catch (e) { /* local time stands */ }
			}
			var total = Math.max(1, set - rise);
			var tt = clamp((cur - rise) / total, 0.06, 0.94);
			/* Arc geometry: 320x54 viewBox matching the column aspect
			 * (the old 240x46 box was letterboxed by preserveAspectRatio
			 * "meet", shrinking the arc to a flat sliver), baseline y=46,
			 * control y=-20 so the apex rises ~33 units clear of the
			 * horizon line instead of hugging it. */
			var x = (1 - tt) * (1 - tt) * 18 + 2 * (1 - tt) * tt * 160 + tt * tt * 302;
			var y = (1 - tt) * (1 - tt) * 46 + 2 * (1 - tt) * tt * -20 + tt * tt * 46;
			var dayLength = t('%d h %d min', Math.floor(total / 60), total % 60);
			var mid;
			if (cur >= rise && cur <= set)
				mid = t('%dh %dm of daylight left',
					Math.floor((set - cur) / 60), (set - cur) % 60);
			else if (cur < rise)
				mid = t('Sunrise in %dh %dm',
					Math.floor((rise - cur) / 60), (rise - cur) % 60);
			else mid = t('After sunset · %s of daylight', dayLength);
			var svg = svgEl('svg', { class: 'pd-solar-svg', viewBox: '0 0 320 54',
				preserveAspectRatio: 'none',
				'aria-label': t('Sunrise') + ' / ' + t('Sunset') });
			var pct = Math.round(tt * 100);
			/* Build with DOM nodes and solid strokes, no innerHTML and no
			 * gradient url(#id) paint: this svg is created twice (card +
			 * drawer) and re-created on every weather repaint, and a
			 * duplicate/removed gradient id makes some browsers drop the
			 * arc stroke entirely, leaving only the horizon line. The
			 * elapsed part is an orange dash over a grey track instead. */
			var arc = 'M 18 46 Q 160 -20 302 46';
			var arcActive = scenic ? '#fde047' : '#f97316';
			svg.append(
				svgEl('line', { x1: 10, y1: 46, x2: 310, y2: 46,
					stroke: scenic ? 'rgba(255,255,255,0.35)'
						: 'var(--cb-border-strong)',
					'stroke-dasharray': '3 3', 'stroke-width': 1 }),
				svgEl('path', { d: arc, fill: 'none',
					stroke: scenic ? 'rgba(255,255,255,0.32)'
						: 'rgba(148,163,184,0.45)', 'stroke-width': 2.5,
					'stroke-linecap': 'round' }),
				svgEl('path', { d: arc, fill: 'none', stroke: arcActive,
					'stroke-width': 3, 'stroke-linecap': 'round',
					pathLength: 100, 'stroke-dasharray': pct + ' 100' }),
				svgEl('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 10,
					fill: 'rgba(245,158,11,0.18)' }),
				svgEl('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 5.5,
					fill: arcActive, stroke: '#ffffff', 'stroke-width': 2 }));
			return { svg: svg, mid: mid, dayLength: dayLength };
		}

		/* Chinese lunar date for the 5-day cards, via Intl chinese
		 * calendar; empty when unsupported. Chinese UI keeps the
		 * traditional name (冬月初八); other languages get the
		 * compact numeric form (Lunar 11/8, Leap 6/1 for a leap
		 * month) instead of untranslated Chinese. Computed at
		 * paint time, so the languagechange repaint relabels it. */
		function weatherLunar(dateObj) {
			try {
				var parts = new Intl.DateTimeFormat('zh-Hans-u-ca-chinese',
					{ month: 'long', day: 'numeric' }).formatToParts(dateObj);
				var monthPart = '', dayPart = '';
				parts.forEach(function (part) {
					if (part.type === 'month') monthPart = part.value;
					if (part.type === 'day') dayPart = part.value;
				});
				var monthMap = { '1': '正月', '一月': '正月', '2': '二月',
					'3': '三月', '4': '四月', '5': '五月', '6': '六月',
					'7': '七月', '8': '八月', '9': '九月', '10': '十月',
					'11': '冬月', '十一月': '冬月', '12': '腊月',
					'十二月': '腊月' };
				var monthNums = { '1': 1, '一月': 1, '2': 2, '二月': 2,
					'3': 3, '三月': 3, '4': 4, '四月': 4, '5': 5, '五月': 5,
					'6': 6, '六月': 6, '7': 7, '七月': 7, '8': 8, '八月': 8,
					'9': 9, '九月': 9, '10': 10, '十月': 10, '11': 11,
					'十一月': 11, '12': 12, '十二月': 12 };
				var leap = monthPart.indexOf('闰') === 0;
				var basePart = leap ? monthPart.slice(1) : monthPart;
				var mStr = (leap ? '闰' : '') + (monthMap[basePart] || basePart);
				var cnDays = ['', '初一', '初二', '初三', '初四', '初五',
					'初六', '初七', '初八', '初九', '初十', '十一', '十二',
					'十三', '十四', '十五', '十六', '十七', '十八', '十九',
					'二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六',
					'廿七', '廿八', '廿九', '三十'];
				var dayNum = parseInt(dayPart, 10);
				var dStr = cnDays[dayNum] || dayPart;
				var lang = (window.Carbon && window.Carbon.lang) || '';
				if (lang && lang.indexOf('zh') !== 0) {
					var monthNum = monthNums[basePart];
					if (!monthNum || !dayNum)
						return { label: '', first: false };
					return { label: (leap ? 'Leap ' : 'Lunar ') +
						monthNum + '/' + dayNum, first: dayNum === 1 };
				}
				return { label: mStr + dStr, first: dStr === '初一' };
			} catch (e) { return { label: '', first: false }; }
		}

		function paintWeatherForecast(data) {
			var box = h('div', { class: 'pd-weather-forecast' });
			if (weather.tab === 'hourly') {
				var hourly = arr(data.hourly).slice(0, 6);
				var temps = hourly.map(function (it) {
					return weather.unit === 'F'
						? Math.round(it.tempC * 9 / 5 + 32) : Math.round(it.tempC);
				});
				var minT = Math.min.apply(null, temps.concat([0]));
				var maxT = Math.max.apply(null, temps.concat([0]));
				if (hourly.length) {
					minT = Math.min.apply(null, temps);
					maxT = Math.max.apply(null, temps);
				}
				var spanT = Math.max(1, maxT - minT), n = Math.max(1, hourly.length);
				var coords = temps.map(function (v, i) {
					return { x: ((i + 0.5) / n) * 600,
						y: 24 - ((v - minT) / spanT) * 14 };
				});
				var trend = null;
				if (coords.length > 1) {
					trend = h('div', { class: 'pd-hourly-trend',
						'aria-hidden': 'true' });
					var pathD = 'M ' + coords[0].x.toFixed(1) + ' ' + coords[0].y.toFixed(1);
					for (var i = 0; i < coords.length - 1; i++) {
						var cx = ((coords[i].x + coords[i + 1].x) / 2).toFixed(1);
						pathD += ' C ' + cx + ' ' + coords[i].y.toFixed(1) + ', ' + cx +
							' ' + coords[i + 1].y.toFixed(1) + ', ' +
							coords[i + 1].x.toFixed(1) + ' ' + coords[i + 1].y.toFixed(1);
					}
					var areaD = pathD + ' L ' + coords[coords.length - 1].x.toFixed(1) +
						' 34 L ' + coords[0].x.toFixed(1) + ' 34 Z';
					var trendSvg = svgEl('svg', { class: 'pd-hourly-trend-svg',
						viewBox: '0 0 600 34', preserveAspectRatio: 'none',
						'aria-hidden': 'true' });
					/* Build with DOM nodes, never innerHTML with fixed
					 * gradient ids: the weather card repaints (tab /
					 * unit / refresh / drawer), and a duplicate or removed
					 * fixed hourly gradient id makes some browsers drop
					 * the url(#id) stroke/fill entirely — the same pitfall
					 * that hid the sunrise arc. Gradient ids get a
					 * per-instance counter suffix, and the dot ring uses
					 * style stroke var() (var() in a presentation
					 * attribute is invalid in some browsers). */
					var gradSeq = ++weatherGradSeq;
					var lineGradId = 'pdHourlyLine-' + gradSeq;
					var areaGradId = 'pdHourlyArea-' + gradSeq;
					function hourlyGradient(id, x2, y2, stops) {
						var grad = svgEl('linearGradient',
							{ id: id, x1: 0, y1: 0, x2: x2, y2: y2 });
						stops.forEach(function (s) {
							grad.appendChild(svgEl('stop',
								{ offset: s[0], 'stop-color': s[1] }));
						});
						return grad;
					}
					var trendDefs = svgEl('defs');
					trendDefs.append(
						hourlyGradient(lineGradId, 1, 0, [
							['0%', '#38bdf8'], ['50%', '#f59e0b'],
							['100%', '#60a5fa'] ]),
						hourlyGradient(areaGradId, 0, 1, [
							['0%', 'rgba(245,158,11,0.22)'],
							['100%', 'rgba(245,158,11,0)'] ]));
					trendSvg.appendChild(trendDefs);
					trendSvg.appendChild(svgEl('path',
						{ d: areaD, fill: 'url(#' + areaGradId + ')' }));
					trendSvg.appendChild(svgEl('path', { d: pathD, fill: 'none',
						stroke: 'url(#' + lineGradId + ')',
						'stroke-width': 2.4, 'stroke-linecap': 'round',
						'vector-effect': 'non-scaling-stroke' }));
					trend.appendChild(trendSvg);
					/* HTML dots stay perfectly round at any width;
					 * left calc matches the hour-card centres
					 * (6 columns, 8px gaps) exactly. */
					coords.forEach(function (pt, idx) {
						trend.appendChild(h('span', {
							class: 'pd-hourly-dot' +
								(idx === 0 ? ' is-now' : ''),
							style: 'left:calc((100% - 40px) * ' +
								((2 * idx + 1) / 12).toFixed(6) +
								' + ' + (8 * idx) + 'px);top:' +
								pt.y.toFixed(1) + 'px'
						}));
					});
				}
				var grid = h('div', { class: 'pd-weather-hourly' },
					hourly.map(function (it, idx) {
						var pill = (it.pop || 0) >= 10
							? h('span', { class: 'pd-hour-pill is-rain',
								text: '\uD83D\uDCA7 ' + Math.round(it.pop) + '%' })
							: h('span', { class: 'pd-hour-pill is-wind',
								text: '\uD83C\uDF43 ' + t('Force %d', it.windForce || 0) });
						return h('div', {
							class: 'pd-weather-hour-item' + (idx === 0 ? ' is-now' : '')
						}, [
							h('div', { class: 'pd-hour-head' }, [
								h('span', { class: 'pd-weather-hour-time',
									text: idx === 0 ? t('Now') : it.time }),
								h('span', { class: 'pd-hour-period',
									text: idx === 0 ? t('Live') : weatherPeriod(it.time) })
							]),
							h('div', { class: 'pd-hour-mid' }, [
								weatherIconSvg(it.icon),
								h('span', { class: 'pd-hour-cond',
									text: weatherCond(it.icon) })
							]),
							h('div', { class: 'pd-hour-temp-zone' }, [
								h('span', { class: 'pd-weather-hour-temp',
									text: weatherTemp(it.tempC) + '°' }),
								h('span', { class: 'pd-hour-feels',
									text: t('Feels %d°',
										+weatherTemp(it.feelsC != null ? it.feelsC : it.tempC)) })
							]),
							pill
						]);
					}));
				box.appendChild(h('div', { class: 'pd-weather-hourly-wrap' },
					[trend, grid]));
			} else {
				var daily = arr(data.daily).slice(0, 5);
				var lows = daily.map(function (d) { return d.lowC; });
				var highs = daily.map(function (d) { return d.highC; });
				var minB = daily.length ? Math.min.apply(null, lows) : 0;
				var maxB = daily.length ? Math.max.apply(null, highs) : 1;
				var span = Math.max(1, maxB - minB);
				box.appendChild(h('div', { class: 'pd-weather-daily' },
					daily.map(function (d, idx) {
						var left = ((d.lowC - minB) / span) * 100;
						var width = Math.max(18, ((d.highC - d.lowC) / span) * 100);
						var itemDate = d.dateStr
							? new Date(d.dateStr + 'T12:00:00')
							: new Date(Date.now() + idx * 86400000);
						var lunar = weatherLunar(itemDate);
						return h('div', {
							class: 'pd-weather-day-card' + (idx === 0 ? ' is-today' : '')
						}, [
							h('div', { class: 'pd-weather-day-head' }, [
								h('span', { class: 'pd-weather-day-name',
									text: idx === 0 ? t('Today') : weatherWeekday(d.dateStr) }),
								h('span', { class: 'pd-weather-day-date', text: d.date || '' }),
								lunar.label ? h('span', {
									class: 'pd-weather-day-lunar' +
										(lunar.first ? ' is-lunar-first' : ''),
									text: lunar.label }) : null
							]),
							h('div', { class: 'pd-weather-day-mid' }, [
								weatherIconSvg(d.icon),
								h('span', { class: 'pd-weather-day-cond',
									text: weatherCond(d.icon) })
							]),
							h('div', { class: 'pd-weather-day-foot' }, [
								h('div', { class: 'pd-weather-bar-track' }, [
									h('span', { class: 'pd-weather-bar-fill',
										style: 'left:' + left.toFixed(1) + '%;width:' +
											width.toFixed(1) + '%' })
								]),
								h('div', { class: 'pd-weather-day-temps' }, [
									h('span', { class: 'pd-weather-day-high',
										text: weatherTemp(d.highC) + '°' }),
									h('span', { class: 'pd-weather-day-sep', text: '/' }),
									h('span', { class: 'pd-weather-day-low',
										text: weatherTemp(d.lowC) + '°' })
								])
							])
						]);
					})));
			}
			return box;
		}

		function paintWeather() {
			Object.keys(weatherTabBtns).forEach(function (k) {
				weatherTabBtns[k].classList.toggle('pd-tab-active', k === weather.tab);
				weatherTabBtns[k].setAttribute('aria-selected',
					k === weather.tab ? 'true' : 'false');
			});
			Object.keys(weatherUnitBtns).forEach(function (k) {
				weatherUnitBtns[k].classList.toggle('pd-tab-active', k === weather.unit);
				weatherUnitBtns[k].setAttribute('aria-selected',
					k === weather.unit ? 'true' : 'false');
			});
			weatherRefreshBtn.classList.toggle('is-spinning', weather.loading);
			setBadge(weatherBadge,
				weather.mode === 'auto' ? t('Located by IP')
					: weather.mode === 'manual' ? t('Manual city')
					: t('Default city'),
				weather.mode === 'manual' ? 'info' : 'ok');
			var data = weather.data;
			if (!data) {
				setChildren(weatherBody, h('div', { class: 'pd-weather-empty' }, [
					emptyState(weather.loading ? t('Loading weather…')
						: t('Weather unavailable'),
						weather.loading ? weather.label
							: t('Could not load weather. Check internet access and try again.'))
				]));
				return;
			}
			var scenic = ['sunny', 'partly-cloudy', 'cloudy', 'fog',
				'snow', 'night'].indexOf(data.icon) >= 0;
			var solar = weatherSolar(data, scenic);
			/* Persistent now-card, updated in place: rebuilding it (or
			 * moving the fx node into a fade wrapper) re-inserts nodes,
			 * which restarts every CSS animation phase — the visible
			 * flash/jump on scene switches. Outgoing fx stays put and
			 * fades out over an old-gradient layer; incoming fx fades in
			 * underneath. Nothing animated is ever moved. */
			if (!weatherNowCache) {
				var locLabel = h('span', {});
				var locBtn = h('button', {
					class: 'pd-weather-now-loc', type: 'button',
					title: t('Switch city or location mode')
				}, [icon('pin'), locLabel,
					h('span', { class: 'pd-weather-loc-caret', text: '▾' })]);
				locBtn.addEventListener('click', function () {
					openDrawer('weather', 'weather');
				});
				weatherNowCache = {
					locLabel: locLabel,
					temp: h('span', { class: 'pd-weather-temp' }),
					unit: h('span', { class: 'pd-weather-unit' }),
					cond: h('div', { class: 'pd-weather-cond' }),
					range: h('div', { class: 'pd-weather-range' }),
					sunrise: h('span', { class: 'pd-solar-val' }),
					sunset: h('span', { class: 'pd-solar-val' }),
					solarMid: h('span', { class: 'pd-solar-mid' }),
					solarSvg: null, fx: null, theme: null
				};
				weatherNowCache.solarBox = h('div',
					{ class: 'pd-weather-solar' }, [
						h('div', { class: 'pd-solar-times' }, [
							h('span', { class: 'pd-solar-item' }, [
								icon('sunrise'), t('Sunrise'),
								weatherNowCache.sunrise]),
							weatherNowCache.solarMid,
							h('span', { class: 'pd-solar-item' }, [
								t('Sunset'), weatherNowCache.sunset,
								icon('sunset')])
						])
					]);
				weatherNowCache.box = h('div',
					{ class: 'pd-weather-now' }, [
						h('div', {}, [
							h('div', { class: 'pd-weather-now-top' }, [
								h('div', { class: 'pd-weather-now-main' }, [
								locBtn,
								h('div', { class: 'pd-weather-temp-wrap' },
									[weatherNowCache.temp, weatherNowCache.unit])
							])
						]),
						weatherNowCache.cond, weatherNowCache.range
					]),
					weatherNowCache.solarBox
				]);
			}
			var nowCache = weatherNowCache;
			var nowBox = nowCache.box;
			if (nowCache.theme !== data.icon) {
				var newFx = weatherFx(data.icon);
				if (nowCache.fx && nowBox.contains(nowCache.fx)) {
					var oldFx = nowCache.fx;
					var fadeBg = h('div', {
						class: 'pd-weather-scene-fade',
						'data-weather-theme': nowCache.theme,
						'aria-hidden': 'true' });
					newFx.classList.add('pd-weather-fx-in');
					oldFx.classList.add('pd-weather-fx-out');
					nowBox.insertBefore(newFx, nowBox.firstChild);
					nowBox.insertBefore(fadeBg, oldFx);
					setTimeout(function () {
						if (fadeBg.parentNode)
							fadeBg.parentNode.removeChild(fadeBg);
						if (oldFx.parentNode)
							oldFx.parentNode.removeChild(oldFx);
						newFx.classList.remove('pd-weather-fx-in');
					}, 1000);
				} else {
					nowBox.insertBefore(newFx, nowBox.firstChild);
				}
				nowCache.fx = newFx;
				nowCache.theme = data.icon;
				weatherFxNode = newFx;
				weatherFxTheme = data.icon;
			}
			nowBox.setAttribute('data-weather-theme', data.icon);
			weatherBody.setAttribute('data-weather-theme', data.icon);
			calendarModules.setWeatherTheme(data.icon);
			nowCache.locLabel.textContent = weatherLabelText(data.label);
			nowCache.temp.textContent = weatherTemp(data.tempC);
			nowCache.unit.textContent = '°' + weather.unit;
			nowCache.cond.textContent = weatherCond(data.icon) + ' · ' +
				t('Feels like %d°', +weatherTemp(data.feelsC));
			nowCache.range.textContent = t('High %d° · Low %d°',
				+weatherTemp(data.highC), +weatherTemp(data.lowC)) +
				' · ' + (weather.live ? t('Open-Meteo live')
					: t('Simulated preview data'));
			nowCache.sunrise.textContent = data.sunrise;
			nowCache.sunset.textContent = data.sunset;
			nowCache.solarMid.textContent = solar.mid;
			if (nowCache.solarSvg)
				nowCache.solarBox.replaceChild(solar.svg, nowCache.solarSvg);
			else
				nowCache.solarBox.insertBefore(solar.svg,
					nowCache.solarBox.firstChild);
			nowCache.solarSvg = solar.svg;
			var aqiColor = data.aqi == null ? 'rgba(255,255,255,.75)'
				: data.aqi <= 50 ? '#4ade80'
				: data.aqi <= 100 ? '#fde047' : '#fca5a5';
			function statFx(kind) {
				var fx = h('div', { class: 'pd-stat-fx', 'aria-hidden': 'true' });
				if (kind === 'aqi') {
					var sweep = data.aqi == null ? 'rgba(255,255,255,0.22)'
						: data.aqi <= 50 ? 'rgba(74,222,128,0.34)'
						: data.aqi <= 100 ? 'rgba(253,224,71,0.34)'
						: 'rgba(252,165,165,0.36)';
					var stroke = data.aqi == null ? 'rgba(255,255,255,0.38)'
						: data.aqi <= 50 ? 'rgba(255,255,255,0.38)'
						: data.aqi <= 100 ? 'rgba(255,255,255,0.38)'
						: 'rgba(255,255,255,0.38)';
					var radar = svgEl('svg', { class: 'pd-stat-radar',
						viewBox: '0 0 92 92', fill: 'none' });
					radar.append(
						svgEl('circle', { cx: 46, cy: 46, r: 14,
							stroke: stroke, 'stroke-width': 1 }),
						svgEl('circle', { cx: 46, cy: 46, r: 27,
							stroke: stroke, 'stroke-width': 1,
							'stroke-dasharray': '3 3' }),
						svgEl('circle', { cx: 46, cy: 46, r: 40,
							stroke: stroke, 'stroke-width': 1 }),
						svgEl('line', { x1: 46, y1: 4, x2: 46, y2: 88,
							stroke: stroke, 'stroke-width': 0.8 }),
						svgEl('line', { x1: 4, y1: 46, x2: 88, y2: 46,
							stroke: stroke, 'stroke-width': 0.8 }));
					var sweepG = svgEl('g', { class: 'pd-stat-radar-sweep' });
					sweepG.append(
						svgEl('path', { d: 'M46 46 L46 6 A40 40 0 0 1 81 26 Z',
							fill: sweep }),
						svgEl('line', { x1: 46, y1: 46, x2: 46, y2: 6,
							stroke: aqiColor, 'stroke-width': 1.4,
							'stroke-opacity': 0.65 }));
					radar.appendChild(sweepG);
					fx.appendChild(radar);
				} else if (kind === 'humidity') {
					[['right:26px;bottom:22px;width:5px;height:5px', null],
						['right:48px;bottom:18px;width:4px;height:4px;animation-delay:-1.1s', null],
						['right:66px;bottom:24px;width:5.5px;height:5.5px;animation-delay:-2.1s', null]]
						.forEach(function (d) {
							fx.appendChild(h('span',
								{ class: 'pd-stat-drop', style: d[0] }));
						});
					var cloudSvg = svgEl('svg', { class: 'pd-stat-cloud',
						viewBox: '0 0 120 76', fill: 'none' });
					cloudSvg.appendChild(svgEl('path', {
						d: 'M24 66 H96 A15 15 0 0 0 90 38 A22 22 0 0 0 48 33 A15 15 0 0 0 24 42 A13 13 0 0 0 24 66 Z',
						fill: 'rgba(255,255,255,0.24)' }));
					fx.appendChild(cloudSvg);
				} else if (kind === 'wind') {
					var windSvg = svgEl('svg', { class: 'pd-stat-wind-svg',
						viewBox: '0 0 132 64', fill: 'none' });
					[['pd-wind-line', 'M12 24 Q 46 14, 78 24 T 126 20',
							'rgba(255,255,255,0.5)', 2, null],
						['pd-wind-line is-slow', 'M24 38 Q 58 28, 88 38 T 128 34',
							'rgba(255,255,255,0.38)', 1.8, null],
						['pd-wind-line', 'M36 50 Q 68 42, 98 50 T 126 48',
							'rgba(255,255,255,0.3)', 1.6, 'animation-delay:-0.8s']]
						.forEach(function (line) {
							windSvg.appendChild(svgEl('path', {
								class: line[0], d: line[1], stroke: line[2],
								'stroke-width': line[3], 'stroke-linecap': 'round',
								style: line[4] }));
						});
					fx.appendChild(windSvg);
				} else if (kind === 'uv') {
					fx.append(h('div', { class: 'pd-stat-uv-glow' }),
						h('div', { class: 'pd-stat-uv-orb' }));
				}
				return fx;
			}
			function stat(kind, label, tag, value, sub, color) {
				return h('div', { class: 'pd-weather-stat' }, [
					statFx(kind),
					h('div', { class: 'pd-weather-stat-head' }, [
						h('span', { text: label }), h('span', { text: tag })
					]),
					h('div', { class: 'pd-weather-stat-val', title: value,
						style: color ? 'color:' + color : null, text: value }),
					h('div', { class: 'pd-weather-stat-sub', text: sub })
				]);
			}
			var metrics = h('div', { class: 'pd-weather-metrics' }, [
				stat('aqi', t('Air quality'), 'AQI',
					data.aqi == null ? '—' : data.aqi + ' · ' + weatherAqiLabel(data.aqi),
					data.pm25 == null ? t('No data')
						: 'PM2.5 ' + data.pm25 + ' μg/m³'),
				stat('humidity', t('Humidity'), 'RH',
					data.humidity == null ? '—' : data.humidity + '%',
					t('Dew point %d°', +weatherTemp(data.dewC))),
				stat('wind', t('Wind'), 'WIND', data.windKmh == null ? (data.wind || '—') : weatherWindText(data.windKmh, data.windDeg),
					data.gust == null ? '' : t('Gusts %d km/h', data.gust)),
				stat('uv', t('UV index'), 'UV / VIS',
					data.uv == null ? '—' : t('UV %d %s', data.uv, weatherUvLabel(data.uv)),
					data.visibility == null ? ''
						: t('Visibility %d km', data.visibility))
			]);
			var metricsKey = JSON.stringify([(window.Carbon && window.Carbon.lang) || '',
				weather.unit, data.aqi, data.pm25, data.humidity, data.dewC,
				data.windKmh, data.windDeg, data.gust, data.uv, data.visibility]);
			if (weatherMetricsCache.key !== metricsKey) {
				weatherMetricsCache = { key: metricsKey, node: metrics };
			}
			var forecastKey = JSON.stringify([(window.Carbon && window.Carbon.lang) || '',
				weather.tab, weather.unit, data.hourly, data.daily]);
			if (weatherForecastCache.key !== forecastKey) {
				weatherForecastCache = { key: forecastKey,
					node: paintWeatherForecast(data) };
			}
			[nowBox, weatherMetricsCache.node,
				weatherForecastCache.node].forEach(function (node, i) {
				if (weatherBody.children[i] !== node)
					weatherBody.insertBefore(node,
						weatherBody.children[i] || null);
			});
			while (weatherBody.children.length > 3)
				weatherBody.removeChild(weatherBody.lastChild);
			if (state.drawer && state.drawer.kind === 'weather') paintDrawer();
		}

		/* Labels computed at paint time from raw values, never
		 * cached translated in the data object: an in-place
		 * language switch must repaint them without a refetch. */
		function weatherAqiLabel(aqi) {
			return aqi <= 50 ? t('Good') : aqi <= 100 ? t('Fair')
				: aqi <= 150 ? t('Unhealthy') : t('Poor');
		}
		function weatherUvLabel(uv) {
			return uv <= 2 ? t('Weak') : uv <= 5 ? t('Moderate')
				: uv <= 7 ? t('Strong') : t('Very strong');
		}
		function weatherWeekday(dateStr) {
			var week = [t('Sun'), t('Mon'), t('Tue'), t('Wed'),
				t('Thu'), t('Fri'), t('Sat')];
			var d = new Date(String(dateStr || '') + 'T12:00:00');
			return isNaN(d.getTime()) ? '' : week[d.getDay()];
		}
		function weatherPeriod(hhmm) {
			var hr = parseInt(String(hhmm || '12:00').split(':')[0], 10);
			if (hr < 6) return t('Early morning');
			if (hr < 11) return t('Morning');
			if (hr < 14) return t('Midday');
			if (hr < 17) return t('Afternoon');
			if (hr < 19) return t('Evening');
			if (hr < 23) return t('Night');
			return t('Late night');
		}
		function weatherDecode(code, isDay) {
			code = num(code);
			if (code === 0) return isDay ? 'sunny' : 'night';
			if (code === 1 || code === 2) return isDay ? 'partly-cloudy' : 'night';
			if (code === 3) return 'cloudy';
			if (code === 45 || code === 48) return 'fog';
			if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
			if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
			if (code >= 95) return 'thunder';
			return isDay ? 'partly-cloudy' : 'night';
		}
		function weatherForce(kmh) {
			var ms = (num(kmh) || 0) / 3.6;
			return ms < 0.3 ? 0 : ms < 1.6 ? 1 : ms < 3.4 ? 2 : ms < 5.5 ? 3
				: ms < 8 ? 4 : ms < 10.8 ? 5 : ms < 13.9 ? 6 : 7;
		}
		function weatherWindText(kmh, deg) {
			/* Compass abbreviations in English ("SE · force 3"): the
			 * full "Southeast wind · force 3" wraps to two lines in
			 * the narrow metric tile and stretches the whole weather
			 * card taller than in Chinese. Translations keep their
			 * full local names (东南风 etc.), which fit on one line. */
			var dirs = [t('N'), t('NE'), t('E'), t('SE'),
				t('S'), t('SW'), t('W'), t('NW')];
			var dir = dirs[Math.round((((num(deg) || 0) % 360) + 360) % 360 / 45) % 8];
			return t('%s · force %d', dir, weatherForce(kmh));
		}
		function normalizeWeather(w, a, label, tz) {
			if (!obj(w) || !obj(w.current)) return null;
			var cur = w.current;
			var daily = obj(w.daily) || {}, hourly = obj(w.hourly) || {};
			var sunrise = String(arr(daily.sunrise)[0] || 'T06:30').split('T')[1] || '06:30';
			var sunset = String(arr(daily.sunset)[0] || 'T17:30').split('T')[1] || '17:30';
			var aqi = null, pm25 = null;
			if (obj(a) && obj(a.current)) {
				aqi = num(a.current.us_aqi);
				pm25 = num(a.current.pm2_5);
			}
			var nowPrefix = String(cur.time || '').slice(0, 13);
			var start = arr(hourly.time).findIndex(function (v) {
				return String(v).indexOf(nowPrefix) === 0;
			});
			if (start < 0) start = 0;
			var hours = [];
			for (var i = 0; i < 6; i++) {
				var idx = start + i * 2;
				var ts = arr(hourly.time)[idx];
				if (!ts) break;
				var hhmm = String(ts).split('T')[1].slice(0, 5);
				hours.push({
					time: hhmm, period: weatherPeriod(hhmm),
					icon: weatherDecode(arr(hourly.weather_code)[idx],
						arr(hourly.is_day)[idx] == null ? 1 : arr(hourly.is_day)[idx]),
					pop: Math.round(num(arr(hourly.precipitation_probability)[idx]) || 0),
					windForce: weatherForce(arr(hourly.wind_speed_10m)[idx]),
					tempC: Math.round(num(arr(hourly.temperature_2m)[idx]) || 0),
					feelsC: Math.round(num(arr(hourly.apparent_temperature)[idx]) || 0)
				});
			}
			var week = [t('Sun'), t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat')];
			var days = arr(daily.time).slice(0, 5).map(function (dStr, idx) {
				var dObj = new Date(dStr + 'T12:00:00');
				return {
					day: week[dObj.getDay()],
					date: String(dStr).slice(5).replace('-', '/'), dateStr: dStr,
					icon: weatherDecode(arr(daily.weather_code)[idx], 1),
					lowC: Math.round(num(arr(daily.temperature_2m_min)[idx]) || 0),
					highC: Math.round(num(arr(daily.temperature_2m_max)[idx]) || 0)
				};
			});
			var uv = Math.round(num(arr(daily.uv_index_max)[0]) || 0);
			return {
				label: label, tz: str(w.timezone) || tz,
				tempC: Math.round(num(cur.temperature_2m) || 0),
				feelsC: Math.round(num(cur.apparent_temperature) || 0),
				highC: Math.round(num(arr(daily.temperature_2m_max)[0]) || 0),
				lowC: Math.round(num(arr(daily.temperature_2m_min)[0]) || 0),
				icon: weatherDecode(cur.weather_code, cur.is_day),
				aqi: aqi == null ? null : Math.round(aqi),
				pm25: pm25 == null ? null : Math.round(pm25),
				humidity: Math.round(num(cur.relative_humidity_2m) || 0),
				dewC: Math.round(num(cur.dew_point_2m) || 0),
				/* raw wind: the label is computed at paint time so
				   a language switch repaints it without a refetch */
				windKmh: num(cur.wind_speed_10m), windDeg: num(cur.wind_direction_10m),
				gust: Math.round(num(cur.wind_gusts_10m) || 0),
				uv: uv,
				visibility: Math.max(1, Math.round((num(cur.visibility) || 0) / 1000)),
				sunrise: sunrise.slice(0, 5), sunset: sunset.slice(0, 5),
				hourly: hours, daily: days
			};
		}
		function weatherFetchJson(url, ms) {
			var fetchFn = typeof opts.weatherFetch === 'function'
				? opts.weatherFetch
				: (typeof window.fetch === 'function' ? window.fetch.bind(window) : null);
			if (!fetchFn) return Promise.reject(new Error('no fetch'));
			var controller = typeof AbortController !== 'undefined'
				? new AbortController() : null;
			var timer = controller
				? setTimeout(function () { controller.abort(); }, ms || 6000) : null;
			return Promise.resolve(fetchFn(url,
				controller ? { signal: controller.signal } : undefined))
				.then(function (r) {
					if (timer) clearTimeout(timer);
					if (!r || !r.ok) throw new Error('http ' + (r && r.status));
					return r.json();
				}, function (e) {
					if (timer) clearTimeout(timer);
					throw e;
				});
		}
		function loadWeather(notify) {
			if (state.destroyed) return Promise.resolve();
			var seq = ++weather.seq;
			weather.loading = true;
			paintWeather();
			if (weather.mock) {
				weather.data = weather.mock;
				weather.live = false;
				weather.loading = false;
				weather.error = false;
				paintWeather();
				if (notify) toast(t('Simulated preview data'), 'ok');
				return Promise.resolve();
			}
			var lat = weather.lat, lon = weather.lon, label = weather.label;
			var wUrl = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat +
				'&longitude=' + lon +
				'&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,dew_point_2m,visibility' +
				'&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,is_day' +
				'&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max' +
				'&timezone=auto&forecast_days=5';
			var aUrl = 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' +
				lat + '&longitude=' + lon + '&current=pm2_5,us_aqi&timezone=auto';
			return Promise.all([
				weatherFetchJson(wUrl, 6000),
				weatherFetchJson(aUrl, 6000).catch(function () { return null; })
			]).then(function (r) {
				if (state.destroyed || seq !== weather.seq) return;
				var data = normalizeWeather(r[0], r[1], label, weather.tz);
				weather.loading = false;
				if (!data) throw new Error('bad weather payload');
				weather.data = data;
				weather.live = true;
				weather.error = false;
				weather.tz = data.tz;
				paintWeather();
				if (notify)
					toast(t('Weather updated: %s %d°', label,
						+weatherTemp(data.tempC)), 'ok');
			}).catch(function () {
				if (state.destroyed || seq !== weather.seq) return;
				weather.loading = false;
				weather.error = true;
				/* keep the last good reading on screen, say it failed */
				paintWeather();
				if (notify || !weather.data)
					toast(t('Could not load weather. Check internet access and try again.'),
						'error');
			});
		}
		function setWeatherCity(mode, key, label, lat, lon, tz, notify) {
			weather.mode = mode;
			weather.cityKey = key;
			weather.label = label;
			weather.lat = lat; weather.lon = lon; weather.tz = tz || weather.tz;
			saveWeatherPrefs();
			return loadWeather(notify);
		}
		function weatherGeocode(query) {
			return weatherFetchJson(
				'https://geocoding-api.open-meteo.com/v1/search?name=' +
				encodeURIComponent(query) + '&count=1&language=zh&format=json', 6000)
				.then(function (r) {
					var hit = r && arr(r.results)[0];
					if (!hit || num(hit.latitude) == null) return null;
					return { label: str(hit.name) || query,
						lat: hit.latitude, lon: hit.longitude,
						tz: str(hit.timezone) || 'Asia/Shanghai' };
				});
		}
		function locateWeatherByIp() {
			weather.loading = true;
			paintWeather();
			return weatherFetchJson('https://api.vore.top/api/IPdata', 4000)
				.then(function (r) {
					var city = r && obj(r.ipdata)
						? (str(r.ipdata.info2) || str(r.ipdata.info1)) : null;
					if (!city) throw new Error('no city');
					var keys = Object.keys(WEATHER_PRESETS);
					for (var i = 0; i < keys.length; i++) {
						var p = WEATHER_PRESETS[keys[i]];
						if (city.indexOf(p.label) >= 0 ||
							city.indexOf(weatherLabelText(p.label)) >= 0)
							return setWeatherCity('auto', keys[i], p.label,
								p.lat, p.lon, p.tz, true);
					}
					return weatherGeocode(city).then(function (hit) {
						if (!hit) throw new Error('no coords');
						return setWeatherCity('auto', 'custom', hit.label,
							hit.lat, hit.lon, hit.tz, true);
					});
				}).catch(function () {
					weather.loading = false;
					paintWeather();
					toast(t('Could not locate by IP. The previous weather location was kept.'),
						'error');
				});
		}
		paintWeather();
		loadWeather(false);
		weather.timer = setInterval(function () {
			if (!document.hidden) loadWeather(false);
		}, 30 * 60 * 1000);

		/* ----- internet ----- */
		var net = card('pd-span-12 pd-net-card', t('Internet information'));
		net.head.querySelector('.pd-card-title').prepend(icon('globe'));
		var netTiles = {
			proto: tile(t('Connection type')),
			wan4: tile(t('WAN IP')),
			gateway: tile(t('Default gateway')),
			gatewayLatency: tile(t('Gateway latency')),
			dns: tile(t('DNS servers')),
			wan6: tile('IPv4 / IPv6')
		};
		netTiles.proto.el.classList.add('pd-tile-proto');
		netTiles.gatewayLatency.el.classList.add('pd-tile-latency');
		netTiles.wan6.el.classList.add('pd-tile-ip');
		var netGrid = h('div', { class: 'pd-net-grid' },
			Object.keys(netTiles).map(function (k) { return netTiles[k].el; }));
		var netEmpty = emptyState(t('No data'), t('Interface information is unavailable.'));
		netEmpty.hidden = true;
		net.body.append(netGrid, netEmpty);
		root.appendChild(net.el);
		var copyValues = { wan4: null, gateway: null, dns: null, ip: null };
		netTiles.wan4.el.appendChild(copyButton(function () { return copyValues.wan4; }, t('WAN IP')));
		netTiles.gateway.el.appendChild(copyButton(function () { return copyValues.gateway; }, t('Default gateway')));
		netTiles.dns.el.appendChild(copyButton(function () { return copyValues.dns; }, t('DNS servers')));
		netTiles.wan6.el.appendChild(copyButton(function () { return copyValues.ip; }, 'IPv4 / IPv6'));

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

		/* Hover/focus/tap any topology node to light its associated
		 * path (WAN -> core -> branch -> group) and dim the rest.
		 * The graph is rebuilt on every paint; the selected node id
		 * survives the 2s repaint and is re-applied after each redraw. */
		function applyTopoHighlight() {
			var path = topologyHighlightPath(state.topoGraph, state.topoHighlight);
			var active = !!path.nodes.length;
			topoCanvas.classList.toggle('pd-topo-highlighting', active);
			Array.prototype.forEach.call(
				topoCanvas.querySelectorAll('[data-topo-node]'), function (el) {
					var id = el.getAttribute('data-topo-node');
					el.classList.toggle('pd-topo-related', path.nodes.indexOf(id) >= 0);
					el.classList.toggle('pd-topo-active-node', id === state.topoHighlight);
				});
			Array.prototype.forEach.call(
				topoSvg.querySelectorAll('.pd-link'), function (el) {
					el.classList.toggle('pd-topo-related',
						path.links.indexOf(el.getAttribute('data-topo-link')) >= 0);
				});
		}
		function setTopoHighlight(id) {
			if (state.topoHighlight === id) return;
			state.topoHighlight = id;
			applyTopoHighlight();
		}
		function topoNodeFromEvent(ev) {
			var el = ev.target && ev.target.closest
				? ev.target.closest('[data-topo-node]') : null;
			return el && topoCanvas.contains(el) ? el : null;
		}
		topoCanvas.addEventListener('pointerover', function (ev) {
			var el = topoNodeFromEvent(ev);
			if (el) setTopoHighlight(el.getAttribute('data-topo-node'));
		});
		topoCanvas.addEventListener('pointerleave', function () {
			setTopoHighlight(null);
		});
		topoCanvas.addEventListener('focusin', function (ev) {
			var el = topoNodeFromEvent(ev);
			if (el) setTopoHighlight(el.getAttribute('data-topo-node'));
		});
		topoCanvas.addEventListener('focusout', function (ev) {
			if (!ev.relatedTarget || !topoCanvas.contains(ev.relatedTarget))
				setTopoHighlight(null);
		});
		topoCanvas.addEventListener('click', function (ev) {
			var el = topoNodeFromEvent(ev);
			if (el) setTopoHighlight(el.getAttribute('data-topo-node'));
		});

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
			var el = h('div', { class: 'pd-ring pd-hover' }, [
				h('div', { class: 'pd-ring-wrap' }, [svg, pct]),
				h('div', { class: 'pd-ring-label', text: label }), sub
			]);
			rings[key] = { fg: fg, pct: pct, sub: sub, circ: CIRC, el: el };
			return el;
		};
		var memBar = h('div', { class: 'pd-membar' });
		var memLegend = h('div', { class: 'pd-mem-legend' });
		/* System-resources sub-items: each block switches/reorders on
		 * its own from the panel-settings drawer's second level.
		 * Consecutive rings share one .pd-rings row; the kv rows are
		 * one block each (temperature keeps its sensor rows together). */
		var RES_ITEM_KEYS = ['cpu-ring', 'mem-ring', 'disk-ring', 'mem-bar',
			'load', 'uptime', 'swap', 'connections', 'temperature'];
		var resKvBlocks = {};
		['load', 'uptime', 'swap', 'connections', 'temperature'].forEach(function (key) {
			resKvBlocks[key] = h('ul', { class: 'pd-kv pd-res-kv' });
			resKvBlocks[key].setAttribute('data-res-item', key);
		});
		var resItemEls = {
			'cpu-ring': ring('cpu', 'CPU', 'cpu'),
			'mem-ring': ring('mem', t('Memory'), 'mem'),
			'disk-ring': ring('disk', t('Storage'), 'disk'),
			'mem-bar': h('div', { class: 'pd-mem-block' }, [
				h('div', { class: 'pd-mem-head' }, [
					h('span', { text: t('Memory') }),
					(topoCaps.memTotal = h('span', { class: 'pd-card-note' }))
				]),
				memBar, memLegend
			]),
			'load': resKvBlocks.load,
			'uptime': resKvBlocks.uptime,
			'swap': resKvBlocks.swap,
			'connections': resKvBlocks.connections,
			'temperature': resKvBlocks.temperature
		};
		resources.body.classList.add('pd-resources-body');
		function resourceItems() {
			var entry = (state.moduleLayout || []).filter(function (m) {
				return m.key === 'resources';
			})[0];
			if (entry && Array.isArray(entry.items) && entry.items.length)
				return entry.items;
			return RES_ITEM_KEYS.map(function (key) { return { key: key, on: true }; });
		}
		function applyResourceLayout() {
			var units = [], ringRun = null;
			resourceItems().forEach(function (item) {
				if (!item.on || !resItemEls[item.key]) return;
				if (/-ring$/.test(item.key)) {
					if (!ringRun) {
						ringRun = h('div', { class: 'pd-rings' });
						units.push(ringRun);
					}
					ringRun.appendChild(resItemEls[item.key]);
				} else {
					ringRun = null;
					units.push(resItemEls[item.key]);
				}
			});
			units.forEach(function (el) {
				if (el.classList.contains('pd-rings'))
					el.style.gridTemplateColumns =
						'repeat(' + el.children.length + ', minmax(0, 1fr))';
			});
			if (typeof resources.body.replaceChildren === 'function')
				resources.body.replaceChildren.apply(resources.body, units);
			else {
				while (resources.body.firstChild)
					resources.body.removeChild(resources.body.firstChild);
				units.forEach(function (el) { resources.body.appendChild(el); });
			}
		}
		applyResourceLayout();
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
			placeholder: t('Search'), 'aria-label': t('Search clients')
		});
		/* one merged capsule, in order: all / wired / wireless, a
		 * divider, then online / offline. The two dimensions keep
		 * separate selections (one highlighted segment in each half)
		 * and their counts/filtering are unchanged. */
		var accessTabs = {};
		var accessGroup = h('div', { class: 'pd-client-filter-group', role: 'tablist',
			'aria-label': t('Access') });
		['all', 'wired', 'wifi'].forEach(function (key) {
			var btn = h('button', {
				class: 'pd-group-tab', type: 'button', role: 'tab',
				'aria-selected': key === state.clientAccess ? 'true' : 'false'
			});
			btn.addEventListener('click', function () {
				state.clientAccess = key;
				if (state.model) paintClients(state.model);
			});
			accessTabs[key] = btn;
			accessGroup.appendChild(btn);
		});
		var statusTabs = {};
		var statusGroup = h('div', { class: 'pd-client-filter-group', role: 'tablist',
			'aria-label': t('Clients') });
		['online', 'offline'].forEach(function (key) {
			var btn = h('button', {
				class: 'pd-group-tab', type: 'button', role: 'tab',
				'aria-selected': key === state.clientTab ? 'true' : 'false'
			});
			btn.addEventListener('click', function () {
				state.clientTab = key;
				if (state.model) paintClients(state.model);
			});
			statusTabs[key] = btn;
			statusGroup.appendChild(btn);
		});
		var clientFilterBar = h('div', { class: 'pd-group-bar pd-client-filter-bar' }, [
			accessGroup,
			h('span', { class: 'pd-client-filter-sep', 'aria-hidden': 'true' }),
			statusGroup
		]);
		var clientsCard = card('pd-span-12 pd-clients-card', t('Clients'),
			h('div', { class: 'pd-clients-tools' }, [
				clientFilterBar,
				h('label', { class: 'pd-search' }, [icon('search'), searchInput])
			]));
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

		/* ----- physical interfaces ----- */
		var portNote = h('span', { class: 'pd-card-note' });
		var portsCard = card('pd-span-12', t('Physical interfaces'), portNote);
		var portGrid = h('div', { class: 'pd-port-grid' });
		var portEmpty = emptyState(t('No data'));
		var usbTitle = h('div', { class: 'pd-usb-title', text: t('USB devices') });
		var usbList = h('div', { class: 'pd-usb-list pd-usb-grid' });
		portsCard.body.append(portGrid, portEmpty, usbTitle, usbList);
		root.appendChild(portsCard.el);

		/* ----- module layout (switches/order in the shared Prism panel
		 * settings drawer: toolbar entry here, row in Theme Settings) ----- */
		var MODULES = [
			['hero', t('Router overview')],
			['weather', t('Weather')],
			['almanac', t('Solar terms & Chinese almanac')],
			['holiday', t('Public holidays & adjusted workdays')],
			['internet', t('Internet information')],
			['topology', t('Network topology') + ' (LAN / Wi-Fi)'],
			['traffic', t('Live Traffic') + ' (WAN / LAN)'],
			['resources', t('System resources')],
			['apps', t('Application traffic (DPI)')],
			['clients', t('Clients')],
			['ports', t('Physical interfaces') + ' / USB']
		];
		var moduleEls = {
			hero: hero, weather: weatherCard.el,
			almanac: calendarModules.almanacEl,
			holiday: calendarModules.holidayEl,
			internet: net.el, topology: topo.el,
			traffic: traffic.el, resources: resources.el,
			apps: appsCard.el, clients: clientsCard.el, ports: portsCard.el
		};
		var defaultResourceItems = function () {
			return RES_ITEM_KEYS.map(function (key) { return { key: key, on: true }; });
		};
		var normalizeResourceItems = function (raw) {
			if (!Array.isArray(raw)) return defaultResourceItems();
			var seen = {}, out = [];
			raw.forEach(function (m) {
				if (m && resItemEls[m.key] && !seen[m.key]) {
					seen[m.key] = true;
					out.push({ key: m.key, on: m.on !== false });
				}
			});
			RES_ITEM_KEYS.forEach(function (key, idx) {
				if (!seen[key])
					out.splice(Math.min(idx, out.length), 0, { key: key, on: true });
			});
			return out.some(function (m) { return m.on; }) ? out : defaultResourceItems();
		};
		var moduleEntry = function (key, on, items) {
			var entry = { key: key, on: on };
			if (key === 'resources') entry.items = normalizeResourceItems(items);
			return entry;
		};
		var defaultModuleLayout = function () {
			return MODULES.map(function (m) { return moduleEntry(m[0], true, null); });
		};
		var loadModuleLayout = function () {
			try {
				var raw = window.localStorage &&
					window.localStorage.getItem('prism.dashboard.modules.v1');
				state.moduleLayoutRaw = raw;
				var parsed = raw ? JSON.parse(raw) : null;
				if (!Array.isArray(parsed)) return defaultModuleLayout();
				var seen = {}, out = [];
				parsed.forEach(function (m) {
					if (m && moduleEls[m.key] && !seen[m.key]) {
						seen[m.key] = true;
						out.push(moduleEntry(m.key, m.on !== false, m.items));
					}
				});
				MODULES.forEach(function (m, idx) {
					if (seen[m[0]]) return;
					/* new calendar modules land right after weather
					 * (almanac, then holiday) in a saved layout,
					 * keeping the user's own order/switches */
					var anchor = m[0] === 'almanac' ? 'weather'
						: m[0] === 'holiday' ? 'almanac' : null;
					var at = anchor ? out.map(function (e) { return e.key; })
						.indexOf(anchor) : -1;
					out.splice(at >= 0 ? at + 1 : Math.min(idx, out.length), 0,
						moduleEntry(m[0], true, null));
				});
				if (!out.some(function (m) { return m.on; })) return defaultModuleLayout();
				return out;
			} catch (e) { return defaultModuleLayout(); }
		};
		state.moduleLayout = loadModuleLayout();
		/* the merged settings pane edits the same storage key while the
		 * dashboard stays mounted: pick changes up on the next paint */
		function syncModuleLayoutFromStorage() {
			try {
				var raw = window.localStorage &&
					window.localStorage.getItem('prism.dashboard.modules.v1');
				if (raw === state.moduleLayoutRaw) return;
				state.moduleLayout = loadModuleLayout();
				applyModuleLayout();
			} catch (e) { /* private mode: keep the in-memory layout */ }
		}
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
			applyResourceLayout();
			drawTopology();
		}
		applyModuleLayout();

		/* Gear entry: opens the panel-settings drawer and repaints
		 * live. It stands on its own after the refresh indicator
		 * (before GitHub), outside the merged capsule (the settings
		 * page no longer carries its own panel-settings row).
		 * Pressing it must not switch panes. */
		(function mountPanelSettingsButton() {
			var toolbar = document.querySelector('.cb-toolbar');
			var C = window.Carbon;
			if (!toolbar || !C || typeof C.openPanelSettings !== 'function') return;
			var existing = toolbar.querySelector('.cb-panel-settings-btn');
			if (existing) existing.remove();
			var label = t('Prism panel settings');
			var btn = h('button', {
				type: 'button', class: 'cb-panel-settings-btn',
				title: label,
				'aria-label': label
			}, [icon('gear', 'cb-panel-settings-ico')]);
			btn.setAttribute('aria-haspopup', 'dialog');
			btn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
			btn.addEventListener('click', function (e) {
				e.stopPropagation();
				C.openPanelSettings(btn, {
					onChange: function (layout) {
						state.moduleLayout = layout;
						try {
							state.moduleLayoutRaw = window.localStorage &&
								window.localStorage.getItem('prism.dashboard.modules.v1');
						} catch (e) { /* ignore */ }
						applyModuleLayout();
					}
				});
			});
			var indicators = toolbar.querySelector('#indicators');
			var github = toolbar.querySelector('.cb-github');
			/* standalone gear right after refresh, before GitHub;
			 * flex order in 03-shell.css pins the visual slot even
			 * if GitHub mounts later */
			if (github) toolbar.insertBefore(btn, github);
			else if (indicators && indicators.nextSibling)
				toolbar.insertBefore(btn, indicators.nextSibling);
			else toolbar.appendChild(btn);
			state.panelSettingsBtn = btn;
		})();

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
			if (!has) return;
			var wan = model.wan;
			if (!wan) {
				Object.keys(netTiles).forEach(function (k) {
					netTiles[k].value.textContent = '—';
					netTiles[k].sub.textContent = '';
				});
				setChildren(netTiles.proto.value,
					h('span', { class: 'pd-dot pd-dot-off', role: 'img',
						'aria-label': t('Not connected'), title: t('Not connected') }),
					document.createTextNode(t('Not connected')));
				copyValues.wan4 = copyValues.gateway = copyValues.dns = copyValues.ip = null;
				netTiles.gatewayLatency.value.textContent = '—';
				netTiles.gatewayLatency.sub.textContent = t('No data source');
				return;
			}
			var proto = protoLabel(wan.proto);
			/* status is the dot only: green when up, red when down;
			 * no Connected/Not connected subline under the tile. */
			setChildren(netTiles.proto.value,
				h('span', { class: 'pd-dot ' + (wan.up ? 'pd-dot-ok' : 'pd-dot-off'),
					role: 'img',
					'aria-label': wan.up ? t('Connected') : t('Not connected'),
					title: wan.up ? t('Connected') : t('Not connected') }),
				document.createTextNode(proto || wan.interface));
			netTiles.proto.sub.textContent = '';

			var v4 = model.wanV4[0];
			/* WAN IPv4 tile: an internal (private/CGNAT) address
			 * assigned to the WAN interface wins; with no internal
			 * address it shows the public egress address instead.
			 * The last tile always shows the egress IPv4 + IPv6.
			 * Until the router-side probe answers (or if it
			 * cannot), the egress side falls back to the interface
			 * address; tooltips keep the two apart. */
			var internalV4 = null;
			for (var ai = 0; ai < model.wanV4.length; ai++) {
				var cand = model.wanV4[ai] && model.wanV4[ai].address;
				if (cand && parseIPv4(cand) && !isPublicIPv4(cand)) {
					internalV4 = cand;
					break;
				}
			}
			var egressV4 = model.egressIp || (v4 ? v4.address : null);
			var wanTileV4 = internalV4 || egressV4;
			copyValues.wan4 = wanTileV4;
			netTiles.wan4.value.textContent = wanTileV4 || '—';
			netTiles.wan4.value.title = internalV4
				? 'WAN ' + internalV4 +
					(model.egressIp && model.egressIp !== internalV4
						? ' · ' + t('Outbound') + ' IP · ' + model.egressIp : '')
				: model.egressIp
					? t('Outbound') + ' IP · ' + model.egressIp +
						(v4 && v4.address !== model.egressIp
							? ' · WAN ' + v4.address : '')
					: (v4 ? 'WAN ' + v4.address : '');
			/* no mask/CGNAT subline under the WAN IPv4 tile either */
			netTiles.wan4.sub.textContent = '';

			copyValues.gateway = model.gateway;
			netTiles.gateway.value.textContent = model.gateway || '—';
			netTiles.gateway.sub.textContent = model.gateway6
				? 'IPv6 · ' + model.gateway6
				: model.gateway ? '' : t('No default route');

			copyValues.dns = model.dns.length ? model.dns.join('\n') : null;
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
			/* Last tile shows the egress IPv4 (public address
			 * seen from the internet) + the IPv6 address together;
			 * IPv4 alone when there is no IPv6 address. No
			 * PD/dual-stack subline underneath. */
			var ipLines = [egressV4, v6 ? v6.address : null]
				.filter(Boolean);
			copyValues.ip = ipLines.length ? ipLines.join('\n') : null;
			if (sigChanged(netTiles.wan6.value, ipLines.join('|') || 'none'))
				netTiles.wan6.value.replaceChildren.apply(netTiles.wan6.value,
					ipLines.length
						? ipLines.map(function (addr) {
							return h('span', { class: 'pd-ip-line', text: addr });
						})
						: [document.createTextNode('—')]);
			netTiles.wan6.value.title = (model.egressIp
				? t('Outbound') + ' IP · ' : '') + ipLines.join(' · ') +
				(model.egressIp && v4 && v4.address !== model.egressIp
					? ' · WAN ' + v4.address : '');
			netTiles.wan6.sub.textContent = ipLines.length ? '' : t('No data');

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
				state.topoGraph = null;
				state.topoHighlight = null;
				applyTopoHighlight();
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
						/* WAN node is title + badge only: no address or
						 * interface/device sublines under it. */
						node = topoNode('wan',
							'WAN' + (protoLabel(i.proto) ? ' · ' + protoLabel(i.proto) : ''),
							i.up ? t('Connected') : t('Not connected'), i.up ? 'ok' : 'warn', []);
					}
					if (sigChanged(slot, node.textContent)) slot.replaceChildren(node);
					slot._pdNode = slot.firstChild;
					slot._pdNode.setAttribute('data-topo-node',
						'wan:' + (i ? i.interface : 'none'));
					slot._pdNode.setAttribute('tabindex', '0');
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
				])
				/* core node is hostname + LAN address only: no
				 * CPU/model subline under it. */
			]);
			if (sigChanged(topoCols[1], core.textContent)) topoCols[1].replaceChildren(core);
			core = topoCols[1].firstChild;
			core.setAttribute('data-topo-node', 'core');
			core.setAttribute('tabindex', '0');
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
					slot._pdNode.setAttribute('data-topo-node', 'branch:' + b.kind);
					slot._pdNode.setAttribute('tabindex', '0');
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
								if (leafEl.dataset.group) {
									setTopoHighlight('leaf:' + leafEl.dataset.group);
									openDrawer('topology-group', leafEl.dataset.group);
								}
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
							leafEl._pdLeaf = leaf;
							if (leaf.group) leafEl.setAttribute('data-topo-node', 'leaf:' + leaf.group);
							else leafEl.removeAttribute('data-topo-node');
							if (leaf.group) {
								leafEl.dataset.group = leaf.group;
								leafEl.dataset.label = leaf.title;
								leafEl.dataset.access = leaf.access || 'all';
								leafEl.classList.add('pd-leaf-link');
								leafEl.setAttribute('role', 'button');
								leafEl.setAttribute('tabindex', '0');
								leafEl.title = t('Terminal details') + ' \u00b7 ' + leaf.title;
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
			state.topoGraph = {
				wan: topoNodes.wan.filter(Boolean).map(function (el) {
					return el.getAttribute('data-topo-node');
				}),
				core: 'core',
				branches: topoNodes.branches.map(function (b) { return b.kind; }),
				leaves: topoNodes.leaves.filter(function (el) {
					return el._pdLeaf && el._pdLeaf.group;
				}).map(function (el) {
					return { id: 'leaf:' + el._pdLeaf.group,
						branches: el._pdLeaf.branches || [] };
				})
			};
			if (state.topoHighlight &&
				!topologyHighlightPath(state.topoGraph, state.topoHighlight).nodes.length)
				state.topoHighlight = null;
			drawTopology();
			applyTopoHighlight();
		}

		var rafPending = false;
		var topoDeferTimer = null;
		function drawTopology() {
			if (state.destroyed) return;
			if (document.documentElement.classList.contains('cb-side-animating')) {
				if (!topoDeferTimer) topoDeferTimer = setTimeout(function () {
					topoDeferTimer = null;
					drawTopology();
				}, 450);
				return;
			}
			if (rafPending) return;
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
						if (n) links.push({ from: center(n, 'right'), to: center(topoNodes.core, 'left'), kind: 'wan',
							id: n.getAttribute('data-topo-node') + '>core' });
					});
					topoNodes.branches.forEach(function (b) {
						links.push({ from: center(topoNodes.core, 'right'), to: center(b.el, 'left'), kind: b.kind,
							id: 'core>branch:' + b.kind });
						/* A brand group links only from the branch(es) its
						 * active terminals actually use (unknown access
						 * keeps both possible paths), so hover highlight
						 * traces a real associated path instead of every
						 * crossing stream. */
						topoNodes.leaves.forEach(function (leaf) {
							var leafData = leaf._pdLeaf;
							if (!leafData || !leafData.group ||
								(leafData.branches || []).indexOf(b.kind) < 0) return;
							links.push({ from: center(b.el, 'right'), to: center(leaf, 'left'), kind: b.kind, leaf: true,
								id: 'branch:' + b.kind + '>leaf:' + leafData.group,
								color: leafData.color,
								colorDark: leafData.colorDark });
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
					var g = svgEl('g', { class: 'pd-link pd-link-' + link.kind + (link.leaf ? ' pd-link-leaf' : ''),
						'data-topo-link': link.id || '' });
					var basePath = svgEl('path', { class: 'pd-link-base', d: d });
					var streamPath = svgEl('path', { class: 'pd-link-stream', d: d });
					if (link.leaf && link.color) {
						/* branch colour at the LAN/Wi-Fi end blending into
						 * the leaf's brand colour at the leaf end, so each
						 * brand's crossing streams read as its own colour;
						 * the travelling dot takes the brand colour too
						 * (CSS .pd-link-leaf .pd-link-dot). Stop colours go
						 * through CSS variables so light/dark recolours
						 * without a redraw; the stop-color attributes are
						 * the light-mode fallback. Gradient ids are unique
						 * per link and the whole SVG is rebuilt per draw,
						 * so no stale paint server is ever referenced. */
						g.style.setProperty('--pd-link-brand', link.color);
						g.style.setProperty('--pd-link-brand-dark', link.colorDark || link.color);
						var gradId = 'pd-topo-grad-' + idx;
						var grad = svgEl('linearGradient', {
							id: gradId, gradientUnits: 'userSpaceOnUse',
							x1: link.from.x, y1: link.from.y,
							x2: link.to.x, y2: link.to.y
						});
						var branchHex = link.kind === 'wifi' ? '#8b5cf6' : '#3b82f6';
						grad.appendChild(svgEl('stop', {
							class: 'pd-link-grad-from', offset: '0%',
							'stop-color': branchHex
						}));
						/* brand colour takes over by mid-span so the
						 * crossing middle reads as the brand, not as a
						 * blue/purple blend */
						grad.appendChild(svgEl('stop', {
							class: 'pd-link-grad-to', offset: '45%',
							'stop-color': link.color
						}));
						grad.appendChild(svgEl('stop', {
							class: 'pd-link-grad-to', offset: '100%',
							'stop-color': link.color
						}));
						g.appendChild(grad);
						basePath.style.stroke = 'url(#' + gradId + ')';
						streamPath.style.stroke = 'url(#' + gradId + ')';
					}
					g.appendChild(basePath);
					g.appendChild(streamPath);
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
				applyTopoHighlight();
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

			/* one row group per sub-item block, so each can be
			 * switched/reordered independently; a block with no
			 * rows (e.g. no swap) hides instead of leaving a gap */
			var rowGroups = { load: [], uptime: [], swap: [], connections: [], temperature: [] };
			if (model.load) {
				rowGroups.load.push([t('Load average'), model.load.slice(0, 3).map(function (v) {
					return v.toFixed(2);
				}).join(' / ')]);
			}
			if (model.uptime != null) rowGroups.uptime.push([t('Uptime'), fmtDuration(model.uptime)]);
			if (mem && mem.swapTotal > 0) {
				rowGroups.swap.push([t('Swap'), fmtPair(mem.swapTotal - (mem.swapFree || 0), mem.swapTotal)]);
			}
			if (model.conntrack) {
				rowGroups.connections.push([t('Connections'), fmtNum(model.conntrack.count) +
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
					rowGroups.temperature.push([t('Temperature') + (label ? ' · ' + label : ''),
						sensor.celsius.toFixed(1) + ' °C']);
				});
			} else {
				rowGroups.temperature.push([t('Temperature'), t('No data source')]);
			}
			Object.keys(rowGroups).forEach(function (key) {
				var block = resKvBlocks[key];
				var rows = rowGroups[key];
				block.hidden = !rows.length;
				keyed(block, rows,
					function (r) { return r[0]; },
					function () { return h('li', { class: 'pd-kv-row' }); },
					function (li, r) {
						if (!sigChanged(li, r[0] + '|' + r[1])) return;
						setChildren(li,
							h('span', { class: 'pd-kv-label', text: r[0] }),
							h('span', { class: 'pd-kv-value', text: r[1] }));
					});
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
			/* online/offline half of the merged capsule, with counts;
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
			/* access half counts within the selected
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
				if (!query) return true;
				return [displayName(c), c.name, c.ip, c.ip6, c.mac, c.brand].some(function (v) {
					return v && v.toLowerCase().indexOf(query) >= 0;
				});
			}) : [];
			var shown = filtered.slice(0, maxClients);
			clientHead.hidden = !shown.length;
			clientEmpty.hidden = shown.length > 0;
			clientEmpty.querySelector('.pd-empty-title').textContent = !allClients
				? t('No data') : (query || state.clientTab === 'offline' || state.clientAccess !== 'all')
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
			/* USB ports: one tile per physical socket (USB-1,
			 * USB-2, …) showing its device or Not connected;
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
				(active.classList.contains('pd-remark-input') ||
				active.classList.contains('pd-weather-city-input')) &&
				drawerBody.contains(active)) return;
			if (state.drawer.kind === 'topology-group') paintTopologyGroupDrawer(model);
			else if (state.drawer.kind === 'client') paintClientDrawer(model);
			else if (state.drawer.kind === 'port') paintPortDrawer(model);
			else if (state.drawer.kind === 'app') paintAppDrawer(model);
			else if (state.drawer.kind === 'weather') paintWeatherDrawer();
		}

		function paintWeatherDrawer() {
			var data = weather.data;
			drawerTitle.textContent = t('Weather location & daylight');
			drawerSub.textContent = t('Current city: %s (%s)',
				weatherLabelText(weather.label),
				weather.mode === 'auto' ? t('Located by IP')
					: weather.mode === 'manual' ? t('Manual city')
					: t('Default city'));
			setChildren(drawerIcon, icon('sun'));
			drawerIcon.className = 'pd-drawer-icon pd-weather-drawer-icon';
			/* skip repaint while the city input is being typed in */
			var active = document.activeElement;
			if (active && active.classList &&
				active.classList.contains('pd-weather-city-input') &&
				drawerBody.contains(active)) return;

			var input = h('input', {
				class: 'pd-remark-input pd-weather-city-input', type: 'text',
				maxlength: '80',
				placeholder: t('City name (e.g. Hangzhou / Tokyo)'),
				'aria-label': t('City name (e.g. Hangzhou / Tokyo)')
			});
			var locateBtn = h('button', {
				class: 'pd-remark-save pd-weather-locate-btn', type: 'button',
				text: t('Locate')
			});
			var saveCity = function () {
				var val = input.value.trim();
				if (!val) { locateWeatherByIp(); return; }
				var keys = Object.keys(WEATHER_PRESETS);
				for (var i = 0; i < keys.length; i++) {
					var p = WEATHER_PRESETS[keys[i]];
					if (val.indexOf(p.label) >= 0 ||
						val.indexOf(weatherLabelText(p.label)) >= 0) {
						setWeatherCity('manual', keys[i], p.label,
							p.lat, p.lon, p.tz, true);
						return;
					}
				}
				locateBtn.disabled = true;
				weatherGeocode(val).then(function (hit) {
					locateBtn.disabled = false;
					if (!hit) {
						toast(t('City not found. Check the name and try again; the previous weather location was kept.'), 'error');
						return;
					}
					setWeatherCity('manual', 'custom', hit.label,
						hit.lat, hit.lon, hit.tz, true);
				}).catch(function () {
					locateBtn.disabled = false;
					toast(t('Could not look up the city. Check internet access, DNS and router time; the previous weather location was kept.'), 'error');
				});
			};
			locateBtn.addEventListener('click', saveCity);
			input.addEventListener('keydown', function (ev) {
				if (ev.key === 'Enter') saveCity();
			});
			var autoBtn = h('button', {
				class: 'pd-pill-btn', type: 'button',
				text: t('Locate by IP again')
			});
			autoBtn.addEventListener('click', function () {
				locateWeatherByIp();
			});
			var defaultBtn = h('button', {
				class: 'pd-pill-btn', type: 'button',
				text: t('Back to default city (Shenzhen)')
			});
			defaultBtn.addEventListener('click', function () {
				var p = WEATHER_PRESETS.shenzhen;
				setWeatherCity('default', 'shenzhen', p.label,
					p.lat, p.lon, p.tz, true);
			});

			var presets = h('div', { class: 'pd-city-presets' },
				Object.keys(WEATHER_PRESETS).map(function (key) {
					var p = WEATHER_PRESETS[key];
					var btn = h('button', {
						class: 'pd-city-preset-btn' +
							(key === weather.cityKey && weather.mode !== 'auto'
								? ' is-active' : ''),
						type: 'button'
					}, [
						h('span', { text: weatherLabelText(p.label) }),
						h('span', { text: data && key === weather.cityKey
							? weatherTemp(data.tempC) + '°' : '' })
					]);
					btn.addEventListener('click', function () {
						setWeatherCity('manual', key, p.label,
							p.lat, p.lon, p.tz, true);
					});
					return btn;
				}));

			var scenes = [
				['sunny', '☀ ' + t('Sunny')],
				['partly-cloudy', '⛅ ' + t('Partly cloudy')],
				['cloudy', '☁ ' + t('Overcast')],
				['fog', '🌫 ' + t('Fog')],
				['rain', '🌧 ' + t('Rain')],
				['thunder', '⛈ ' + t('Thunderstorm')],
				['snow', '❄ ' + t('Snow')],
				['night', '🌙 ' + t('Clear night')]
			];
			var sceneGrid = h('div', {
				class: 'pd-city-presets pd-weather-scenes'
			}, scenes.map(function (pair) {
				var btn = h('button', {
					class: 'pd-city-preset-btn', type: 'button', text: pair[1]
				});
				btn.addEventListener('click', function () {
					if (!weather.data) return;
					weather.data = Object.assign({}, weather.data,
						{ icon: pair[0] });
					weather.live = false;
					paintWeather();
					toast(t('Weather scene preview: %s',
						weatherCond(pair[0])), 'ok');
				});
				return btn;
			}));

			var solar = data ? weatherSolar(data) : null;
			setChildren(drawerBody,
				h('div', { class: 'pd-drawer-section' }, [
					h('div', { class: 'pd-drawer-section-title',
						text: t('Custom city, or follow the direct-connection IP (weather module only)') }),
					h('div', { class: 'pd-remark-row' }, [input, locateBtn]),
					h('div', { class: 'pd-weather-drawer-actions' },
						[autoBtn, defaultBtn])
				]),
				h('div', { class: 'pd-drawer-section' }, [
					h('div', { class: 'pd-drawer-section-title',
						text: t('Quick city switch (live Open-Meteo)') }),
					presets
				]),
				h('div', { class: 'pd-drawer-section' }, [
					h('div', { class: 'pd-drawer-section-title',
						text: t('Weather scene preview') }),
					sceneGrid
				]),
				h('div', { class: 'pd-drawer-section' }, [
					h('div', { class: 'pd-drawer-section-title',
						text: t('Daylight & station details') }),
					kvRows([
						[t('Location scope'),
							t('Weather & environment module only (direct connection)'),
							'pd-kv-accent'],
						data ? [t('Sunrise'), data.sunrise] : null,
						data ? [t('Sunset'), data.sunset] : null,
						solar ? [t('Daylight length'), solar.dayLength] : null,
						[t('Weather data'),
							weather.live ? t('Open-Meteo live')
								: weather.mock ? t('Simulated preview data')
								: t('Weather unavailable'),
							weather.live ? 'pd-kv-ok' : null]
					])
				]));
		}

		/* Right-hand terminal list for a topology brand group: the
		 * same active clients the leaf count shows, fastest first.
		 * Rates are the sampled per-client up+down total; access
		 * detail only states what the data proves (Wi-Fi generation
		 * or band + signal, LAN port speed when negotiated). */
		function paintTopologyGroupDrawer(model) {
			var key = state.drawer.key;
			var clients = (model.clients || []).filter(function (c) {
				return isActiveClient(c) && clientBrandKey(c) === key;
			});
			var rateOf = function (c) {
				return c.mac ? state.clientRates[c.mac] : null;
			};
			clients.sort(function (a, b) {
				var ra = rateOf(a), rb = rateOf(b);
				var ta = ra ? ra.up + ra.down : -1;
				var tb = rb ? rb.up + rb.down : -1;
				if (tb !== ta) return tb - ta;
				return displayName(a).localeCompare(displayName(b));
			});
			var first = clients[0] || null;
			drawerTitle.textContent = brandLeafLabel(key, first && first.brand);
			drawerSub.textContent = t('%d online devices', clients.length) +
				(key === 'apple' || key === 'xiaomi'
					? ' \u00b7 ' + t('Main terminals') : '');
			if (first && first.brandGlyph &&
				(first.brandGlyph.p || first.brandGlyph.m)) {
				setChildren(drawerIcon, brandAvatar(first));
				drawerIcon.className = 'pd-drawer-icon pd-drawer-brand';
			} else {
				setChildren(drawerIcon, icon('users'));
				drawerIcon.className = 'pd-drawer-icon';
			}
			var accessDetail = function (c) {
				var a = c.access || {};
				if (a.kind === 'wifi') {
					var wifi = a.gen ? a.gen.replace(/^WiFi/, 'Wi-Fi')
						: a.band ? t('Wi-Fi') + ' ' +
							a.band.replace(/\s*GHz$/, 'G') : t('Wi-Fi');
					return [wifi,
						a.signal != null ? a.signal + ' dBm' : null]
						.filter(Boolean).join(' \u00b7 ');
				}
				if (a.kind === 'wired')
					return ['LAN', a.speed || a.port || null, t('Wired')]
						.filter(Boolean).join(' \u00b7 ');
				return [a.label, a.sub].filter(Boolean).join(' \u00b7 ');
			};
			if (!clients.length) {
				setChildren(drawerBody, emptyState(
					t('No online devices in this group')));
				return;
			}
			setChildren(drawerBody, h('div', { class: 'pd-topo-group-list' },
				clients.map(function (c) {
					var rate = rateOf(c);
					var row = h('button', {
						class: 'pd-topo-terminal pd-hover', type: 'button',
						title: displayName(c)
					}, [
						h('span', { class: 'pd-topo-terminal-text' }, [
							h('span', { class: 'pd-topo-terminal-name',
								text: displayName(c) }),
							h('span', { class: 'pd-topo-terminal-sub', text: [
								c.ip || c.ip6 || (c.mac || '').toUpperCase(),
								accessDetail(c)
							].filter(Boolean).join(' \u00b7 ') })
						]),
						h('span', { class: 'pd-topo-terminal-rate',
							text: rate ? fmtBytes(rate.up + rate.down, true) : '\u2014' })
					]);
					row.addEventListener('click', function () {
						openDrawer('client', c.key);
					});
					return row;
				})));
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

		var pendingUpdateTimer = null;
		function update(data) {
			if (state.destroyed) return;
			/* a 2s repaint landing mid sidebar-morph rebuilt every
			   module under the moving column and stole the frame;
			   hold the newest snapshot until the morph settles */
			if (data && state.model &&
				document.documentElement.classList.contains('cb-side-animating')) {
				state.lastData = data;
				if (pendingUpdateTimer) clearTimeout(pendingUpdateTimer);
				pendingUpdateTimer = setTimeout(function () {
					pendingUpdateTimer = null;
					if (!state.destroyed) update(state.lastData);
				}, 450);
				return;
			}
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
			syncModuleLayoutFromStorage();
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
		var topoResizeTimer = null;
		if (window.ResizeObserver) {
			/* coalesce a resize stream (sidebar morph, window drag)
			   into one redraw once the size settles */
			resizeObserver = new ResizeObserver(function () {
				if (topoResizeTimer) clearTimeout(topoResizeTimer);
				topoResizeTimer = setTimeout(function () {
					topoResizeTimer = null;
					drawTopology();
				}, 140);
			});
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
				calendarModules.destroy();
				if (state.toastTimer) clearTimeout(state.toastTimer);
				document.removeEventListener('keydown', onDrawerKey);
				if (copyHook) copyHook = null;
				if (resizeObserver) resizeObserver.disconnect();
			if (topoResizeTimer) clearTimeout(topoResizeTimer);
			if (topoDeferTimer) clearTimeout(topoDeferTimer);
			if (pendingUpdateTimer) clearTimeout(pendingUpdateTimer);
				if (state.panelSettingsBtn && state.panelSettingsBtn.parentNode)
					state.panelSettingsBtn.parentNode.removeChild(state.panelSettingsBtn);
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
			brandLinkColors: brandLinkColors,
			visibleTopologyLeaves: visibleTopologyLeaves,
			topologyHighlightPath: topologyHighlightPath,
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
