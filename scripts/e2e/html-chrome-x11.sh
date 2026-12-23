#!/usr/bin/env bash
# Real Kitilix/X11 smoke test, only local pages and a disposable Casty profile.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
: "${KITILIX:?Set KITILIX to the Kitilix executable}"
: "${CASTY_HEADLESS_SHELL:?Set CASTY_HEADLESS_SHELL to the Chrome headless shell}"
node=$(command -v node)
if [[ ${CASTY_HTML_XVFB:-0} != 1 ]]; then
  exec env CASTY_HTML_XVFB=1 xvfb-run -a -s '-screen 0 1280x800x24' "$0" "$@"
fi
d=$(mktemp -d)
echo "Test artifacts: $d"
mkdir -p "$d/home" "$d/xdg" "$d/www"
export XDG_CONFIG_HOME="$d/xdg"
mkdir -p "$XDG_CONFIG_HOME/kitilix"
printf "shell /bin/bash --noprofile --norc\n" > "$XDG_CONFIG_HOME/kitilix/kitty.conf"
cat > "$d/www/index.html" <<'HTML'
<!doctype html><meta charset="UTF-8"><title>FIRSTTAB</title>
<h1>FIRSTPAGE</h1><p>Isolated local fixture</p>
<button onclick="document.getElementById('result').textContent=prompt('Type your preferred name','roby-default') ?? 'canceled'">PROMPTTEST</button>
<a href="second.html" target="_blank">OPENSECOND</a>
<p id="result">Waiting</p>
HTML
echo '<!doctype html><title>SECONDTAB</title><h1>SECONDPAGE</h1>' > "$d/www/second.html"
python3 -u -m http.server 0 --bind 127.0.0.1 --directory "$d/www" >"$d/http.log" 2>&1 &
server=$!
"$KITILIX" --fresh >"$d/kitilix.log" 2>&1 &
kp=$!
trap 'kill "$kp" "$server" 2>/dev/null || true' EXIT
for i in {1..30}; do
  port=$(sed -nE 's/.* port ([0-9]+) .*/\1/p' "$d/http.log" | head -1)
  [[ -n $port ]] && break
  sleep .1
done
[[ -n $port ]]
w=$(timeout 10 xdotool search --sync --onlyvisible --class kitilix | head -1)
xdotool windowsize "$w" 1100 720
xdotool windowfocus --sync "$w"
printf -v cmd 'env HOME=%q %q %q %q --headless-shell %q 2>%q' "$d/home" "$node" "$repo/bin/casty.js" "http://127.0.0.1:$port/" "$CASTY_HEADLESS_SHELL" "$d/casty.log"
sleep .5
printf "%s" "$cmd" | xclip -selection clipboard
xdotool key ctrl+shift+v
sleep .2
xdotool key Return
snap() { import -window "$w" "$d/$1.png"; }
wait_for() {
  local name=$1 word=$2
  for i in {1..20}; do
    snap "$name"
    if tesseract "$d/$name.png" stdout --psm 11 2>/dev/null | grep -qi -- "$word"; then return; fi
    sleep .25
  done
  echo "Missing $word in $name"; tail -40 "$d/casty.log"; return 1
}
click_word() {
  local name=$1 word=$2 ymin=${3:-0}
  snap "$name"
  local pos
  pos=$(tesseract "$d/$name.png" stdout --psm 11 tsv 2>/dev/null | awk -F '\t' -v s="$word" -v y="$ymin" 'tolower($12)==tolower(s) && $8>=y{print int($7+$9/2),int($8+$10/2);exit}')
  [[ -n $pos ]] || { echo "Cannot locate $word"; return 1; }
  read -r x y <<< "$pos"
  xdotool mousemove --window "$w" "$x" "$y" click 1
}
wait_for initial FIRSTPAGE
wait_for initial FIRSTTAB
echo 'Initial page and top tab visible'
click_word click_prompt PROMPTTEST
wait_for prompt roby-default
xdotool type --clearmodifiers 'edited-roby'
wait_for prompt_edited edited-roby
click_word accept Enter
wait_for accepted edited-roby
# Ensure the card vanished and the value appeared in the page itself.
if tesseract "$d/accepted.png" stdout 2>/dev/null | grep -qi 'Type your preferred name'; then
  sleep 1; snap accepted; if tesseract "$d/accepted.png" stdout 2>/dev/null | grep -qi 'Type your preferred name'; then echo 'Prompt did not close'; exit 1; fi
fi
echo 'Native prompt edited and accepted using graphical button'
click_word prompt_again PROMPTTEST
wait_for cancel_prompt roby-default
click_word cancel Cancel
wait_for canceled canceled
echo 'Native prompt canceled'
click_word open_second OPENSECOND
wait_for second SECONDPAGE
wait_for second SECONDTAB
# The first Casty tab is the first 25 cells at the top of its own pane.
xdotool mousemove --window "$w" 100 97 click 1
wait_for first FIRSTPAGE
echo 'New tab and graphical tab switching'
xdotool mousemove --window "$w" 400 132 click 1
xdotool type --clearmodifiers "http://127.0.0.1:$port/second.html"
xdotool key Return
wait_for typed_address SECONDPAGE
xdotool mousemove --window "$w" 27 132 click 1
wait_for history_back FIRSTPAGE
echo 'Graphical address editing and Back button'
# Menu opens below the right-hand toolbar, not over the address field.
xdotool mousemove --window "$w" 1074 132 click 1
wait_for right_menu Bookmarks
wait_for right_menu Settings
click_word bookmark_add Add 140
for i in {1..30}; do
  [[ -s "$d/home/.casty/bookmarks.json" ]] && break
  sleep .1
done
python3 - "$d/home/.casty/bookmarks.json" <<'PYTEST'
import json,sys
data=json.load(open(sys.argv[1]))
assert any(b['name']=='FIRSTTAB' and b['url'].startswith('http://127.0.0.1:') for b in data)
PYTEST
xdotool mousemove --window "$w" 1034 132 click 1
wait_for bookmarks_page 'Search bookmarks'
wait_for bookmarks_page IRSTTAB
xdotool mousemove --window "$w" 27 132 click 1
wait_for after_bookmarks FIRSTPAGE
xdotool mousemove --window "$w" 1074 132 click 1
wait_for menu_settings Settings
click_word open_settings Settings 140
wait_for settings_page 'Search URL prefix'
xdotool mousemove --window "$w" 27 132 click 1
wait_for after_settings FIRSTPAGE
echo 'Right menu, add/list bookmarks and Settings verified'

xdotool windowsize "$w" 900 600
wait_for resized FIRSTPAGE
click_word resize_prompt PROMPTTEST
wait_for resize_dialog roby-default
xdotool key Escape
wait_for resized_again canceled
echo 'Resize and page hit testing'
xdotool key ctrl+q
echo 'PASS: HTML chrome, modal, tabs, resize'
