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
#   mac <TAB> ssid <TAB> band(2g|5g|6g|60g) <TAB> signal-dBm
# POSTed to http://$ROUTER/cgi-bin/prism-ap-report?ap=$AP_NAME with
# the token as "Authorization: Bearer <token>". It must be that
# standard header: uhttpd only forwards a fixed whitelist of
# headers to CGI, so a custom X- header never reaches the receiver
# and the report is rejected (403) despite a correct token.
# Plain HTTP on the LAN: the token only gates who may write
# station lists, keep it private.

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
	for dev in /sys/class/net/*/phy80211; do
		iface=${dev#/sys/class/net/}; iface=${iface%/phy80211}
		info=$(iw dev "$iface" info 2>/dev/null) || continue
		case "$info" in *'type AP'*) ;; *) continue ;; esac
		ssid=$(printf '%s\n' "$info" | sed -n 's/^[[:space:]]*ssid //p' | head -n 1)
		freq=$(printf '%s\n' "$info" |
			sed -n 's/.*(\([0-9][0-9]*\) MHz).*/\1/p' | head -n 1)
		band=''
		case "$freq" in
			''|*[!0-9]*) ;;
			*) if [ "$freq" -ge 57000 ]; then band=60g
			   elif [ "$freq" -ge 5925 ]; then band=6g
			   elif [ "$freq" -ge 4900 ]; then band=5g
			   elif [ "$freq" -ge 2400 ]; then band=2g
			   fi ;;
		esac
		iw dev "$iface" station dump 2>/dev/null | awk \
			-v ssid="$ssid" -v band="$band" '
			/^Station / { mac = tolower($2); sig = "" }
			/signal avg:/ { sig = $3 }
			/signal:/ && sig == "" { sig = $2 }
			/connected time:/ {
				if (mac != "")
					printf "%s\t%s\t%s\t%s\n", mac, ssid, band, sig
				mac = ""
			}'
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
			"{\"device\":\"$iface\"}" 2>/dev/null) || continue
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

collect() {
	if command -v iw >/dev/null 2>&1; then
		collect_iw
	else
		collect_ubus
	fi | awk -F'\t' '
		$1 ~ /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/ && !seen[$1]++ {
			gsub(/[\r\n]/, " ", $2)
			print $1 "\t" substr($2, 1, 64) "\t" $3 "\t" $4
		}' | head -n 256
}

report_once() {
	if [ -z "$TOKEN" ]; then
		log "TOKEN is empty; set it in $CONFIG (see docs/ap-report.md)"
		return 1
	fi
	url="http://$ROUTER/cgi-bin/prism-ap-report?ap=$AP_NAME"
	payload=$(collect)
	# An empty payload is a valid report ("no stations right now"):
	# it clears this AP's previous list on the router.
	if command -v curl >/dev/null 2>&1; then
		printf '%s' "$payload" | curl -fsS --connect-timeout 3 \
			--max-time 5 -H "Authorization: Bearer $TOKEN" \
			-H 'Content-Type: text/plain' --data-binary @- \
			"$url" >/dev/null
	elif command -v uclient-fetch >/dev/null 2>&1; then
		printf '%s' "$payload" | uclient-fetch -q -O /dev/null \
			--header="Authorization: Bearer $TOKEN" \
			--post-data="$(printf '%s' "$payload")" "$url"
	elif command -v wget >/dev/null 2>&1; then
		printf '%s' "$payload" | wget -q -O /dev/null \
			--header="Authorization: Bearer $TOKEN" \
			--post-data="$(printf '%s' "$payload")" "$url"
	else
		log "no curl/uclient-fetch/wget available to send the report"
		return 1
	fi
}

case "${1:-once}" in
	once)
		report_once
		;;
	loop)
		while :; do
			report_once || log "report to $ROUTER failed; retrying"
			sleep "$INTERVAL"
		done
		;;
	*)
		echo "usage: $0 [once|loop]" >&2
		exit 2
		;;
esac
