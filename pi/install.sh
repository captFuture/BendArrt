#!/bin/bash
# Runs on the Pi. Puts the uploaded app in place; on the first run also adds the nginx site.
# Touches neither Klipper nor Moonraker nor Mainsail, so it is safe while a drawing is running.
set -euo pipefail

new="$HOME/bendarrt-upload"
app="$HOME/bendarrt"
site=/etc/nginx/sites-available/bendarrt
link=/etc/nginx/sites-enabled/bendarrt

[ -f "$new/dist/index.html" ] || { echo "In $new liegt keine fertige App." >&2; exit 1; }

chmod -R a+rX "$new/dist"
rm -rf "$app.old"
if [ -d "$app" ]; then mv "$app" "$app.old"; fi
mv "$new/dist" "$app"
rm -rf "$app.old"

conf="$(sed -e "s|__HOME__|$HOME|" -e 's/\r$//' "$new/pi/nginx.conf")"
if [ ! -e "$link" ] || [ "$conf" != "$(cat "$site" 2>/dev/null)" ]; then
    echo "nginx wird eingerichtet, dafür braucht sudo eventuell das Passwort."
    backup="$(cat "$site" 2>/dev/null || true)"
    echo "$conf" | sudo tee "$site" > /dev/null
    sudo ln -sfn "$site" "$link"
    if ! sudo nginx -t; then
        # Leave nginx as it was, otherwise Mainsail would not come back after a reboot
        if [ -n "$backup" ]; then echo "$backup" | sudo tee "$site" > /dev/null
        else sudo rm -f "$link" "$site"; fi
        echo "nginx hat die Konfiguration abgelehnt, sie wurde zurückgenommen." >&2
        exit 1
    fi
    sudo systemctl reload nginx
fi
rm -rf "$new"
echo "Fertig: http://$(hostname -I | awk '{print $1}'):8090"
