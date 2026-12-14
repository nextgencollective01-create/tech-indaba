#!/bin/zsh
cd /Users/Zots/Developer/tech-indaba || exit 1
export PATH="/opt/homebrew/bin:/usr/bin:/bin"
# -i keeps the Mac from idle-sleeping, including on battery. -s blocks system sleep while plugged in.
# The display can still turn off. Closing the lid sleeps a MacBook; leave it open or use an external display.
exec /usr/bin/caffeinate -i -m -s -- env -u PLAYWRIGHT_BROWSERS_PATH /opt/homebrew/bin/node node_modules/tsx/dist/cli.mjs src/schedule.ts
