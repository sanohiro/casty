#!/bin/bash
set -eu
lab=$1
unset SSH_CONNECTION SSH_CLIENT SSH_TTY TMUX TERM_PROGRAM
exec /Applications/kitty.app/Contents/MacOS/kitty --config NONE --start-as=minimized --title 'casty replay' \
  -o font_size=8 -o initial_window_width=164c -o initial_window_height=44c -o remember_window_size=no \
  -o confirm_os_window_close=0 -o macos_quit_when_last_window_closed=yes \
  "$(command -v node)" "$PWD/scripts/v8/dynamic-terminal.mjs" "$lab" batch
