#!/bin/sh
# prism-ap-report — report this AP's wireless stations to the main
# router so the Prism dashboard can tell Wi-Fi clients (behind a
# downstream AP) apart from wired ones.
#
# Install on the AP (ImmortalWrt / OpenWrt), NOT on the main router:
#   wget -O /usr/bin/prism-ap-report \
#     http://192.168.100.1/luci-static/prism/ap-report.sh
#   chmod +x /usr/bin/prism-ap-report
#   cat > /etc/prism-ap-report.conf <<'EOF'
#   ROUTER=192.168.100.1
#   TOKEN=<token from System -> Prism Theme Settings on the router>
#   AP_NAME=xiaomi-ap
#   INTERVAL=20
#   EOF
#   chmod 600 /etc/prism-ap-report.conf
#   prism-ap-report once     # test a single report
# Then run it as a service (ap-report.init) or from cron.
# Full guide: docs/ap-report.md in the luci-theme-prism repository.
#
# Payload: one TSV line per associated station
#   mac <TAB> ssid <TAB> band(2g|5g|6g|60g) <TAB> signal-dBm [<TAB> gen(wifi4|wifi5|wifi6|wifi7)]
# POSTed to http://$ROUTER/cgi-bin/prism-ap-report?ap=$AP_NAME with
# the token as "Authorization: Bearer <token>". It must be that
# standard header: uhttpd only forwards a fixed whitelist of
# headers to CGI, so a custom X- header never reaches the receiver
# and the report is rejected (403) despite a correct token.
# Plain HTTP on the LAN: the token only gates who may write
# station lists, keep it private.

# procd/cron may start us with a minimal PATH that lacks the sbin
# dirs iw/ubus live in; without iw the collect silently degrades to
# an empty list and every client flips to "wired" on the dashboard.
PATH=$PATH:/usr/sbin:/sbin:/usr/bin:/bin
export PATH

CONFIG=${PRISM_AP_REPORT_CONF:-/etc/prism-ap-report.conf}
# shellcheck disable=SC1090
[ -f "$CONFIG" ] && . "$CONFIG"
ROUTER=${ROUTER:-192.168.100.1}
TOKEN=${TOKEN:-}
AP_NAME=${AP_NAME:-ap}
INTERVAL=${INTERVAL:-20}

case "$AP_NAME" in *[!A-Za-z0-9_-]*|'') AP_NAME=ap ;; esac
case "$INTERVAL" in *[!0-9]*|'') INTERVAL=20 ;; esac
[ "$INTERVAL" -ge 5 ] || INTERVAL=5
[ "$INTERVAL" -le 120 ] || INTERVAL=120

log() { logger -t prism-ap-report "$*" 2>/dev/null; echo "prism-ap-report: $*" >&2; }

# One TSV line per station on every AP interface. iw is the primary
# source (present on stock ImmortalWrt/OpenWrt APs); ubus iwinfo is
# the fallback when iw is missing.
collect_iw() {
	# Enumerate interfaces from `iw dev` itself, NOT from sysfs
	# phy80211 links: Qualcomm wl-driver APs (RedMi AX6S wl0-ap0 /
	# wl1-ap0) have no such link, so a sysfs glob matches nothing,
	# the payload stays empty and the report fails despite stations
	# being associated. `iw dev` also carries ssid/channel/type, so
	# `iw dev <iface> info` is only a fallback for missing fields.
	iw dev 2>/dev/null | awk '
		$1 == "Interface" {
			iface = $2; order[++n] = iface
			type[iface] = ""; ssid[iface] = ""; freq[iface] = ""
			next
		}
		iface == "" { next }
		$1 == "ssid" {
			line = $0
			sub(/^[[:space:]]*ssid /, "", line)
			gsub(/\t/, " ", line)
			ssid[iface] = line
			next
		}
		$1 == "type" { type[iface] = $2; next }
		$1 == "channel" {
			if (match($0, /\([0-9]+ MHz\)/))
				freq[iface] = substr($0, RSTART + 1, RLENGTH - 6)
			next
		}
		END {
			for (i = 1; i <= n; i++) {
				f = order[i]
				printf "%s\t%s\t%s\t%s\n", \
					f, type[f], freq[f], ssid[f]
			}
		}' | while IFS= read -r line; do
		iface=$(printf '%s' "$line" | cut -f1)
		type=$(printf '%s' "$line" | cut -f2)
		freq=$(printf '%s' "$line" | cut -f3)
		ssid=$(printf '%s' "$line" | cut -f4)
		[ -n "$iface" ] || continue
		if [ -z "$type" ] || [ -z "$ssid" ] || [ -z "$freq" ]; then
			# </dev/null: this loop reads the interface list
			# from stdin; a child that reads stdin (wrapper
			# scripts do) would eat the remaining interfaces.
			info=$(iw dev "$iface" info </dev/null 2>/dev/null)
			if [ -n "$info" ]; then
				[ -n "$type" ] || type=$(printf '%s\n' "$info" |
					sed -n 's/^[[:space:]]*type //p' | head -n 1)
				[ -n "$ssid" ] || ssid=$(printf '%s\n' "$info" |
					sed -n 's/^[[:space:]]*ssid //p' | head -n 1)
				[ -n "$freq" ] || freq=$(printf '%s\n' "$info" |
					sed -n 's/.*(\([0-9][0-9]*\) MHz).*/\1/p' |
					head -n 1)
			fi
		fi
		# Skip only interfaces positively known not to be APs.
		# A missing/unparsed type line (driver output variants)
		# must not drop the interface: station dump on a non-AP
		# interface simply yields no stations.
		case "$type" in ''|AP|master) ;; *) continue ;; esac
		band=''
		case "$freq" in
			''|*[!0-9]*) ;;
			*) if [ "$freq" -ge 57000 ]; then band=60g
			   elif [ "$freq" -ge 5925 ]; then band=6g
			   elif [ "$freq" -ge 4900 ]; then band=5g
			   elif [ "$freq" -ge 2400 ]; then band=2g
			   fi ;;
		esac
		# Flush on the next Station line / END, not on
		# "connected time:": wl-driver dumps may omit that line.
		# The "#ok" marker tells collect() this dump succeeded,
		# so a genuinely empty list (no stations) can be told
		# apart from a failed collect (which must not be sent:
		# an empty report flips every client to "wired").
		dump=$(iw dev "$iface" station dump </dev/null 2>/dev/null) &&
			printf '#ok\n'
		printf '%s\n' "$dump" | awk \
			-v ssid="$ssid" -v band="$band" '
			function flush() {
				if (mac != "")
					printf "%s\t%s\t%s\t%s\t%s\n", \
						mac, ssid, band, sig, gen
				mac = ""
			}
			$1 == "Station" { flush(); mac = tolower($2); sig = ""; gen = ""; next }
			/EHT-MCS/ { gen = "wifi7"; next }
			/HE-MCS/ { if (gen != "wifi7") gen = "wifi6"; next }
			/VHT-MCS/ { if (gen == "") gen = "wifi5"; next }
			/HT-MCS/ { if (gen == "") gen = "wifi4"; next }
			/signal avg:/ { sig = $3; next }
			/signal:/ { if (sig == "") sig = $2; next }
			END { flush() }'
	done
}

collect_ubus() {
	command -v jsonfilter >/dev/null 2>&1 || return 1
	wireless=$(ubus call network.wireless status 2>/dev/null) || return 1
	# ifname/ssid/band arrays stay index-aligned per interface object;
	# a length mismatch drops the whole source rather than guessing.
	ifnames=$(printf '%s' "$wireless" |
		jsonfilter -e '@.*.interfaces[*].ifname' 2>/dev/null)
	[ -n "$ifnames" ] || return 1
	ssids=$(printf '%s' "$wireless" |
		jsonfilter -e '@.*.interfaces[*].config.ssid' 2>/dev/null)
	modes=$(printf '%s' "$wireless" |
		jsonfilter -e '@.*.interfaces[*].config.mode' 2>/dev/null)
	printf '%s\n' "$ifnames" | while IFS= read -r iface; do
		[ -n "$iface" ] || continue
		n=$(printf '%s\n' "$ifnames" | grep -n -x -F "$iface" |
			head -n 1 | cut -d: -f1)
		mode=$(printf '%s\n' "$modes" | sed -n "${n}p")
		case "$mode" in ap|ap-wds|master|'') ;; *) continue ;; esac
		ssid=$(printf '%s\n' "$ssids" | sed -n "${n}p")
		assoc=$(ubus call iwinfo assoclist \
			"{\"device\":\"$iface\"}" </dev/null 2>/dev/null) || continue
		# assoclist succeeded: a zero-station list from here is
		# trustworthy (see the "#ok" marker in collect_iw).
		printf '#ok\n'
		macs=$(printf '%s' "$assoc" |
			jsonfilter -e '@.results[*].mac' 2>/dev/null)
		sigs=$(printf '%s' "$assoc" |
			jsonfilter -e '@.results[*].signal' 2>/dev/null)
		[ "$(printf '%s\n' "$macs" | grep -c .)" = \
		  "$(printf '%s\n' "$sigs" | grep -c .)" ] || continue
		paste_tmp=$(mktemp /tmp/prism-ap-report.XXXXXX) || continue
		printf '%s\n' "$macs" > "$paste_tmp.macs"
		printf '%s\n' "$sigs" > "$paste_tmp.sigs"
		paste "$paste_tmp.macs" "$paste_tmp.sigs" |
			awk -F'\t' -v ssid="$ssid" \
				'{ printf "%s\t%s\t\t%s\n", tolower($1), ssid, $2 }'
		rm -f "$paste_tmp" "$paste_tmp.macs" "$paste_tmp.sigs"
	done
}

# Prints the station TSV. Returns non-zero when no source could be
# read at all (no iw/ubus, no AP interface, every dump failed):
# that is NOT the same as "zero stations", and the caller must not
# POST it — an empty report is taken as the complete Wi-Fi list
# and flips every client to "wired". Sources mark a successful
# read with a "#ok" line, stripped here.
collect() {
	raw=''
	if command -v iw >/dev/null 2>&1; then
		raw=$(collect_iw)
	fi
	# iw missing, failed, or yielded no station (odd driver
	# output): merge the ubus source before trusting an
	# empty list. Dedupe below keeps the iw row per MAC.
	case "$raw" in
		*[0-9a-fA-F]:[0-9a-fA-F]*) ;;
		*) raw="$raw
$(collect_ubus 2>/dev/null)" ;;
	esac
	case "$raw" in
		*'#ok'*) ;;
		*) return 1 ;;
	esac
	printf '%s\n' "$raw" | awk -F'\t' '
		{
			mac = tolower($1)
			if (mac !~ /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/) next
			if (seen[mac]++) next
			gsub(/[\r\n]/, " ", $2)
			print mac "\t" substr($2, 1, 64) "\t" $3 "\t" $4 "\t" $5
		}' | head -n 256
}

report_once() {
	if [ -z "$TOKEN" ]; then
		log "TOKEN is empty; set it in $CONFIG (see docs/ap-report.md)"
		return 1
	fi
	if ! payload=$(collect); then
		# No source could be read: keep the router's previous
		# list (it goes stale and the dashboard falls back to
		# "unknown / via AP") instead of POSTing an empty list
		# that would label every client wired.
		log "station collect failed (no iw/ubus source readable); not reporting"
		return 1
	fi
	# An empty payload is a valid report ("no stations right now",
	# positively read from an AP interface): it clears this AP's
	# previous list on the router. Always send at least a
	# newline: BusyBox wget/uclient-fetch omit the Content-Length
	# header for an empty --post-data, which strict CGI receivers
	# reject as a malformed request (400).
	# Declare the collected count so the receiver can reject a
	# body that arrives empty/truncated instead of publishing it
	# as the complete Wi-Fi list (real-device bug: collect had
	# 7 stations, the router stored an empty list, every client
	# flipped to "wired", and the bare OK hid it).
	expected=$(printf '%s' "$payload" | grep -c .)
	url="http://$ROUTER/cgi-bin/prism-ap-report?ap=$AP_NAME&n=$expected"
	nl=$(printf '\nX'); payload="$payload${nl%X}"
	# Send from a file, not a --post-data argument: the payload is
	# tab/newline TSV and argument handling in the various
	# fetchers is one more place it can be mangled.
	payload_file=$(mktemp /tmp/prism-ap-report.XXXXXX) || return 1
	printf '%s' "$payload" > "$payload_file"
	# Capture the receiver's reply ("ok <station count>"): a bare
	# HTTP 200 for an empty/mangled list looked exactly like
	# success while the dashboard flipped every client to wired.
	# `once` prints it; the loop stays quiet.
	# Try each available fetcher until one is *verified*: the
	# receiver replies "ok <count>" and the count must equal what
	# we collected. A transport that mangles/drops the TSV (the
	# receiver then 400s on the count mismatch) falls through to
	# the next fetcher instead of silently publishing an empty
	# list. A bare/empty reply is a pre-count receiver; accept it.
	rc=1; response=''
	try_send() { # response on stdout, rc = fetcher rc
		case "$1" in
		curl) curl -fsS --connect-timeout 3 --max-time 5 \
			-H "Authorization: Bearer $TOKEN" \
			-H 'Content-Type: text/plain' \
			--data-binary "@$payload_file" "$url" 2>/dev/null ;;
		uclient-file) uclient-fetch -q -O - \
			--header="Authorization: Bearer $TOKEN" \
			--post-file="$payload_file" "$url" 2>/dev/null ;;
		uclient-data) uclient-fetch -q -O - \
			--header="Authorization: Bearer $TOKEN" \
			--post-data="$payload" "$url" 2>/dev/null ;;
		wget) wget -q -O - \
			--header="Authorization: Bearer $TOKEN" \
			--post-file="$payload_file" "$url" 2>/dev/null ;;
		esac
	}
	attempts=''
	command -v curl >/dev/null 2>&1 && attempts="$attempts curl"
	command -v uclient-fetch >/dev/null 2>&1 &&
		attempts="$attempts uclient-file uclient-data"
	command -v wget >/dev/null 2>&1 && attempts="$attempts wget"
	[ -n "$attempts" ] ||
		log "no curl/uclient-fetch/wget available to send the report"
	for attempt in $attempts; do
		response=$(try_send "$attempt"); rc=$?
		[ "$rc" -eq 0 ] || continue
		case "$response" in
		"ok $expected"|"ok $expected"[!0-9]*|'') break ;;
		ok\ [0-9]*)
			log "router accepted ${response#ok } of $expected stations via $attempt; trying next fetcher"
			rc=1 ;;
		*) break ;;
		esac
	done
	rm -f "$payload_file"
	if [ "$rc" -eq 0 ] && [ "$1" = verbose ]; then
		printf 'router accepted report: %s\n' "${response:-ok}"
	fi
	return $rc
}

case "${1:-once}" in
	collect)
		# Diagnosis: print what would be reported, send nothing.
		# Empty output + exit 0 = positively read, zero stations;
		# exit 1 = no source readable (see log line).
		if payload=$(collect); then
			[ -z "$payload" ] || printf '%s\n' "$payload"
		else
			log "station collect failed (no iw/ubus source readable)"
			exit 1
		fi
		;;
	once)
		report_once verbose
		;;
	loop)
		while :; do
			report_once || log "report to $ROUTER failed; retrying"
			sleep "$INTERVAL"
		done
		;;
	*)
		echo "usage: $0 [once|loop|collect]" >&2
		exit 2
		;;
esac
