#!/bin/sh
# Render the theme templates with OpenWrt's ucode (run inside an OpenWrt rootfs
# container with the repository mounted at /source).
set -eu
T=/source/ucode/template/themes/prism
render() { ucode /source/tests/render-template.uc "$@"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

mkdir -p /www /usr/share/prism
cp -R /source/htdocs/. /www/
cp /source/root/usr/share/prism/version /usr/share/prism/version
v=$(cat /usr/share/prism/version)

out=$(render "$T/header.ut" zh-cn)
printf '%s' "$out" | grep -q "prism.css?v=$v\"" || fail "css version"
printf '%s' "$out" | grep -q "prism.js?v=$v\"" || fail "js version"
printf '%s' "$out" | grep -q "topology.js?v=$v\"" || fail "topology js version"
printf '%s' "$out" | grep -q "/luci-static/prism/i18n/zh-cn.js?v=$v\"" || fail "zh-cn catalogue"
printf '%s' "$out" | grep -q 'id="topmenu"' || fail "app shell"
printf '%s' "$out" | grep -q '<b>' && fail "hostname not stripped"
render "$T/header.ut" zh_Hant | grep -q '/i18n/zh-tw.js' || fail "zh_Hant alias"
render "$T/header.ut" zh-hans | grep -q '/i18n/zh-cn.js' || fail "zh-hans alias"
render "$T/header.ut" en | grep -q '/i18n/' && fail "english loads no catalogue"
render "$T/header.ut" '../x' | grep -q '/i18n/' && fail "unsafe language code"
render "$T/header.ut" en | grep -q 'data-default-home="1"' || fail "homepage defaults to Prism dashboard"
render "$T/header.ut" en app '' '' 1 | grep -q 'data-default-home="1"' || fail "homepage override enabled"
render "$T/header.ut" en app '' '' 0 | grep -q 'data-default-home="0"' || fail "homepage explicit off"
render "$T/header.ut" en app '' '' invalid | grep -q 'data-default-home="0"' || fail "invalid homepage preference falls back off"
render "$T/header.ut" en | grep -q 'data-content-width=' && fail "content width defaults to standard (omitted)"
render "$T/header.ut" en app '' '' '' full | grep -q '<html lang="en" data-carbon-appearance="auto" data-content-width="full">' || fail "full content width emitted on html"
render "$T/header.ut" en | grep -q 'data-carbon-appearance="auto"' || fail "appearance defaults to auto on html"
render "$T/header.ut" en app '' '' '' invalid | grep -q 'data-content-width=' && fail "invalid content width omitted"
render "$T/header.ut" en login '' '' '' full | grep -q 'data-content-width=' && fail "login page omits content width"
render "$T/header.ut" en | grep -q '<button type="button" class="cb-brand" id="cb-brand" aria-label="Collapse sidebar" aria-expanded="true" aria-controls="cb-sidebar">' || fail "brand card is the sidebar toggle button"
render "$T/header.ut" en | grep -q 'cb-collapse' && fail "no separate collapse arrow button"
render "$T/header.ut" en | grep -q 'data-traffic-source=' && fail "obsolete traffic preference emitted"
render "$T/header.ut" en | grep -q 'data-dashboard=' && fail "default omits data-dashboard"
render "$T/header.ut" en app 'traffic:auto traffic:br-lan resources' | grep -q 'data-dashboard="hero=1;topology=1;sections=topology tiles monitor details;monitor=traffic:auto traffic:br-lan resources;tiles=wifi temp;details=clients"' || fail "configured dashboard attribute"
render "$T/header.ut" en app 'traffic:bad<script>' | grep -q 'monitor=' && fail "unsafe dashboard value rejected"
render "$T/header.ut" en | grep -q 'data-simple-menu=' && fail "pro-only sidebar omits data-simple-menu"
render "$T/header.ut" en | grep -q 'id="cb-mode"' && fail "pro-only sidebar has no simple/pro switch"
render "$T/header.ut" en login | grep -q 'cb-login-card' || fail "login layout"
render "$T/header.ut" en login | grep -q 'topology.js' && fail "login page loads topology.js"
render "$T/header.ut" en login | grep -q 'Test Router' && fail "login page shows the device model"
render "$T/header.ut" en | grep -q '<small>Test Router</small>' || fail "sidebar shows the device model"
render "$T/footer.ut" en | grep -q "if (rv.indexOf('$v') < 0) L.env.resource_version = (rv ? rv + '-' : '') + '$v'; L.require('menu-prism')" || fail "footer requires carry theme version"
render "$T/header.ut" en | grep -q 'src="/luci-static/prism/logo.svg" alt="">' || fail "default logo"
mkdir -p /www/luci-static/prism/custom
printf '\211PNG\r\n\032\n' > /www/luci-static/prism/custom/logo.png
out=$(render "$T/header.ut" en)
printf '%s' "$out" | grep -q 'class="cb-brand-logo" src="/luci-static/prism/custom/logo.png?v=[0-9]*" alt="" data-custom>' || fail "custom sidebar logo"
printf '%s' "$out" | grep -q 'rel="icon" href="/luci-static/prism/custom/logo.png?v=' || fail "custom favicon"
render "$T/header.ut" en login | grep -q 'class="cb-login-logo" src="/luci-static/prism/custom/logo.png?v=' || fail "custom login logo"
render "$T/header.ut" en login | grep -q 'cb-login-bg-img' && fail "default login background renders no image"
printf 'custom\n\n\n2026-12-15\n' > /www/luci-static/prism/custom/login-bg.txt
printf '\211PNG\r\n\032\n' > /www/luci-static/prism/custom/login-bg.png
render "$T/header.ut" en login | grep -q "cb-login-bg-img.*login-bg.png?v=[0-9]*" || fail "custom login background"
render "$T/header.ut" en | grep -q 'cb-login-bg-img' && fail "login background only on login page"
printf 'bing\nTest <Title>\nTest Copyright\n2026-12-15\n' > /www/luci-static/prism/custom/login-bg.txt
printf '\377\330\377\340' > /www/luci-static/prism/custom/bing-bg.jpg
out=$(render "$T/header.ut" en login)
printf '%s' "$out" | grep -q "cb-login-bg-img.*bing-bg.jpg?v=[0-9]*" || fail "bing login background"
printf '%s' "$out" | grep -q 'cb-login-credit' || fail "bing credit caption"
printf '%s' "$out" | grep -q 'Test <Title>' && fail "bing credit not escaped"
out=$(render "$T/header.ut" zh-cn login)
printf '%s' "$out" | grep -q 'data-login="1"' || fail "login page marked for login appearance"
printf '%s' "$out" | grep -q 'cb-lg-wallpaper-light' || fail "liquid glass silk wallpaper"
printf '%s' "$out" | grep -q 'cb-lg-capsule' || fail "appearance capsule"
printf '%s' "$out" | grep -q 'cb-lg-avatar-inner"><img class="cb-login-logo"' || fail "theme logo in glass ring"
printf '%s' "$out" | grep -q 'cb-lg-infobar' || fail "time/weather bar"
printf '%s' "$out" | grep -q 'cb-login-left' && fail "card centered by default"
render "$T/header.ut" en | grep -q 'cb-lg-wallpaper' && fail "silk wallpaper only on login page"
out=$(render "$T/footer.ut" zh-cn login)
printf '%s' "$out" | grep -q 'cb-lg-lang' || fail "language segment"
printf '%s' "$out" | grep -q 'By Jensen' || fail "login credit line"
printf '%s' "$out" | grep -q 'data-firmware="OpenWrt 24.10"' || fail "firmware from version globals"
printf 'default\n\n\n\nleft\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'cb-login-left' || fail "left card position from state file"
printf 'default\n\n\n\nleft\n22.54554\n114.0683\nShenzhen\n' > /www/luci-static/prism/custom/login-bg.txt
out=$(render "$T/header.ut" en login)
printf '%s' "$out" | grep -q 'data-weather-lat="22.54554" data-weather-lon="114.0683" data-weather-city="Shenzhen"' || fail "manual weather city from state file"
printf 'default\n\n\n\nleft\n999\n114.0683\nShenzhen\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'data-weather-lat' && fail "invalid weather latitude rejected"
printf 'default\n\n\n\nleft\n22.54554\n114.0683\nShenzhen\n0.35\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'style="--lg-card-opacity:0.35"' || fail "card opacity from state file"
printf 'default\n\n\n\nleft\n\n\n\n1.5\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q -- '--lg-card-opacity' && fail "out-of-range card opacity rejected"
printf 'default\n\n\n\nleft\n\n\n\n0\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'style="--lg-card-opacity:0"' || fail "fully transparent card opacity"
printf 'default\n\n\n\nleft\n\n\n\n1\ndark\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'data-carbon-appearance="dark"' || fail "login appearance from state file"
printf 'default\n\n\n\nleft\n\n\n\n1\nevil\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'data-carbon-appearance="auto"' || fail "invalid login appearance falls back to auto"
printf 'default\n\n\n\nright\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'cb-login-left' && fail "invalid card position rejected"
printf 'evil\n\n\n\n' > /www/luci-static/prism/custom/login-bg.txt
render "$T/header.ut" en login | grep -q 'cb-login-bg-img' && fail "invalid login background mode rejected"
rm -r /www/luci-static/prism/custom
rm /usr/share/prism/version
out=$(render "$T/header.ut" en)
printf '%s' "$out" | grep -q 'prism.js?v=dev"' || fail "missing version file falls back to dev"
printf '%s' "$out" | grep -q 'topology.js?v=dev"' || fail "missing version file topology.js falls back to dev"
render "$T/footer.ut" en | grep -q "if (rv.indexOf('dev') < 0) L.env.resource_version = (rv ? rv + '-' : '') + 'dev'; L.require('menu-prism')" || fail "missing version file requires fall back to dev"
echo "templates render OK ($v)"
