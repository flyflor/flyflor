#!/bin/sh
set -eu
base=/opt/flyflor
release=$(pwd -P)
case "$release" in /opt/flyflor/releases/*) ;; *) exit 2;; esac
test -s /etc/flyflor/access
test -x kernel/app
test -f kernel/config.jsonc
test -f web/main.js
test -f web/login.js
test -f public.js
if ! id -u flyflor >/dev/null 2>&1; then useradd --system --user-group --home-dir /workspace/flyflor --shell /usr/sbin/nologin flyflor; fi
if ! id -u flyflorweb >/dev/null 2>&1; then useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin flyflorweb; fi
install -d -m 0710 -o root -g flyflorweb /run/flyflorlink
root=/var/lib/flyflor/root
install -d -m 0755 "$root" "$root/usr" "$root/etc" "$root/opt" "$root/workspace" "$root/dev" "$root/proc" "$root/run"
for part in bin lib lib64; do if ! test -L "$root/$part"; then ln -s "usr/$part" "$root/$part"; fi; done
id=$(id -u flyflor)
group=$(id -g flyflor)
printf 'root:x:0:0:root:/root:/bin/sh\nflyflor:x:%s:%s:Flyflor:/workspace/flyflor:/bin/bash\n' "$id" "$group" > "$root/etc/passwd"
printf 'root:x:0:\nflyflor:x:%s:\n' "$group" > "$root/etc/group"
printf '127.0.0.1 localhost\n' > "$root/etc/hosts"
install -d -m 0700 -o flyflor -g flyflor /var/lib/flyflor/work /var/lib/flyflor/artifacts
chmod -R u=rwX,go=rX "$release"
chmod 0755 kernel/app kernel/bun
old=$(readlink "$base/current" || true)
activate(){
  ln -s "$1" "$base/next.$$"
  mv -Tf "$base/next.$$" "$base/current"
  install -m 0644 "$1/kernel.service" /etc/systemd/system/flyflor.service
  install -m 0644 "$1/web.service" /etc/systemd/system/flyflorweb.service
  install -d -m 0755 /etc/systemd/system/flyflorweb.service.d
  dropin=/etc/systemd/system/flyflorweb.service.d/provider.conf
  if test -s /etc/flyflor/model.cred; then
    printf '%s\n' '[Service]' 'LoadCredentialEncrypted=model:/etc/flyflor/model.cred' > "$dropin.new"
    mv -f "$dropin.new" "$dropin"
  elif test -f "$dropin"; then
    unlink "$dropin"
  fi
  systemctl daemon-reload
  systemctl restart flyflorweb.service
  systemctl start flyflor.service
}
rollback(){
 if test -n "$old" && test -d "$old";then activate "$old";else systemctl stop flyflor.service flyflorweb.service;fi
}
trap 'trap - EXIT; rollback' EXIT
activate "$release"
systemctl is-active flyflorweb.service flyflor.service
test -S /run/flyflorprovider/model.sock
test -S /run/flyfloragent/client.sock
systemctl enable flyflorweb.service flyflor.service
trap - EXIT
