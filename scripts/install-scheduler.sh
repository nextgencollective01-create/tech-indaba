#!/bin/zsh
set -euo pipefail
ROOT="/Users/Zots/Developer/tech-indaba"
PLIST="$HOME/Library/LaunchAgents/co.za.techindaba.pipeline.plist"
mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/output"
chmod +x "$ROOT/scripts/tech-indaba-scheduler.sh"
cat > "$PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>co.za.techindaba.pipeline</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>${ROOT}/scripts/tech-indaba-scheduler.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${ROOT}/output/scheduler.log</string>
  <key>StandardErrorPath</key>
  <string>${ROOT}/output/scheduler.err.log</string>
</dict>
</plist>
EOF
UID_NUM="$(id -u)"
launchctl bootout "gui/${UID_NUM}/co.za.techindaba.pipeline" 2>/dev/null || true
launchctl bootstrap "gui/${UID_NUM}" "$PLIST"
launchctl enable "gui/${UID_NUM}/co.za.techindaba.pipeline"
echo "Installed and started co.za.techindaba.pipeline"
