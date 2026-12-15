#!/bin/sh
# Run in Alpine with apk-tools 3 and OpenSSL; all keys are disposable test keys.
set -eu
cd /fixtures
mkdir -p keys wrong data/usr/share
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out private.pem
openssl pkey -in private.pem -pubout -out keys/prism-apk.pem
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out wrong/private.pem
printf '#!/bin/sh\necho installed >> /tmp/prism-install-count\n' > post-install
for version in 1.0.0-r1 1.1.0-r1 1.2.0-r1; do
  printf '%s\n' "$version" > data/usr/share/prism-test-marker
  apk mkpkg --info "name:luci-theme-prism" --info "version:$version" --info 'arch:noarch' \
    --files data --script post-install:post-install --script post-upgrade:post-install \
    --output "luci-theme-prism-$version.apk"
done
cp luci-theme-prism-1.1.0-r1.apk unsigned.apk
cp unsigned.apk wrong.apk
apk adbsign --allow-untrusted --sign-key wrong/private.pem wrong.apk
sh /source/scripts/sign-apk.sh private.pem keys/prism-apk.pem luci-theme-prism-*.apk
sh /source/scripts/make-empty-index.sh private.pem keys/prism-apk.pem keys/prism-empty.adb
rm private.pem wrong/private.pem
