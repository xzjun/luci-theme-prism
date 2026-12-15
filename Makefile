#
# Prism — an Apple-style LuCI theme for everyday users
# Licensed under the Apache License, Version 2.0
#

include $(TOPDIR)/rules.mk

LUCI_NAME:=luci-theme-prism
PKG_NAME:=luci-theme-prism
LUCI_TITLE:=Prism Theme (Apple-style, beginner friendly)
# Rename from luci-theme-carbon: do NOT provide luci-theme-carbon.
# On apk that makes this package provide the old name at the new version,
# which conflicts with the installed luci-theme-carbon and blocks the
# online upgrade (unable to select packages). luci.mk also has no
# CONFLICTS/REPLACES passthrough, so the old package is removed
# explicitly after a successful install: by the updater/installer, and
# by a detached cleanup scheduled from uci-defaults (the v1.2.14 carbon
# updater that performs the rename upgrade never removes itself).
LUCI_DEPENDS:=+luci-base +curl +ca-bundle +flock +jsonfilter +ucode-mod-rtnl
LUCI_PKGARCH:=all

PKG_VERSION:=1.4.1
PKG_RELEASE:=1
PKG_LICENSE:=Apache-2.0

# Keep modern CSS/JS intact (csstidy/jsmin do not understand
# backdrop-filter, color-mix() or template literals).
CONFIG_LUCI_CSSTIDY:=
CONFIG_LUCI_JSMIN:=

define Package/luci-theme-prism/postrm
#!/bin/sh
if [ "$${PKG_UPGRADE}" = 1 ] || [ "$$1" = upgrade ]; then exit 0; fi
[ -n "$${IPKG_INSTROOT}" ] || {
	uci -q delete luci.themes.Prism
	if [ "$$(uci -q get luci.main.mediaurlbase)" = "/luci-static/prism" ]; then
		if [ -d /www/luci-static/bootstrap ]; then
			uci set luci.main.mediaurlbase=/luci-static/bootstrap
		else
			uci -q delete luci.main.mediaurlbase
		fi
	fi
	uci commit luci
	if [ -f /etc/crontabs/root ]; then sed -i '\|/usr/libexec/rpcd/luci.prism_update bing-refresh|d' /etc/crontabs/root; /etc/init.d/cron restart >/dev/null 2>&1 || :; fi
	rm -f /etc/config/prism
	rm -rf /www/luci-static/prism/custom
	rmdir /www/luci-static/prism 2>/dev/null
}
exit 0
endef

# Copy Carbon settings before install: if the package manager removes the
# old luci-theme-carbon package in the same transaction, its postrm deletes
# /etc/config/carbon and the carbon custom dir; the prism copies made here
# (and again, idempotently, in uci-defaults) survive that.
define Package/luci-theme-prism/preinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	if [ ! -f /etc/config/prism ] && [ -f /etc/config/carbon ]; then
		cp /etc/config/carbon /etc/config/prism 2>/dev/null || true
	fi
	if [ -d /www/luci-static/carbon/custom ]; then
		mkdir -p /www/luci-static/prism/custom 2>/dev/null || true
		for f in /www/luci-static/carbon/custom/*; do
			[ -f "$$f" ] || continue
			base=$${f##*/}
			[ -e "/www/luci-static/prism/custom/$$base" ] || cp "$$f" "/www/luci-static/prism/custom/$$base" 2>/dev/null || true
		done
	fi
}
exit 0
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
