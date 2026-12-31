#!/bin/sh
set -eu
cd /opt/flyflor/current
file=/etc/caddy/conf.d/flyflor.caddy
backup=/etc/flyflor/site.previous
if test -f "$file"; then install -m 0600 "$file" "$backup";fi
install -m 0640 -o root -g caddy site.caddy "$file.new"
mv -f "$file.new" "$file"
if ! caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || ! systemctl reload caddy;then
 if test -f "$backup";then install -m 0640 -o root -g caddy "$backup" "$file";else unlink "$file";fi
 systemctl reload caddy
 exit 1
fi
systemctl is-active caddy.service flyflor.service flyflorweb.service
