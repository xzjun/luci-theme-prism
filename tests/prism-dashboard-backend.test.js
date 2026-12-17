'use strict';
/*
 * Prism dashboard backend (root/usr/libexec/rpcd/luci.prism_dashboard):
 * block switch, gateway latency, OpenClash status, remarks. The real
 * shell script runs end to end (list/call dispatch) with stub uci,
 * curl, ping, fw4 and jsonfilter binaries and a shell jshn stand-in
 * that supports nested arrays/objects like libubox jshn.sh (input
 * parsing for json_load/json_get_var is delegated to python3 so escaped
 * strings in payloads behave like real jshn).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = fs.readFileSync(
	path.join(ROOT, 'root/usr/libexec/rpcd/luci.prism_dashboard'), 'utf8');
const SH = process.env.PRISM_TEST_SH || 'sh';

/* File-per-key UCI stand-in: $UCI_DIR/working and $UCI_DIR/committed
   hold config.section (type) and config.section.option (value). */
const UCI_STUB = String.raw`#!/bin/sh
W="$UCI_DIR/working"; C="$UCI_DIR/committed"
mkdir -p "$W" "$C"
[ "$1" = -q ] && shift
cmd=$1; shift
case "$cmd" in
	get)
		[ -f "$W/$1" ] || exit 1
		cat "$W/$1"; echo
		;;
	set)
		key=$(printf '%s' "$1" | cut -d= -f1)
		val=$(printf '%s' "$1" | cut -d= -f2-)
		if [ -n "$UCI_FAIL_SET" ]; then
			case "$UCI_FAIL_SET" in
				1) exit 1 ;;
				*) case "$key" in *"$UCI_FAIL_SET"*) exit 1 ;; esac ;;
			esac
		fi
		case "$key" in
			*.*.*) sec=$(printf '%s' "$key" | sed 's/\.[^.]*$//'); [ -f "$W/$sec" ] || exit 1 ;;
		esac
		printf '%s' "$val" > "$W/$key"
		;;
	delete)
		[ -e "$W/$1" ] || exit 1
		rm -f "$W/$1" "$W/$1".*
		;;
	commit)
		if [ "$UCI_FAIL_COMMIT" = 1 ] || [ "$UCI_FAIL_COMMIT" = "$1" ]; then
			exit 1
		fi
		rm -f "$C/$1" "$C/$1".*
		for f in "$W/$1" "$W/$1".*; do
			[ -f "$f" ] && cp "$f" "$C/"
		done
		;;
	revert)
		rm -f "$W/$1" "$W/$1".*
		for f in "$C/$1" "$C/$1".*; do
			[ -f "$f" ] && cp "$f" "$W/"
		done
		;;
	changes)
		for f in "$W/$1" "$W/$1".* "$C/$1" "$C/$1".*; do
			[ -f "$f" ] || continue
			name=$(printf '%s' "$f" | sed 's|.*/||')
			if ! cmp -s "$W/$name" "$C/$name" 2>/dev/null; then
				echo "-$1.staged"
				break
			fi
		done
		;;
	show)
		found=0
		for f in "$W/$1" "$W/$1".*; do
			[ -f "$f" ] || continue
			found=1
			name=$(printf '%s' "$f" | sed 's|.*/||')
			val=$(cat "$f")
			case "$name" in
				*.*.*)
					esc=$(printf '%s' "$val" | sed "s/'/'\\\\''/g")
					printf "%s='%s'\n" "$name" "$esc"
					;;
				*) printf '%s=%s\n' "$name" "$val" ;;
			esac
		done
		[ "$found" = 1 ] || exit 1
		;;
	*) exit 1 ;;
esac
`;

const CURL_STUB = String.raw`#!/bin/sh
stdin=$(cat)
{
	printf 'ARGS'
	for a in "$@"; do printf '\t%s' "$a"; done
	printf '\nSTDIN\t%s\n' "$stdin"
} >> "$CURL_LOG"
out=''; fmt=''; url=''
while [ $# -gt 0 ]; do
	case "$1" in
		--output|-o) out=$2; shift 2 ;;
		--write-out|-w) fmt=$2; shift 2 ;;
		--config) shift 2 ;;
		http://*|https://*) url=$1; shift ;;
		*) shift ;;
	esac
done
rest=$(printf '%s' "$url" | sed 's|^[a-z]*://||')
hostport=$(printf '%s' "$rest" | cut -d/ -f1)
urlpath=/$(printf '%s' "$rest" | cut -d/ -f2-)
port=$(printf '%s' "$hostport" | sed 's/.*://')
base="$CURL_DIR/$port$(printf '%s' "$urlpath" | tr '/' '_')"
if [ ! -f "$base.body" ]; then
	printf '%s' "$fmt" | sed 's/%{http_code}/000/'
	exit 7
fi
[ -z "$out" ] || cp "$base.body" "$out"
code=200
[ -f "$base.code" ] && code=$(cat "$base.code")
printf '%s' "$fmt" | sed "s/%{http_code}/$code/"
`;

const PING_STUB = String.raw`#!/bin/sh
{
	printf 'ARGS'
	for a in "$@"; do printf '\t%s' "$a"; done
	printf '\n'
} >> "$PING_LOG"
[ -f "$PING_FIXTURE" ] && cat "$PING_FIXTURE"
case "$PING_EXIT" in ''|0) exit 0 ;; *) exit "$PING_EXIT" ;; esac
`;

const FW4_STUB = String.raw`#!/bin/sh
echo "$*" >> "$FW4_LOG"
case "$1" in
	check) [ "$FW4_FAIL_CHECK" = 1 ] && exit 1 ;;
	reload)
		[ "$FW4_FAIL_RELOAD" = 1 ] && exit 1
		if [ "$FW4_FAIL_RELOAD_ONCE" = 1 ]; then
			n=0
			[ -f "$FW4_COUNT" ] && n=$(cat "$FW4_COUNT")
			n=$((n + 1))
			printf '%s' "$n" > "$FW4_COUNT"
			[ "$n" = 1 ] && exit 1
		fi
		;;
esac
exit 0
`;

const JSONFILTER_STUB = String.raw`#!/usr/bin/env python3
import json, re, sys
args = sys.argv[1:]
file = None
expr = ''
i = 0
while i < len(args):
    if args[i] == '-i':
        file = args[i + 1]; i += 2
    elif args[i] == '-e':
        expr = args[i + 1]; i += 2
    elif args[i] == '-l':
        i += 2
    else:
        i += 1
with open(file, encoding='utf-8') as fh:
    root = json.load(fh)
if not expr.startswith('@'):
    sys.exit(1)
rest = expr[1:]
segs = []
while rest:
    m = re.match(r'\.([A-Za-z0-9_-]+)', rest)
    if m:
        segs.append(('key', m.group(1)))
    else:
        m = re.match(r'\[\*\]', rest)
        if m:
            segs.append(('wild', None))
        else:
            m = re.match(r'\[(\d+)\]', rest)
            if m:
                segs.append(('index', int(m.group(1))))
            else:
                m = re.match(r'\["((?:\\.|[^"\\])*)"\]', rest)
                if not m:
                    sys.exit(1)
                segs.append(('key', json.loads('"' + m.group(1) + '"')))
    rest = rest[m.end():]
values = [root]
for kind, arg in segs:
    nxt = []
    for v in values:
        if kind == 'wild':
            if isinstance(v, list):
                nxt.extend(v)
            elif isinstance(v, dict):
                nxt.extend(v.values())
        elif kind == 'index':
            if isinstance(v, list) and arg < len(v):
                nxt.append(v[arg])
        elif isinstance(v, dict) and arg in v:
            nxt.append(v[arg])
    values = nxt
for v in values:
    # Real jsonfilter emits no line for empty-string values; the
    # backend must not depend on empty lines for array alignment.
    if v is None or v == '':
        continue
    if isinstance(v, bool):
        print('true' if v else 'false')
    elif isinstance(v, (dict, list)):
        print(json.dumps(v, ensure_ascii=False))
    else:
        print(v)
`;

const INPUT_HELPER = String.raw`#!/usr/bin/env python3
# json_load stand-in: validate the RPC input once and dump its scalar
# fields as _in_<key>='...' shell assignments for json_get_var.
import json, re, sys
try:
    with open(sys.argv[1], encoding='utf-8') as fh:
        data = json.load(fh)
except Exception:
    sys.exit(1)
lines = []
if isinstance(data, dict):
    for key, value in data.items():
        if not re.fullmatch(r'[A-Za-z0-9_]+', key):
            continue
        if isinstance(value, bool):
            text = '1' if value else '0'
        elif value is None or isinstance(value, (dict, list)):
            continue
        else:
            text = str(value)
        lines.append("_in_%s='%s'" % (key, text.replace("'", "'\\''")))
with open(sys.argv[2], 'w', encoding='utf-8') as fh:
    fh.write('\n'.join(lines) + ('\n' if lines else ''))
`;

const PING_OK = [
	'PING 192.168.1.1 (192.168.1.1): 56 data bytes',
	'64 bytes from 192.168.1.1: seq=0 ttl=64 time=0.400 ms',
	'64 bytes from 192.168.1.1: seq=1 ttl=64 time=0.420 ms',
	'64 bytes from 192.168.1.1: seq=2 ttl=64 time=0.440 ms',
	'',
	'--- 192.168.1.1 ping statistics ---',
	'3 packets transmitted, 3 packets received, 0% packet loss',
	'round-trip min/avg/max = 0.400/0.420/0.440 ms',
	''
].join('\n');
const PING_NONE = [
	'PING 192.168.1.1 (192.168.1.1): 56 data bytes',
	'',
	'--- 192.168.1.1 ping statistics ---',
	'3 packets transmitted, 0 packets received, 100% packet loss',
	''
].join('\n');
const PING_IPUTILS = [
	'PING 192.168.1.1 (192.168.1.1) 56(84) bytes of data.',
	'64 bytes from 192.168.1.1: icmp_seq=1 ttl=64 time=1.20 ms',
	'',
	'--- 192.168.1.1 ping statistics ---',
	'3 packets transmitted, 2 received, 33.3333% packet loss, time 2003ms',
	'rtt min/avg/max/mdev = 1.100/1.250/1.400/0.100 ms',
	''
].join('\n');
const ROUTE = [
	'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT',
	'br-lan\t00000000\t0102A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0',
	'eth0\t00000000\t0101A8C0\t0003\t0\t0\t0\t00000000\t0\t0\t0',
	'br-lan\t0001A8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0',
	''
].join('\n');

function backend(opts = {}) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-dash-be-'));
	const bin = path.join(dir, 'bin');
	const curlDir = path.join(dir, 'curl');
	const uciDir = path.join(dir, 'uci');
	fs.mkdirSync(bin);
	fs.mkdirSync(curlDir);
	fs.mkdirSync(path.join(uciDir, 'working'), { recursive: true });
	fs.mkdirSync(path.join(uciDir, 'committed'), { recursive: true });
	const stubs = {
		uci: UCI_STUB, curl: CURL_STUB, ping: PING_STUB,
		fw4: FW4_STUB, jsonfilter: JSONFILTER_STUB
	};
	for (const [name, body] of Object.entries(stubs)) {
		if (opts.without && opts.without.includes(name)) continue;
		fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
	}
	const helper = path.join(dir, 'input-helper.js');
	fs.writeFileSync(helper, INPUT_HELPER, { mode: 0o755 });
	const inputFile = path.join(dir, 'rpc-input.json');
	const jshn = path.join(dir, 'jshn.sh');
	/* Shell jshn stand-in: builds the reply JSON with a container
	   stack (O/o object, A/a array; lowercase = already has items).
	   Values reaching it are control-char-free by construction. */
	fs.writeFileSync(jshn, [
		'_J=\'\'; _JS=\'\'',
		'_jesc() { printf \'%s\' "$1" | sed \'s/\\\\/\\\\\\\\/g; s/"/\\\\"/g\'; }',
		'_jsep() {',
		'\tcase ${_JS##*:} in',
		'\t\tO) _JS="${_JS%:*}:o" ;;',
		'\t\tA) _JS="${_JS%:*}:a" ;;',
		'\t\t*) _J="$_J," ;;',
		'\tesac',
		'\tcase ${_JS##*:} in',
		'\t\to) _J="$_J\\"$(_jesc "$1")\\":" ;;',
		'\tesac',
		'}',
		'json_init() { _J=\'{\'; _JS=\':O\'; }',
		'json_add_string() { _jsep "$1"; _J="$_J\\"$(_jesc "$2")\\""; }',
		'json_add_int() { _jsep "$1"; _J="$_J$2"; }',
		'json_add_double() { _jsep "$1"; _J="$_J$2"; }',
		'json_add_boolean() { _jsep "$1"; case "$2" in 1|true) _J="$_J"' +
			'true ;; *) _J="$_J"' + 'false ;; esac; }',
		'json_add_array() { _jsep "$1"; _J="$_J["; _JS="$_JS:A"; }',
		'json_add_object() { _jsep "$1"; _J="$_J{"; _JS="$_JS:O"; }',
		'json_close_array() { _J="$_J]"; _JS=${_JS%:*}; }',
		'json_close_object() { _J="$_J}"; _JS=${_JS%:*}; }',
		'json_dump() { printf \'%s}\\n\' "$_J"; }',
		'_in_mac=\'\'; _in_blocked=\'\'; _in_note=\'\'',
		`json_load() { printf '%s' "$1" > "${inputFile}"; ` +
			`python3 "${helper}" "${inputFile}" "${inputFile}.vars" && ` +
			`. "${inputFile}.vars"; }`,
		'json_get_var() { eval "$1=\\${_in_$2:-}"; }',
		''
	].join('\n'));

	const stateDir = path.join(dir, 'state');
	const files = {
		prism: path.join(dir, 'prism.cfg'),
		firewall: path.join(dir, 'firewall.cfg'),
		openclash: path.join(dir, 'openclash.cfg'),
		route: path.join(dir, 'route'),
		conntrack: path.join(dir, 'nf_conntrack'),
		arp: path.join(dir, 'arp'),
		leases: path.join(dir, 'dhcp.leases'),
		acct: path.join(dir, 'nf_conntrack_acct'),
		apReport: path.join(dir, 'prism-ap')
	};
	for (const key of ['prism', 'firewall', 'openclash']) {
		if (!opts.absent || !opts.absent.includes(key))
			fs.writeFileSync(files[key], '');
	}
	fs.writeFileSync(files.route, opts.route !== undefined ? opts.route : ROUTE);
	fs.writeFileSync(files.conntrack, opts.conntrack !== undefined ? opts.conntrack : '');
	fs.writeFileSync(files.arp, opts.arp !== undefined ? opts.arp : '');
	fs.writeFileSync(files.leases, opts.leases !== undefined ? opts.leases : '');
	fs.writeFileSync(files.acct, opts.acct !== undefined ? opts.acct : '1\n');
	const pingFixture = path.join(dir, 'ping.txt');
	fs.writeFileSync(pingFixture, opts.ping !== undefined ? opts.ping : PING_OK);

	const body = SCRIPT
		.replace('. /usr/share/libubox/jshn.sh', `. "${jshn}"`)
		.replace(/^state_dir=.*$/m, `state_dir="${stateDir}"`)
		.replace(/^prism_config=.*$/m, `prism_config="${files.prism}"`)
		.replace(/^firewall_config=.*$/m, `firewall_config="${files.firewall}"`)
		.replace(/^firewall_init=.*$/m, `firewall_init="${dir}/no-init"`)
		.replace(/^openclash_config=.*$/m, `openclash_config="${files.openclash}"`)
		.replace(/^route_file=.*$/m, `route_file="${files.route}"`)
		.replace(/^conntrack_file=.*$/m, `conntrack_file="${files.conntrack}"`)
		.replace(/^arp_file=.*$/m, `arp_file="${files.arp}"`)
		.replace(/^leases_file=.*$/m, `leases_file="${files.leases}"`)
		.replace(/^acct_file=.*$/m, `acct_file="${files.acct}"`)
		.replace(/^ap_report_dir=.*$/m, `ap_report_dir="${files.apReport}"`);
	assert.notEqual(body, SCRIPT, 'script paths rewritten');
	const script = path.join(dir, 'luci.prism_dashboard');
	fs.writeFileSync(script, body, { mode: 0o755 });

	const logs = {
		curl: path.join(dir, 'curl.log'),
		ping: path.join(dir, 'ping.log'),
		fw4: path.join(dir, 'fw4.log')
	};
	const env = (extra = {}) => ({
		...process.env,
		PATH: bin + ':' + process.env.PATH,
		UCI_DIR: uciDir,
		CURL_DIR: curlDir,
		CURL_LOG: logs.curl,
		PING_LOG: logs.ping,
		PING_FIXTURE: pingFixture,
		FW4_LOG: logs.fw4,
		FW4_COUNT: path.join(dir, 'fw4-count'),
		...extra
	});
	const callRaw = (method, payload = {}, extraEnv = {}) => execFileSync(
		SH, [script, 'call', method],
		{ input: JSON.stringify(payload), encoding: 'utf8', env: env(extraEnv) });
	const call = (method, payload, extraEnv) =>
		JSON.parse(callRaw(method, payload, extraEnv));
	const list = () => JSON.parse(execFileSync(SH, [script, 'list'],
		{ encoding: 'utf8', env: env() }));
	const readSide = (side) => {
		const out = {};
		const sideDir = path.join(uciDir, side);
		for (const name of fs.readdirSync(sideDir).sort()) {
			const value = fs.readFileSync(path.join(sideDir, name), 'utf8');
			const first = name.indexOf('.');
			const config = name.slice(0, first);
			const rest = name.slice(first + 1);
			if (!out[config]) out[config] = {};
			const second = rest.indexOf('.');
			if (second < 0) {
				out[config][rest] = { type: value, options: {} };
			} else {
				const section = rest.slice(0, second);
				const option = rest.slice(second + 1);
				if (!out[config][section])
					out[config][section] = { type: '', options: {} };
				out[config][section].options[option] = value;
			}
		}
		return out;
	};
	const readState = () => ({
		working: readSide('working'), committed: readSide('committed')
	});
	const seed = (config, section, type, options = {}, stagedOnly = false) => {
		const sides = stagedOnly ? ['working'] : ['working', 'committed'];
		for (const side of sides) {
			const sideDir = path.join(uciDir, side);
			fs.writeFileSync(path.join(sideDir, config + '.' + section), type);
			for (const [k, v] of Object.entries(options))
				fs.writeFileSync(
					path.join(sideDir, config + '.' + section + '.' + k), v);
		}
	};
	const seedZones = () => {
		seed('firewall', '@zone[0]', 'zone', { name: 'lan' });
		seed('firewall', '@zone[1]', 'zone', { name: 'wan' });
	};
	const setCurl = (port, urlPath, body, code = 200) => {
		const base = path.join(curlDir, port + urlPath.replace(/\//g, '_'));
		fs.writeFileSync(base + '.body',
			typeof body === 'string' ? body : JSON.stringify(body));
		fs.writeFileSync(base + '.code', String(code));
	};
	const logLines = (file) => fs.existsSync(file)
		? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [];
	const argsLog = (file) => {
		const entries = [];
		let current = null;
		for (const line of logLines(file)) {
			const parts = line.split('\t');
			if (parts[0] === 'ARGS') {
				current = { args: parts.slice(1), stdin: '' };
				entries.push(current);
			} else if (parts[0] === 'STDIN' && current) {
				current.stdin = parts.slice(1).join('\t');
			}
		}
		return entries;
	};
	return {
		dir, stateDir, files, call, callRaw, list, seed, seedZones, setCurl,
		readState, pingFixture,
		curlLog: () => argsLog(logs.curl),
		pingLog: () => argsLog(logs.ping).map((e) => e.args),
		fw4Log: () => logLines(logs.fw4)
	};
}

const MAC = 'aa:bb:cc:dd:ee:ff';

test('list declares the nine methods; ACL splits read/write; menu depends on it', () => {
	const b = backend();
	assert.deepEqual(Object.keys(b.list()).sort(), [
		'ap_stations', 'block_list', 'block_set', 'client_traffic', 'egress_ip',
		'gateway_latency', 'openclash_status', 'remark_list', 'remark_set'
	]);
	const acl = JSON.parse(fs.readFileSync(path.join(ROOT,
		'root/usr/share/rpcd/acl.d/luci-theme-prism-dashboard.json'),
		'utf8'))['luci-theme-prism-dashboard'];
	assert.deepEqual(acl.read.ubus['luci.prism_dashboard'].sort(), [
		'ap_stations', 'block_list', 'client_traffic', 'egress_ip',
		'gateway_latency', 'openclash_status', 'remark_list']);
	assert.deepEqual(acl.write.ubus['luci.prism_dashboard'].sort(), [
		'block_set', 'remark_set']);
	const menu = JSON.parse(fs.readFileSync(path.join(ROOT,
		'root/usr/share/luci/menu.d/luci-theme-prism.json'), 'utf8'));
	assert.ok(menu['admin/status/prism-dashboard'].depends.acl
		.includes('luci-theme-prism-dashboard'));
	assert.deepEqual(b.call('nope'), { error: 'invalid' });
});

test('block_set creates the named lan->wan DROP rule, reloads fw4, lists and removes it', () => {
	const b = backend();
	b.seedZones();
	assert.deepEqual(b.call('block_list'), { blocked: [], count: 0 });
	assert.deepEqual(b.call('block_set', { mac: 'AA-BB-CC-DD-EE-FF', blocked: true }),
		{ mac: MAC, blocked: true, changed: true });
	const rule = b.readState().committed.firewall.prism_block_aabbccddeeff;
	assert.deepEqual(rule, {
		type: 'rule',
		options: {
			name: 'prism_block_aabbccddeeff', src: 'lan', dest: 'wan',
			proto: 'all', target: 'DROP', src_mac: MAC, enabled: '1'
		}
	});
	assert.deepEqual(b.fw4Log(), ['check', 'reload']);
	assert.deepEqual(b.call('block_list'), { blocked: [MAC], count: 1 });
	/* idempotent: no second fw4 run */
	assert.deepEqual(b.call('block_set', { mac: MAC, blocked: '1' }),
		{ mac: MAC, blocked: true, changed: false });
	assert.deepEqual(b.fw4Log(), ['check', 'reload']);
	assert.deepEqual(b.call('block_set', { mac: 'aabbccddeeff', blocked: false }),
		{ mac: MAC, blocked: false, changed: true });
	assert.equal(b.readState().committed.firewall.prism_block_aabbccddeeff, undefined);
	assert.deepEqual(b.call('block_list'), { blocked: [], count: 0 });
	assert.deepEqual(b.call('block_set', { mac: MAC, blocked: 0 }),
		{ mac: MAC, blocked: false, changed: false });
});

test('MAC whitelist rejects multicast, broadcast, zero and injection attempts', () => {
	const b = backend();
	b.seedZones();
	for (const mac of ['01:00:5e:00:00:01', 'ff:ff:ff:ff:ff:ff',
		'00:00:00:00:00:00', 'aa:bb:cc:dd:ee', 'aa:bb:cc:dd:ee:fg',
		'aa:bb:cc:dd:ee:ff; reboot', '$(reboot)', '', 'aa bb cc dd ee ff']) {
		assert.deepEqual(b.call('block_set', { mac, blocked: true }),
			{ error: 'invalid_mac' }, mac);
		assert.deepEqual(b.call('remark_set', { mac, note: 'x' }),
			{ error: 'invalid_mac' }, mac);
	}
	assert.deepEqual(b.call('block_set', { mac: MAC, blocked: 'yes' }),
		{ error: 'invalid_blocked' });
	assert.deepEqual(b.call('block_list'), { blocked: [], count: 0 });
	assert.deepEqual(b.fw4Log(), []);
});

test('block_set refuses staged firewall changes, missing zones and name conflicts', () => {
	const staged = backend();
	staged.seedZones();
	staged.seed('firewall', 'someone_elses', 'rule', { name: 'x' }, true);
	assert.deepEqual(staged.call('block_set', { mac: MAC, blocked: true }),
		{ error: 'staged_changes' });
	assert.equal(staged.readState().committed.firewall.prism_block_aabbccddeeff,
		undefined);

	const noZone = backend();
	noZone.seed('firewall', '@zone[0]', 'zone', { name: 'lan' });
	assert.deepEqual(noZone.call('block_set', { mac: MAC, blocked: true }),
		{ error: 'zone_missing' });

	const conflict = backend();
	conflict.seedZones();
	conflict.seed('firewall', 'prism_block_aabbccddeeff', 'redirect',
		{ name: 'mine' });
	assert.deepEqual(conflict.call('block_set', { mac: MAC, blocked: true }),
		{ error: 'conflict' });
	assert.equal(conflict.readState().committed.firewall
		.prism_block_aabbccddeeff.type, 'redirect');
	assert.deepEqual(conflict.call('block_list'), { blocked: [], count: 0 },
		'a foreign section with our name is not listed as blocked');
});

test('fw4 check / commit failures leave UCI untouched; reload failure rolls back', () => {
	const checkFail = backend();
	checkFail.seedZones();
	assert.deepEqual(
		checkFail.call('block_set', { mac: MAC, blocked: true },
			{ FW4_FAIL_CHECK: '1' }),
		{ error: 'firewall_check_failed' });
	assert.equal(checkFail.readState().committed.firewall
		.prism_block_aabbccddeeff, undefined);
	assert.deepEqual(checkFail.call('block_list'), { blocked: [], count: 0 });

	const commitFail = backend();
	commitFail.seedZones();
	assert.deepEqual(
		commitFail.call('block_set', { mac: MAC, blocked: true },
			{ UCI_FAIL_COMMIT: 'firewall' }),
		{ error: 'state' });
	assert.equal(commitFail.readState().working.firewall
		.prism_block_aabbccddeeff, undefined, 'staged rule reverted');

	const reloadFail = backend();
	reloadFail.seedZones();
	assert.deepEqual(
		reloadFail.call('block_set', { mac: MAC, blocked: true },
			{ FW4_FAIL_RELOAD_ONCE: '1' }),
		{ error: 'reload_failed', mac: MAC, rolled_back: true });
	assert.equal(reloadFail.readState().committed.firewall
		.prism_block_aabbccddeeff, undefined, 'rule rolled back');
	assert.deepEqual(reloadFail.fw4Log(), ['check', 'reload', 'reload'],
		'rollback reloads fw4 again');
	/* and a retry then succeeds */
	assert.deepEqual(reloadFail.call('block_set', { mac: MAC, blocked: true }),
		{ mac: MAC, blocked: true, changed: true });
	/* unblocking with a failing reload restores the rule */
	assert.deepEqual(
		reloadFail.call('block_set', { mac: MAC, blocked: false },
			{ FW4_FAIL_RELOAD: '1' }),
		{ error: 'reload_failed', mac: MAC, rolled_back: true });
	assert.ok(reloadFail.readState().committed.firewall
		.prism_block_aabbccddeeff, 'rule restored after failed unblock');
	assert.deepEqual(reloadFail.call('block_list'), { blocked: [MAC], count: 1 });
});

test('gateway latency pings the lowest-metric default gateway once, then caches', () => {
	const b = backend();
	const r = b.call('gateway_latency');
	assert.equal(r.available, true);
	assert.equal(r.gateway, '192.168.1.1');
	assert.equal(r.latency_ms, 0.42);
	assert.equal(r.samples, 3);
	assert.equal(r.received, 3);
	assert.equal(r.cached, false);
	assert.equal(r.error, '');
	assert.deepEqual(b.pingLog(), [['-c', '3', '-W', '1', '192.168.1.1']],
		'fixed ping parameters');
	const again = b.call('gateway_latency');
	assert.equal(again.cached, true);
	assert.equal(again.latency_ms, 0.42);
	assert.equal(b.pingLog().length, 1, 'cache rate-limits ping');
	/* expire the cache: next call samples again */
	const cache = path.join(b.stateDir, 'gateway.cache');
	fs.writeFileSync(cache, fs.readFileSync(cache, 'utf8')
		.replace(/checked_at=\d+/, 'checked_at=1'));
	assert.equal(b.call('gateway_latency').cached, false);
	assert.equal(b.pingLog().length, 2);
});

test('gateway latency reports no-reply and no-gateway honestly', () => {
	const none = backend({ ping: PING_NONE });
	const r = none.call('gateway_latency');
	assert.deepEqual(
		{ a: r.available, e: r.error, l: r.latency_ms, n: r.received },
		{ a: false, e: 'no_reply', l: -1, n: 0 });

	const iputils = backend({ ping: PING_IPUTILS });
	const r2 = iputils.call('gateway_latency');
	assert.equal(r2.available, true);
	assert.equal(r2.latency_ms, 1.25);
	assert.equal(r2.received, 2);

	const noRoute = backend({ route: 'Iface\tDestination\tGateway\n' });
	const r3 = noRoute.call('gateway_latency');
	assert.deepEqual(
		{ a: r3.available, e: r3.error, g: r3.gateway },
		{ a: false, e: 'no_gateway', g: '' });
	assert.deepEqual(noRoute.pingLog(), [], 'no gateway, no ping');
});

test('egress_ip probes bound to the WAN device, validates and caches', () => {
	const b = backend();
	b.setCurl('ddns.oray.com', '/checkip',
		'<html>Current IP Address: 120.235.18.42</html>');
	const r = b.call('egress_ip');
	assert.deepEqual(
		{ a: r.available, ip: r.ipv4, c: r.cached, e: r.error },
		{ a: true, ip: '120.235.18.42', c: false, e: '' });
	const args = b.curlLog()[0].args;
	assert.ok(args.includes('--interface') &&
		args[args.indexOf('--interface') + 1] === 'eth0',
		'probe is bound to the default-route device');
	assert.ok(args.includes('--noproxy') && args.includes('--ipv4'),
		'proxy environment bypassed, IPv4 forced');
	assert.equal(args[args.length - 1], 'https://ddns.oray.com/checkip');
	const again = b.call('egress_ip');
	assert.equal(again.cached, true);
	assert.equal(again.ipv4, '120.235.18.42');
	assert.equal(b.curlLog().length, 1, 'cache rate-limits the probe');
	/* expired cache + failing endpoints: last known address is
	   kept and labelled with the probe error, never replaced by
	   a CGNAT/private address from a bogus reply */
	const cache = path.join(b.stateDir, 'egress.cache');
	fs.writeFileSync(cache, fs.readFileSync(cache, 'utf8')
		.replace(/checked_at=\d+/, 'checked_at=1')
		.replace(/attempted_at=\d+/, 'attempted_at=1'));
	b.setCurl('ddns.oray.com', '/checkip',
		'<html>Current IP Address: 100.64.23.18</html>');
	const stale = b.call('egress_ip');
	assert.deepEqual(
		{ a: stale.available, ip: stale.ipv4, e: stale.error },
		{ a: true, ip: '120.235.18.42', e: 'probe_failed' },
		'CGNAT reply rejected, stale egress kept');
});

test('egress_ip reports no-route and probe failure honestly', () => {
	const noRoute = backend({ route: 'Iface\tDestination\tGateway\n' });
	const r = noRoute.call('egress_ip');
	assert.deepEqual(
		{ a: r.available, ip: r.ipv4, e: r.error },
		{ a: false, ip: '', e: 'no_route' });
	assert.deepEqual(noRoute.curlLog(), [], 'no route, no probe');

	const down = backend();
	const r2 = down.call('egress_ip');
	assert.deepEqual(
		{ a: r2.available, ip: r2.ipv4, e: r2.error },
		{ a: false, ip: '', e: 'probe_failed' });
	const again = down.call('egress_ip');
	assert.equal(again.cached, true, 'failed probe is rate-limited');
	assert.equal(down.curlLog().length, 5,
		'all five fixed endpoints tried exactly once');
});

const SECRET = 's3cr3t-dashboard-value';
function seedOpenClash(b, options = {}) {
	b.seed('openclash', 'config', 'openclash', {
		enable: '1', cn_dashboard_port: '9090',
		dashboard_password: SECRET, proxy_mode: 'rule', en_mode: 'fake-ip',
		...options
	});
}
const PROXIES = {
	proxies: {
		GLOBAL: { name: 'GLOBAL', type: 'Selector', now: '🚀 节点选择',
			all: ['🚀 节点选择', 'DIRECT'], history: [] },
		'🚀 节点选择': { name: '🚀 节点选择', type: 'Selector',
			now: '🇭🇰 香港 01', all: ['🇭🇰 香港 01', '🇯🇵 日本 01'],
			history: [{ time: 't', delay: 95 }] },
		'♻️ 自动选择': { name: '♻️ 自动选择', type: 'URLTest',
			now: '🇯🇵 日本 01', all: ['🇯🇵 日本 01'],
			history: [{ time: 't', delay: 0 }] },
		'🇭🇰 香港 01': { name: '🇭🇰 香港 01', type: 'Shadowsocks',
			history: [{ time: 't', delay: 120 }, { time: 't', delay: 88 }] },
		'🇯🇵 日本 01': { name: '🇯🇵 日本 01', type: 'Trojan',
			history: [{ time: 't', delay: 60 }] },
		DIRECT: { name: 'DIRECT', type: 'Direct', history: [] }
	}
};
const CONNECTIONS = {
	downloadTotal: 123456789, uploadTotal: 987654,
	connections: [
		{ metadata: { host: 'www.youtube.com', sourceIP: '192.168.100.23' },
			download: 5000000, upload: 200000, rule: 'DomainSuffix',
			rulePayload: 'youtube.com', chains: ['🇭🇰 香港 01', '🚀 节点选择'] },
		{ metadata: { host: 'www.youtube.com', sourceIP: '192.168.100.31' },
			download: 3000000, upload: 100000, rule: 'DomainSuffix',
			rulePayload: 'youtube.com', chains: ['🇭🇰 香港 01', '🚀 节点选择'] },
		{ metadata: { host: 'api.github.com', sourceIP: '192.168.100.23' },
			download: 400000, upload: 900000, rule: 'GeoSite',
			rulePayload: 'github', chains: ['🇯🇵 日本 01', '♻️ 自动选择'] },
		{ metadata: { host: '', sourceIP: '192.168.100.20' },
			download: 1000, upload: 1000, rule: 'Match', rulePayload: '',
			chains: ['DIRECT'] }
	]
};

test('openclash_status resolves node/delay and distributions; secret never leaves', () => {
	const b = backend();
	seedOpenClash(b);
	b.setCurl(9090, '/proxies', PROXIES);
	b.setCurl(9090, '/connections', CONNECTIONS);
	const raw = b.callRaw('openclash_status');
	assert.ok(!raw.includes(SECRET), 'secret must not be in the reply');
	const r = JSON.parse(raw);
	assert.equal(r.present, true);
	assert.equal(r.available, true);
	assert.equal(r.enabled, true);
	assert.equal(r.error, '');
	assert.equal(r.node, '🇭🇰 香港 01');
	assert.equal(r.node_type, 'Shadowsocks');
	assert.equal(r.delay_ms, 88, 'latest history delay of the leaf node');
	assert.equal(r.delay, 88);
	assert.equal(r.proxy_mode, 'rule');
	assert.equal(r.controller_port, 9090);
	assert.equal(r.connections, 4);
	assert.equal(r.ip_connections, 1);
	assert.equal(r.connections_available, true);
	assert.equal(r.download_total, 123456789);
	assert.equal(r.upload_total, 987654);
	assert.deepEqual(r.groups.map((g) => g.name),
		['GLOBAL', '🚀 节点选择', '♻️ 自动选择']);
	assert.equal(r.groups[2].delay_ms, -1, 'history delay 0 means failed test');
	assert.deepEqual(r.domains, [
		{ host: 'www.youtube.com', count: 2 },
		{ host: 'api.github.com', count: 1 }
	]);
	assert.deepEqual(r.rules, [
		{ rule: 'DomainSuffix', count: 2 },
		{ rule: 'GeoSite', count: 1 },
		{ rule: 'Match', count: 1 }
	]);
	assert.deepEqual(r.outbounds, [
		{ name: '🇭🇰 香港 01', count: 2 },
		{ name: 'DIRECT', count: 1 },
		{ name: '🇯🇵 日本 01', count: 1 }
	]);
	assert.deepEqual(r.apps, [
		{ host: 'www.youtube.com', down: 8000000, up: 300000,
			connections: 2, clients: 2, rule: 'DomainSuffix',
			outbound: '🇭🇰 香港 01' },
		{ host: 'api.github.com', down: 400000, up: 900000,
			connections: 1, clients: 1, rule: 'GeoSite',
			outbound: '🇯🇵 日本 01' }
	], 'per-host DPI aggregates, empty host excluded');
	const calls = b.curlLog();
	assert.deepEqual(calls.map((c) => c.args[c.args.length - 1]),
		['http://127.0.0.1:9090/proxies', 'http://127.0.0.1:9090/connections'],
		'loopback controller only');
	for (const c of calls) {
		assert.ok(!c.args.join(' ').includes(SECRET),
			'secret must not be in curl argv');
		assert.ok(c.stdin.includes('Authorization: Bearer ' + SECRET),
			'secret sent via curl config on stdin');
	}
});

test('openclash_status: not installed, disabled, auth failure, unreachable', () => {
	const absent = backend({ absent: ['openclash'] });
	const r0 = absent.call('openclash_status');
	assert.deepEqual(
		{ p: r0.present, a: r0.available, e: r0.error, n: r0.node, d: r0.delay_ms },
		{ p: false, a: false, e: 'not_installed', n: '', d: -1 });
	assert.deepEqual(r0.groups, []);
	assert.deepEqual(r0.domains, []);
	assert.deepEqual(absent.curlLog(), []);

	const disabled = backend();
	seedOpenClash(disabled, { enable: '0' });
	const r1 = disabled.call('openclash_status');
	assert.deepEqual(
		{ p: r1.present, a: r1.available, e: r1.error },
		{ p: true, a: false, e: 'disabled' });
	assert.deepEqual(disabled.curlLog(), [], 'disabled: controller not queried');

	const auth = backend();
	seedOpenClash(auth);
	auth.setCurl(9090, '/proxies', '{"message":"Unauthorized"}', 401);
	const raw = auth.callRaw('openclash_status');
	assert.ok(!raw.includes(SECRET));
	assert.equal(JSON.parse(raw).error, 'auth_failed');
	assert.equal(JSON.parse(raw).available, false);

	const down = backend();
	seedOpenClash(down);
	const r3 = down.call('openclash_status');
	assert.equal(r3.error, 'unreachable');
	assert.equal(r3.available, false);
	assert.deepEqual(r3.domains, [], 'no fabricated distribution');
});

test('openclash_status falls back across UCI port options and survives /connections failure', () => {
	const b = backend();
	/* cn_dashboard_port points at something that is not a controller,
	   the legacy cn_port is the real one */
	seedOpenClash(b, { cn_dashboard_port: '7890', cn_port: '9091' });
	b.setCurl(7890, '/proxies', '<html>proxy</html>', 200);
	b.setCurl(9091, '/proxies', PROXIES);
	b.setCurl(9091, '/connections', 'boom', 500);
	const r = b.call('openclash_status');
	assert.equal(r.available, true);
	assert.equal(r.controller_port, 9091);
	assert.equal(r.node, '🇭🇰 香港 01');
	assert.equal(r.connections_available, false);
	assert.equal(r.download_total, -1);
	assert.deepEqual(r.domains, []);
});

test('openclash_status: cn_port wins, wrong-port 403 does not abort, host fallbacks aggregate', () => {
	const b = backend();
	/* cn_port is the documented API port; a stale cn_dashboard_port
	   points at a service answering 403 — the search must continue */
	seedOpenClash(b, { cn_port: '9092', cn_dashboard_port: '7890' });
	b.setCurl(9092, '/proxies', '{"message":"Forbidden"}', 403);
	b.setCurl(7890, '/proxies', '<html>proxy</html>', 200);
	b.setCurl(9090, '/proxies', PROXIES);
	b.setCurl(9090, '/connections', {
		downloadTotal: 9000, uploadTotal: 900,
		connections: [
			/* TUN/redir: host empty, sniffed name present */
			{ metadata: { host: '', sniffHost: 'www.youtube.com',
				destinationIP: '142.250.0.1', sourceIP: '192.168.100.23' },
				download: 5000, upload: 500, rule: 'DomainSuffix',
				rulePayload: 'youtube.com', chains: ['DIRECT'] },
			/* no host/sniff: DomainSuffix payload is the name */
			{ metadata: { host: '', sniffHost: '',
				destinationIP: '140.82.0.1', sourceIP: '192.168.100.23' },
				download: 3000, upload: 300, rule: 'DomainSuffix',
				rulePayload: 'github.com', chains: ['DIRECT'] },
			/* IP-only: aggregates by destination IP */
			{ metadata: { host: '', sniffHost: '',
				destinationIP: '8.8.8.8', sourceIP: '192.168.100.31' },
				download: 1000, upload: 100, rule: 'Match',
				rulePayload: '', chains: ['DIRECT'] },
			/* fake-ip style: host present, destinationIP empty --
			   empty fields must not misalign/drop the whole list
			   (real jsonfilter prints no line for "") */
			{ metadata: { host: 'weixin.qq.com', sniffHost: '',
				destinationIP: '', sourceIP: '192.168.100.31' },
				download: 500, upload: 50, rule: 'DomainSuffix',
				rulePayload: 'qq.com', chains: ['DIRECT'] }
		]
	});
	const r = b.call('openclash_status');
	assert.equal(r.available, true, '403 on a wrong port must not hide the controller');
	assert.equal(r.controller_port, 9090);
	assert.equal(r.connections, 4);
	assert.equal(r.ip_connections, 2, 'host+sniff both empty counts as IP connection');
	assert.deepEqual(r.apps.map((a) => a.host),
		['www.youtube.com', 'github.com', '8.8.8.8', 'weixin.qq.com'],
		'sniffHost, rule payload and destination IP fallbacks, by bytes');
});

test('remarks round-trip through prism UCI, clear on empty, validate input', () => {
	const b = backend();
	assert.deepEqual(b.call('remark_list'), { remarks: {}, count: 0 });
	const note = '客厅电视 "大" \\ 备注';
	assert.deepEqual(b.call('remark_set', { mac: 'AA:BB:CC:DD:EE:FF', note }),
		{ mac: MAC, note, changed: true });
	assert.equal(b.readState().committed.prism.remarks
		.options.mac_aabbccddeeff, note);
	assert.deepEqual(b.call('remark_set', { mac: MAC, note }),
		{ mac: MAC, note, changed: false }, 'idempotent');
	b.call('remark_set', { mac: '12:22:33:44:55:66', note: '手机' });
	assert.deepEqual(b.call('remark_list'), {
		remarks: { [MAC]: note, '12:22:33:44:55:66': '手机' }, count: 2
	});
	assert.deepEqual(b.call('remark_set', { mac: MAC, note: '  ' }),
		{ mac: MAC, note: '', changed: true }, 'empty note clears');
	assert.deepEqual(b.call('remark_list'),
		{ remarks: { '12:22:33:44:55:66': '手机' }, count: 1 });
	assert.deepEqual(b.call('remark_set', { mac: MAC, note: 'a\nb' }),
		{ error: 'invalid_note' });
	assert.deepEqual(b.call('remark_set', { mac: MAC, note: '备'.repeat(100) }),
		{ error: 'invalid_note' }, 'byte length cap');
	const staged = backend();
	staged.seed('prism', 'dashboard', 'dashboard', { hero: '1' }, true);
	assert.deepEqual(staged.call('remark_set', { mac: MAC, note: 'x' }),
		{ error: 'staged_changes' });
});

test('oversized RPC input is rejected before parsing', () => {
	const b = backend();
	assert.deepEqual(
		b.call('remark_set', { mac: MAC, note: 'x'.repeat(9000) }),
		{ error: 'invalid' });
});


test('client_traffic aggregates conntrack accounting per MAC and enables acct', () => {
	const b = backend({
		acct: '0\n',
		arp: 'IP address       HW type     Flags       HW address            Mask     Device\n' +
			'192.168.100.23   0x1         0x2         A6:83:E7:2C:91:0F     *        br-lan\n',
		leases: '1893456000 e4:c7:67:12:7d:c4 192.168.100.20 DESKTOP *\n',
		conntrack:
			'ipv4     2 tcp      6 431999 ESTABLISHED src=192.168.100.23 dst=1.2.3.4 sport=51000 dport=443 packets=100 bytes=10000 src=1.2.3.4 dst=192.168.100.23 sport=443 dport=51000 packets=200 bytes=90000 [ASSURED] mark=0 use=2\n' +
			'ipv4     2 udp      17 29 src=8.8.8.8 dst=192.168.100.20 sport=53 dport=53000 packets=1 bytes=100 src=192.168.100.20 dst=8.8.8.8 sport=53000 dport=53 packets=1 bytes=60 [ASSURED] mark=0 use=2\n' +
			'ipv4     2 tcp      6 100 TIME_WAIT src=172.17.0.2 dst=5.6.7.8 sport=40000 dport=80 packets=1 bytes=500 src=5.6.7.8 dst=172.17.0.2 sport=80 dport=40000 packets=1 bytes=700 mark=0 use=2\n'
	});
	const r = b.call('client_traffic');
	assert.equal(r.available, true);
	assert.equal(r.source, 'conntrack');
	assert.deepEqual(r.columns, ['mac', 'rx_bytes', 'tx_bytes']);
	assert.deepEqual(r.data, [
		['a6:83:e7:2c:91:0f', 90000, 10000],
		['e4:c7:67:12:7d:c4', 100, 60]
	], 'rx=download tx=upload; unmapped docker IP excluded');
	assert.equal(fs.readFileSync(b.files.acct, 'utf8'), '1\n',
		'accounting switch turned on');
	const again = b.call('client_traffic');
	assert.deepEqual(again.data, r.data, 'short cache serves the same sample');
});

test('client_traffic reports unavailable when accounting bytes are absent', () => {
	const b = backend({
		conntrack: 'ipv4     2 tcp      6 100 ESTABLISHED src=192.168.100.23 dst=1.2.3.4 sport=1 dport=443 [ASSURED] mark=0 use=2\n'
	});
	const r = b.call('client_traffic');
	assert.equal(r.available, false);
	assert.deepEqual(r.data, []);
});

test('ap_stations returns fresh downstream AP reports, drops stale/invalid', () => {
	const b = backend();
	assert.deepEqual(b.call('ap_stations').aps, [], 'no reports yet');
	assert.equal(b.call('ap_stations').available, false);
	fs.mkdirSync(b.files.apReport, { recursive: true });
	const now = Math.floor(Date.now() / 1000);
	fs.writeFileSync(path.join(b.files.apReport, 'xiaomi-ap.tsv'),
		`#at=${now - 7} ap=xiaomi-ap\n` +
		'a6:83:e7:2c:91:0f\tHome-5G\t5g\t-58\twifi6\n' +
		'not-a-mac\tHome\t2g\t-70\n' +
		'aa:bb:cc:dd:ee:ff\tHome\t9g\t-999\n');
	fs.writeFileSync(path.join(b.files.apReport, 'old-ap.tsv'),
		`#at=${now - 999} ap=old-ap\n` +
		'aa:bb:cc:dd:ee:01\tHome\t2g\t-60\n');
	const r = b.call('ap_stations');
	assert.equal(r.available, true);
	assert.equal(r.aps.length, 1, 'stale report dropped');
	assert.equal(r.aps[0].name, 'xiaomi-ap');
	assert.ok(r.aps[0].age >= 7 && r.aps[0].age <= 30);
	assert.deepEqual(r.aps[0].stations, [
		{ mac: 'a6:83:e7:2c:91:0f', ssid: 'Home-5G', band: '5g', signal: -58, gen: 'wifi6' },
		{ mac: 'aa:bb:cc:dd:ee:ff', ssid: 'Home', band: '', signal: '', gen: '' }
	], 'invalid mac dropped; bad band/signal blanked, not invented');
	/* clock stepped backwards after the CGI wrote the report:
	 * #at is in the future but the file was just written, so the
	 * live report must not be dropped (real-device: dashboard
	 * stayed all-wired/unknown despite collect+once OK) */
	fs.writeFileSync(path.join(b.files.apReport, 'xiaomi-ap.tsv'),
		`#at=${now + 3600} ap=xiaomi-ap\n` +
		'68:ab:bc:a6:05:ba\tRedMi\t2g\t-37\n');
	const future = b.call('ap_stations');
	assert.equal(future.aps.length, 1, 'future-dated fresh report kept');
	assert.ok(future.aps[0].age >= 0 && future.aps[0].age <= 30,
		'age judged by mtime, not the future header');
	assert.equal(future.aps[0].stations[0].mac, '68:ab:bc:a6:05:ba');
});

test('ap-report CGI requires the token and validates every line', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-ap-cgi-'));
	const bin = path.join(dir, 'bin');
	fs.mkdirSync(bin);
	/* uci stub: only prism.ap_report.token exists */
	fs.writeFileSync(path.join(bin, 'uci'),
		'#!/bin/sh\n[ "$3" = prism.ap_report.token ] && ' +
		'{ echo testtoken0123456789abcdef; exit 0; }\nexit 1\n',
		{ mode: 0o755 });
	const reportDir = path.join(dir, 'prism-ap');
	const cgi = fs.readFileSync(
		path.join(ROOT, 'root/www/cgi-bin/prism-ap-report'), 'utf8')
		.replace(/^report_dir=.*$/m, `report_dir="${reportDir}"`);
	const script = path.join(dir, 'prism-ap-report');
	fs.writeFileSync(script, cgi, { mode: 0o755 });
	const run = (env, body) => execFileSync(SH, [script], {
		input: body, encoding: 'utf8',
		env: { ...process.env, PATH: bin + ':' + process.env.PATH,
			REQUEST_METHOD: 'POST', QUERY_STRING: 'ap=xiaomi-ap',
			CONTENT_LENGTH: String(Buffer.byteLength(body)),
			HTTP_AUTHORIZATION: '', HTTP_X_PRISM_TOKEN: '', ...env }
	});
	const body = 'A6:83:E7:2C:91:0F\tHome-5G\t5g\t-58\n' +
		'junk line\n' +
		'aa:bb:cc:dd:ee:ff\tHome\t2g\t-70\n' +
		'a6:83:e7:2c:91:0f\tDupe\t5g\t-40\n';
	assert.match(run({}, body), /403 Forbidden/, 'no token header rejected');
	assert.match(run({ HTTP_AUTHORIZATION: 'Bearer wrong' }, body),
		/403 Forbidden/, 'wrong Bearer token rejected');
	assert.match(run({ HTTP_AUTHORIZATION: 'testtoken0123456789abcdef' }, body),
		/403 Forbidden/, 'bare token without Bearer scheme rejected');
	assert.ok(!fs.existsSync(path.join(reportDir, 'xiaomi-ap.tsv')),
		'rejected reports write nothing');
	/* uhttpd only forwards whitelisted headers to CGI, so the AP
	 * script must send Authorization: Bearer — a custom X- header
	 * never arrives and every report 403s (real-device bug). */
	const apScript = fs.readFileSync(path.join(ROOT,
		'htdocs/luci-static/prism/ap-report.sh'), 'utf8');
	assert.match(apScript, /Authorization: Bearer \$TOKEN/,
		'AP script sends the token as Authorization: Bearer');
	assert.doesNotMatch(apScript, /X-Prism-Token: \$TOKEN/,
		'AP script must not send the token in a custom X- header');
	assert.match(run({ HTTP_AUTHORIZATION:
		'Bearer testtoken0123456789abcdef' }, body), /200 OK[\s\S]*ok 2/,
		'correct Bearer token accepted, reply carries station count');
	const saved = fs.readFileSync(path.join(reportDir, 'xiaomi-ap.tsv'), 'utf8');
	assert.match(saved, /^#at=\d+ ap=xiaomi-ap\n/);
	assert.deepEqual(saved.trim().split('\n').slice(1), [
		'a6:83:e7:2c:91:0f\tHome-5G\t5g\t-58\t',
		'aa:bb:cc:dd:ee:ff\tHome\t2g\t-70'
	], 'macs normalised, junk and duplicates dropped');
	assert.match(run({ HTTP_X_PRISM_TOKEN: 'testtoken0123456789abcdef' }, body),
		/200 OK/, 'legacy X-Prism-Token still accepted where forwarded');
	/* BusyBox wget omits Content-Length for an empty --post-data;
	 * an empty report (clear the list) must not 400. */
	assert.match(run({ HTTP_AUTHORIZATION:
		'Bearer testtoken0123456789abcdef', CONTENT_LENGTH: '' }, ''),
		/200 OK/, 'empty body without Content-Length accepted');
	assert.equal(fs.readFileSync(path.join(reportDir, 'xiaomi-ap.tsv'),
		'utf8').trim().split('\n').length, 1,
		'empty report clears the station list');
	assert.match(run({ HTTP_AUTHORIZATION:
		'Bearer testtoken0123456789abcdef', CONTENT_LENGTH: 'junk' }, ''),
		/400 Bad Request/, 'non-numeric Content-Length still rejected');
	/* uclient-fetch (the only sender on a stock AP; its wget is a
	 * symlink to it) always POSTs chunked with NO Content-Length
	 * header, so uhttpd leaves CONTENT_LENGTH unset while relaying
	 * the de-chunked body on stdin. Trusting CONTENT_LENGTH read
	 * an empty body: real device collect=8, stored list empty,
	 * then 400 count mismatch once &n= was declared. The CGI must
	 * read stdin to EOF (capped) when the length is missing/zero. */
	assert.match(run({ HTTP_AUTHORIZATION:
		'Bearer testtoken0123456789abcdef', CONTENT_LENGTH: '',
		QUERY_STRING: 'ap=xiaomi-ap&n=2' }, body),
		/200 OK[\s\S]*ok 2/,
		'chunked body without Content-Length is read from stdin');
	assert.match(run({ HTTP_AUTHORIZATION:
		'Bearer testtoken0123456789abcdef', CONTENT_LENGTH: '0',
		QUERY_STRING: 'ap=xiaomi-ap&n=2' }, body),
		/200 OK[\s\S]*ok 2/,
		'zero Content-Length with a chunked body is read from stdin');
	assert.match(run({ HTTP_AUTHORIZATION:
		'Bearer testtoken0123456789abcdef', CONTENT_LENGTH: '' },
		'x'.repeat(65537)),
		/413 Payload Too Large/,
		'oversize chunked body still capped, not stored');
	/* a non-empty body with zero valid lines is a mangled payload,
	 * not zero stations: reject it and keep the previous list
	 * instead of flipping every client to wired */
	run({ HTTP_AUTHORIZATION: 'Bearer testtoken0123456789abcdef' }, body);
	assert.match(run({ HTTP_AUTHORIZATION:
		'Bearer testtoken0123456789abcdef' }, 'garbage not tsv\n'),
		/400 Bad Request[\s\S]*no valid stations/,
		'mangled payload rejected');
	assert.equal(fs.readFileSync(path.join(reportDir, 'xiaomi-ap.tsv'),
		'utf8').trim().split('\n').length, 3,
		'previous station list preserved after mangled payload');
	/* Sender declares &n=<collected count>: a body that arrives
	 * empty/truncated in transit (real device: collect=7, stored
	 * list empty) must 400 and keep the previous list, not publish
	 * the short list. Matching count is accepted. */
	assert.match(run({ HTTP_AUTHORIZATION: 'Bearer testtoken0123456789abcdef',
		QUERY_STRING: 'ap=xiaomi-ap&n=2' }, ''),
		/400 Bad Request[\s\S]*count mismatch 0\/2/,
		'empty body with declared stations rejected');
	assert.equal(fs.readFileSync(path.join(reportDir, 'xiaomi-ap.tsv'),
		'utf8').trim().split('\n').length, 3,
		'previous station list preserved after count mismatch');
	assert.match(run({ HTTP_AUTHORIZATION: 'Bearer testtoken0123456789abcdef',
		QUERY_STRING: 'ap=xiaomi-ap&n=2' }, body),
		/200 OK[\s\S]*ok 2/, 'matching declared count accepted');
});

test('ap-report script collects stations from Qualcomm wl interfaces', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-ap-wl-'));
	const bin = path.join(dir, 'bin');
	fs.mkdirSync(bin);
	/* RedMi AX6S shape: wl0-ap0/wl1-ap0, no sysfs phy80211 link,
	 * station dump without "connected time:", `iw dev <iface> info`
	 * unsupported. Enumeration must come from `iw dev` itself. */
	fs.writeFileSync(path.join(bin, 'iw'), `#!/bin/sh
case "$*" in
dev)
	cat <<'EOF'
phy#1
	Interface wl1-ap0
		ifindex 9
		ssid RedMi_5G
		type AP
		channel 149 (5745 MHz), width: 80 MHz, center1: 5775 MHz
phy#0
	Interface wl0-ap0
		ifindex 8
		ssid RedMi
		type AP
		channel 1 (2412 MHz), width: 20 MHz, center1: 2412 MHz
EOF
	;;
'dev wl1-ap0 station dump')
	cat <<'EOF'
Station 22:A7:20:7C:07:20 (on wl1-ap0)
	authorized:	yes
	signal:		-31 [-39, -34] dBm
	signal avg:	-29 [-38, -31] dBm
	tx bitrate:	866.7 MBit/s
EOF
	;;
'dev wl0-ap0 station dump')
	cat <<'EOF'
Station AA:BB:CC:DD:EE:01 (on wl0-ap0)
	signal:		-60 dBm
EOF
	;;
*) exit 1 ;;
esac
`, { mode: 0o755 });
	/* Capture whichever sender the script picks (curl is first).
	 * The payload is sent from a temp file (@file / --post-file=),
	 * so the stub reads that file into the captured body. */
	for (const tool of ['curl', 'uclient-fetch', 'wget'])
		fs.writeFileSync(path.join(bin, tool),
			'#!/bin/sh\n' +
			'for a in "$@"; do case "$a" in\n' +
			'@*) cat "${a#@}" > "$CAPTURE_BODY" ;;\n' +
			'--post-file=*) cat "${a#--post-file=}" > "$CAPTURE_BODY" ;;\n' +
			'esac; done\n' +
			'printf \'%s\\n\' "$@" > "$CAPTURE_ARGS"\n' +
			/* curl mangles it (ok 0 of 2): sender must fall
			 * through to uclient-fetch, which lands ok 2 */
			(tool === 'curl' ? 'echo "ok 0"\n' : 'echo "ok 2"\n') +
			'exit 0\n',
			{ mode: 0o755 });
	const conf = path.join(dir, 'prism-ap-report.conf');
	fs.writeFileSync(conf, 'ROUTER=192.168.100.1\n' +
		'TOKEN=testtoken0123456789abcdef\nAP_NAME=xiaomi-ap\n');
	const captureBody = path.join(dir, 'body');
	const captureArgs = path.join(dir, 'args');
	execFileSync(SH, [path.join(ROOT,
		'htdocs/luci-static/prism/ap-report.sh'), 'once'], {
		encoding: 'utf8',
		env: { ...process.env, PATH: bin + ':' + process.env.PATH,
			PRISM_AP_REPORT_CONF: conf,
			CAPTURE_BODY: captureBody, CAPTURE_ARGS: captureArgs }
	});
	const sent = fs.readFileSync(captureBody, 'utf8') +
		fs.readFileSync(captureArgs, 'utf8');
	assert.match(sent, /22:a7:20:7c:07:20\tRedMi_5G\t5g\t-29/,
		'5 GHz wl station collected with ssid/band/signal-avg');
	assert.match(sent, /aa:bb:cc:dd:ee:01\tRedMi\t2g\t-60/,
		'2.4 GHz wl station collected');
	assert.match(sent, /Authorization: Bearer testtoken0123456789abcdef/);
	assert.match(sent, /ap=xiaomi-ap&n=2/,
		'sender declares collected count for receiver verification');
	const apScript = fs.readFileSync(path.join(ROOT,
		'htdocs/luci-static/prism/ap-report.sh'), 'utf8');
	assert.doesNotMatch(apScript, /\/sys\/class\/net\/\*\/phy80211/,
		'interface enumeration must not depend on sysfs phy80211');
});

test('ap-report: failed collect sends nothing; zero stations still reports', () => {
	/* Real-device bug: report arrived but the TSV held only the
	 * header, so every client flipped to "wired". A collect that
	 * could not read any source must not POST an empty list;
	 * a positively-read zero-station list still clears. */
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-ap-fail-'));
	const bin = path.join(dir, 'bin');
	fs.mkdirSync(bin);
	const conf = path.join(dir, 'prism-ap-report.conf');
	fs.writeFileSync(conf, 'ROUTER=192.168.100.1\n' +
		'TOKEN=dummy0123456789abcdef\nAP_NAME=xiaomi-ap\n');
	const captureBody = path.join(dir, 'body');
	const runAp = (args) => {
		try {
			return { status: 0, out: execFileSync(SH, [path.join(ROOT,
				'htdocs/luci-static/prism/ap-report.sh'), ...args], {
				encoding: 'utf8',
				env: { ...process.env, PATH: bin + ':' + process.env.PATH,
					PRISM_AP_REPORT_CONF: conf,
					CAPTURE_BODY: captureBody }
			}) };
		} catch (e) {
			return { status: e.status, out: String(e.stdout || ''),
				err: String(e.stderr || '') };
		}
	};
	for (const tool of ['curl', 'uclient-fetch', 'wget'])
		fs.writeFileSync(path.join(bin, tool),
			'#!/bin/sh\n' +
			'for a in "$@"; do case "$a" in\n' +
			'@*) cat "${a#@}" > "$CAPTURE_BODY" ;;\n' +
			'--post-file=*) cat "${a#--post-file=}" > "$CAPTURE_BODY" ;;\n' +
			'esac; done\nexit 0\n',
			{ mode: 0o755 });
	/* iw present but every call fails, no ubus source either */
	fs.writeFileSync(path.join(bin, 'iw'), '#!/bin/sh\nexit 1\n',
		{ mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'ubus'), '#!/bin/sh\nexit 1\n',
		{ mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'jsonfilter'), '#!/bin/sh\nexit 1\n',
		{ mode: 0o755 });
	assert.notEqual(runAp(['once']).status, 0,
		'failed collect exits non-zero');
	assert.equal(fs.existsSync(captureBody), false,
		'failed collect must not POST an empty list');
	assert.notEqual(runAp(['collect']).status, 0,
		'collect diagnosis reports the failure');
	/* AP interface readable, zero stations: empty report is sent */
	fs.writeFileSync(path.join(bin, 'iw'), `#!/bin/sh
case "$*" in
dev)
	printf 'phy#0\\n\\tInterface wl0-ap0\\n\\t\\tssid RedMi\\n\\t\\ttype AP\\n\\t\\tchannel 1 (2412 MHz)\\n'
	;;
'dev wl0-ap0 station dump') exit 0 ;;
*) exit 1 ;;
esac
`, { mode: 0o755 });
	const zeroCollect = runAp(['collect']);
	assert.equal(zeroCollect.status, 0,
		'zero stations is a successful collect: ' + zeroCollect.err);
	assert.equal(runAp(['once']).status, 0,
		'zero-station report is sent');
	assert.equal(fs.readFileSync(captureBody, 'utf8'), '\n',
		'empty list clears with a bare newline body');
});
