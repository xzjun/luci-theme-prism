# Prism dashboard backend

`root/usr/libexec/rpcd/luci.prism_dashboard` is a shell rpcd plugin
(ubus object **`luci.prism_dashboard`**) behind the Prism dashboard
page. It is a separate process per call, so ping/curl never block rpcd.
Access is granted by the `luci-theme-prism-dashboard` ACL group
(`root/usr/share/rpcd/acl.d/luci-theme-prism-dashboard.json`), which the
dashboard menu entry depends on. Read methods are in the ACL `read`
set, mutating methods in `write`.

All methods return a JSON object. Mutating methods return
`{"error": "<code>"}` on failure; status methods always return their
full shape with `error: ""` on success and a code plus empty/neutral
fields when data is unavailable — never fabricated values.

## MAC format

Wherever a MAC is accepted it may be `aa:bb:cc:dd:ee:ff`,
`aa-bb-cc-dd-ee-ff` or `aabbccddeeff`, any case. It is normalized to
lowercase colon form. Broadcast, multicast and all-zero addresses are
rejected with `invalid_mac`.

## `block_list` (read, no params)

```json
{ "blocked": ["aa:bb:cc:dd:ee:ff"], "count": 1 }
```

Lists devices with an active Prism block rule (see `block_set`).
If `/etc/config/firewall` is missing, `blocked` is empty and
`error: "firewall_missing"` is added.

## `block_set` (write)

Params: `{ "mac": "aa:bb:cc:dd:ee:ff", "blocked": true }`
(`blocked` also accepts `false`, `1`, `0`, `"1"`, `"0"`, `"true"`,
`"false"`).

Creates or deletes the named firewall UCI section
`prism_block_<mac12>` (`<mac12>` = 12 lowercase hex digits, no
separators; the rule `name` option is the same string) with the fixed
shape `src=lan`, `dest=wan`, `proto=all`, `target=DROP`,
`src_mac=<mac>`, `enabled=1`. The change is staged, validated with
`fw4 check` when fw4 is present, committed (`uci commit firewall`) and
applied with `fw4 reload` (falling back to `/etc/init.d/firewall
reload`). If the reload fails after commit, the previous rule state is
restored, committed and reloaded again.

Success: `{ "mac": "...", "blocked": true, "changed": true }`
(`changed: false` when the device was already in that state; no UCI
write or reload happens then).

Errors: `invalid_mac`, `invalid_blocked`, `firewall_missing` (no
firewall config, or neither fw4 nor the firewall init script),
`zone_missing` (no `lan`/`wan` zone when blocking), `conflict` (a
non-rule section already uses the `prism_block_<mac12>` name),
`staged_changes` (uncommitted firewall UCI changes exist — the toggle
refuses to stage on top of them so rollback cannot drop them),
`firewall_check_failed`, `state`, `busy` (another mutation in
progress), and `reload_failed` with extra fields
`{ "mac": "...", "rolled_back": true|false }`.

Note: the rule blocks forwarded lan→wan traffic for the MAC. Traffic
to the router itself (DNS, LuCI) and lan→lan traffic is unaffected, and
already-established conntrack flows may survive until they expire.

## `gateway_latency` (read, no params)

```json
{ "available": true, "gateway": "192.168.1.1", "latency_ms": 0.42,
  "samples": 3, "received": 3, "cached": false,
  "checked_at": 1765800000, "error": "" }
```

Pings the IPv4 default gateway (lowest metric in `/proc/net/route`)
with fixed parameters `ping -c 3 -W 1`. `latency_ms` is the average
round-trip time. Results are cached in `/tmp/prism-dashboard` for
15 s (5 s after a no-reply result) and concurrent calls coalesce on a
lock, so polling cannot turn into a ping flood; `cached: true` marks
a cached reply and `checked_at` is when the sample was taken.

Unavailable shapes keep the same fields with `available: false`,
`latency_ms: -1` and `error` one of `no_gateway` (no IPv4 default
route; `gateway: ""`), `no_reply` (gateway did not answer ICMP echo;
`samples`/`received` still reported), or `busy`.

## `egress_ip` (read, no params)

```json
{ "available": true, "ipv4": "120.235.18.42", "cached": false,
  "checked_at": 1765800000, "error": "" }
```

The public IPv4 egress address as seen from the internet — outside
the carrier NAT, so it differs from a CGNAT/private WAN-interface
address such as `100.64.x.x`. The router itself queries fixed HTTPS
echo endpoints (`ddns.oray.com/checkip`, `4.ipw.cn`,
`myip4.ipip.net`, `ip.3322.net`, `api.ipify.org`, in that order)
with `curl --ipv4 --noproxy '*' --interface <default-route device>`,
short timeouts and a 4 KiB cap, so neither the browser's nor a LAN
proxy's exit is reported as the router's egress. Only a validated
public IPv4 is accepted; private/shared/reserved/documentation
addresses in a reply are rejected and the next endpoint is tried.

Successes are cached for 5 minutes and failed attempts rate-limited
to once a minute under `/tmp/prism-dashboard`, concurrent calls
coalesce on a lock, and a failed re-probe keeps serving the last
known address with `error: "probe_failed"` and its original
`checked_at`. With no known address, `available` is `false`,
`ipv4` is `""` and `error` is one of `no_route` (no IPv4 default
route), `dependency_missing` (no curl), `probe_failed` (every
endpoint unreachable or invalid) or `busy`. Display: the WAN IPv4
tile shows the internal (private/CGNAT) WAN-interface address when
there is one, otherwise this egress address; the IPv4 / IPv6 tile
shows the egress IPv4 with the IPv6 address. The egress side falls
back to the WAN-interface address only until a probe succeeds; it
never labels that fallback as the egress address (tile tooltips
show both when they differ).

## `openclash_status` (read, no params)

```json
{ "present": true, "available": true, "enabled": true, "error": "",
  "node": "🇭🇰 香港 01", "node_type": "Shadowsocks",
  "delay_ms": 88, "delay": 88,
  "proxy_mode": "rule", "en_mode": "fake-ip", "controller_port": 9090,
  "connections": 4, "ip_connections": 1, "connections_available": true,
  "download_total": 123456789, "upload_total": 987654,
  "groups":    [ { "name": "🚀 节点选择", "type": "Selector",
                   "now": "🇭🇰 香港 01", "delay_ms": 95 } ],
  "domains":   [ { "host": "www.youtube.com", "count": 2 } ],
  "rules":     [ { "rule": "DomainSuffix", "count": 2 } ],
  "outbounds": [ { "name": "🇭🇰 香港 01", "count": 2 } ],
  "checked_at": 1765800000 }
```

Reads the controller port and secret from UCI
(`openclash.config.cn_port` — OpenClash's documented API port — then
the legacy `cn_dashboard_port` / `dashboard_port` guesses, then the
9090 default, which is always tried last; `dashboard_password`,
falling back to `secret`) and queries
`http://127.0.0.1:<port>/proxies` and `/connections` with short
timeouts and a 16 MiB cap. A 401/403 from one candidate port does
not abort the search: a wrong-port service can answer that too, and
`auth_failed` is only reported when no candidate yields a working
controller. The secret is passed to curl in a
config on stdin — never in argv, a file, or the reply — and only a
whitelist of fields is returned. `node` is the leaf reached by
following `GLOBAL`'s selection through nested groups; `delay_ms` is
its latest controller history delay (`-1` when unknown or the last
test failed; `delay` mirrors it when non-negative for the existing
dashboard normalizer). `domains`/`rules`/`outbounds` are the top-8
distributions over current connections (host, matched rule type,
outbound chain head; at most the first 4096 connections are counted);
`ip_connections` counts connections with neither a host nor a
sniffed name. The effective host per connection is
`metadata.host`, else `metadata.sniffHost` (TUN/redir modes often
leave `host` empty), else a Domain/DomainSuffix rule payload, else
the destination IP (IP-only traffic, filtered out of the
application card in the UI);
field arrays whose length does not match the connection count
(e.g. an omitempty `sniffHost`) are dropped rather than misaligned. This is connection metadata from the core, not DPI/app
identification.

Errors keep the full shape with `available: false` and empty
collections: `not_installed` (`present: false`), `disabled`
(`openclash.config.enable` is not `1`; controller not queried),
`dependency_missing` (curl/jsonfilter absent), `auth_failed`
(controller answered 401/403), `unreachable`, `invalid_response`.
When `/proxies` works but `/connections` does not, `available` stays
true with `connections_available: false`, totals `-1` and empty
distributions.

## `remark_list` (read, no params)

```json
{ "remarks": { "aa:bb:cc:dd:ee:ff": "客厅电视" }, "count": 1 }
```

## `remark_set` (write)

Params: `{ "mac": "aa:bb:cc:dd:ee:ff", "note": "客厅电视" }`.
Stores the note in UCI `prism.remarks` as option `mac_<mac12>`
(section type `remarks`), committed immediately. An empty/whitespace
note deletes the remark. Notes are trimmed, limited to 192 bytes, and
must not contain control characters; at most 256 remarks.

Success: `{ "mac": "...", "note": "...", "changed": true|false }`.
Errors: `invalid_mac`, `invalid_note`, `conflict`
(`prism.remarks` exists with another type), `staged_changes`
(uncommitted prism UCI changes), `too_many`, `state`, `busy`.

## Dependencies and limits

`curl`, `flock` and `jsonfilter` are package dependencies; `ping`,
`uci` and `fw4` (or the firewall init script) come from the base
system. RPC input is capped at 8 KiB. Mutations and gateway sampling
are serialized with locks under `/tmp/prism-dashboard` (mode 700).

## `client_traffic` (read)

Per-MAC byte counters aggregated on the router from
`/proc/net/nf_conntrack` accounting (IP → MAC via `/proc/net/arp` and
`/tmp/dhcp.leases`). This is the fallback per-client traffic source
when neither nlbwmon nor nft counters exist; `prism.traffic` tries
nlbwmon, then nft, then this method. If
`/proc/sys/net/netfilter/nf_conntrack_acct` is `0` the backend turns
it on (the same switch nlbwmon enables); until connections carry
`bytes=` fields the reply is `{ "available": false, ... }`.

Success: `{ "available": true, "source": "conntrack", "interval": 5,
"columns": ["mac", "rx_bytes", "tx_bytes"],
"data": [["aa:bb:cc:dd:ee:ff", 90000, 10000]], "checked_at": ... }`
(`rx_bytes` = download, `tx_bytes` = upload). Totals cover live
connections only and fall as connections expire; the renderer diffs
samples for rates and treats a fall as a reset. Replies are cached
for a few seconds under the state directory. IPv6 flows are not
aggregated yet. Flow offload can freeze conntrack byte counts, so
treat this source as best-effort.

`openclash_status` also returns `apps`: per-host aggregates from the
controller's `/connections` list (top 64 hosts by bytes) —
`[{ "host", "down", "up", "connections", "clients", "rule",
"outbound" }]`, where `clients` counts distinct source IPs. This is
the dashboard's application-traffic (DPI) card data. The browser
folds hosts into recognised applications only (24 tiles max) and
filters out IP-only, unknown, system, CDN and advertising hosts,
so they never stand in as applications.
Without OpenClash connection data the card shows an explicit
no-source state.

## `ap_stations` (read)

Wireless stations reported by downstream APs, for routers with no
Wi-Fi of their own (soft router + AP-mode router). The AP runs
`prism-ap-report` (served from `/luci-static/prism/ap-report.sh`),
which POSTs MAC/SSID/band/signal TSV lines to
`/cgi-bin/prism-ap-report?ap=<name>` with the
`prism.ap_report.token` as `Authorization: Bearer <token>`
(uhttpd only forwards a whitelist of headers to CGI, so a custom
`X-` header never arrives; the CGI still accepts the legacy
`X-Prism-Token` where a server forwards it); the CGI
validates every line and writes `/tmp/prism-ap/<name>.tsv` with a
`#at=<epoch>` header, replying `ok <station count>`; a non-empty
body with zero valid lines is rejected (400) and the previous list
is kept, so a mangled payload cannot flip every client to wired.
No token configured = receiver off (403).
This method re-validates the files and drops reports older than
180 s; a future `#at` (router clock stepped backwards after the
write) is judged by the file mtime instead of being dropped.
Setup guide: `docs/ap-report.md`.

Success: `{ "available": true, "checked_at": ..., "aps": [{ "name":
"xiaomi-ap", "age": 7, "stations": [{ "mac": "aa:bb:cc:dd:ee:ff",
"ssid": "Home-5G", "band": "5g", "signal": -58 }] }] }`.
`available: false` with an empty `aps` list means no fresh report;
the dashboard then falls back to "Unknown / via AP" instead of
guessing wired vs wireless. A fresh report is treated as the
complete Wi-Fi list for its APs, so LAN-side clients absent from it
are shown as wired. The token is managed from System → Prism Theme
Settings (`luci.prism_update` `set_ap_report` generate/clear; the
current token is included in that backend's `status` reply for the
signed-in admin to copy into the AP config).
