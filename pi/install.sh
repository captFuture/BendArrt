#!/bin/bash
# Installs the uploaded app on the Pi. The first run also adds the nginx site.
# This script does not change Klipper, Moonraker or Mainsail.
set -euo pipefail

new="$HOME/bendarrt-upload"
app="$HOME/bendarrt"
site=/etc/nginx/sites-available/bendarrt
link=/etc/nginx/sites-enabled/bendarrt

[ -f "$new/dist/index.html" ] || { echo "There is no built app in $new." >&2; exit 1; }

chmod -R a+rX "$new/dist"
rm -rf "$app.old"
if [ -d "$app" ]; then mv "$app" "$app.old"; fi
mv "$new/dist" "$app"
rm -rf "$app.old"

conf="$(sed -e "s|__HOME__|$HOME|" -e 's/\r$//' "$new/pi/nginx.conf")"
if [ ! -e "$link" ] || [ "$conf" != "$(cat "$site" 2>/dev/null)" ]; then
    echo "The script configures nginx. sudo can ask for the password."
    backup="$(cat "$site" 2>/dev/null || true)"
    echo "$conf" | sudo tee "$site" > /dev/null
    sudo ln -sfn "$site" "$link"
    if ! sudo nginx -t; then
        # Restore the old configuration. With an incorrect one, Mainsail does not start after a reboot.
        if [ -n "$backup" ]; then echo "$backup" | sudo tee "$site" > /dev/null
        else sudo rm -f "$link" "$site"; fi
        echo "nginx rejected the configuration. The script restored the old one." >&2
        exit 1
    fi
    sudo systemctl reload nginx
fi
rm -rf "$new"
echo "Done: http://$(hostname -I | awk '{print $1}'):8090"
