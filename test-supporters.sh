#!/usr/bin/env bash
# Owner diagnostic: verify the supporter/webhook pipeline and panel API.
set -uo pipefail
API=http://192.168.0.14:8898
SECRET=$(cat /home/shaggy/relaybot/.api_secret 2>/dev/null)
WEB=https://shaggyze.website/RelayBot
pass=0; fail=0
ok(){ echo "PASS: $1"; pass=$((pass+1)); }
no(){ echo "FAIL: $1"; fail=$((fail+1)); }
j(){ python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('$1',''))" 2>/dev/null; }

call(){ curl -s --max-time 15 -X POST "$API" -d "{\"secret\":\"$SECRET\",\"action\":\"$1\",\"actor\":{\"is_owner\":true}}"; }

echo "== bot API =="
[ -n "$SECRET" ] && ok "secret file present" || no "secret file missing"
pong=$(curl -s --max-time 10 -X POST "$API" -d "{\"secret\":\"$SECRET\",\"action\":\"ping\"}" | j pong)
[ "$pong" = "True" ] && ok "ping" || no "ping (bot API down?)"

echo "== supporter counts =="
stats=$(call stats)
patrons_bot=$(echo "$stats" | j patrons)
voters_bot=$(echo "$stats" | j voters)
donors=$(echo "$stats" | j donorTotal)
guilds=$(echo "$stats" | j guilds)
echo "  bot: patrons=$patrons_bot voters=$voters_bot donorTotal=$donors guilds=$guilds"

echo "== file vs bot =="
patrons_file=$(curl -s --max-time 10 "$WEB/patrons.txt" | tr ' ' '\n' | grep -cE '^[0-9]+$')
voters_file=$(curl -s --max-time 10 "$WEB/voters.txt" | grep -cE '^[0-9]+,')
echo "  files: patrons.txt=$patrons_file voters.txt=$voters_file"
[ "$patrons_file" = "$patrons_bot" ] && ok "patrons.txt matches bot" || no "patrons.txt=$patrons_file but bot=$patrons_bot (run Refresh)"

echo "== live refresh =="
r=$(call supporter_refresh | j refreshed)
[ "$r" = "True" ] && ok "supporter_refresh ran" || no "supporter_refresh failed"

echo "== homepage count =="
hp=$(curl -s --max-time 15 "$WEB/" | grep -oE '[0-9]+ supporters' | head -1)
[ -n "$hp" ] && ok "homepage shows '$hp'" || no "homepage count missing"

echo "== webhook.php reachable (top.gg test payload) =="
wc=$(curl -s --max-time 10 -o /dev/null -w "%{http_code}" "$WEB/webhook.php" -H "Content-Type: application/json" -d '{"type":"test"}')
[ "$wc" = "403" ] && ok "webhook rejects unauthorized (403 expected without secret)" || echo "  webhook.php returned HTTP $wc"

echo "== webhooks (patreon + top.gg) =="
LOG=/mnt/i_drive/www/RelayBot/log.txt
WH=/mnt/i_drive/www/RelayBot/webhook.php
if [ -r "$LOG" ]; then
  last_topgg=$(grep -n "Top.gg Webhook" "$LOG" | tail -1 | cut -d: -f1)
  last_patreon=$(grep -niE "patreon" "$LOG" | tail -1 | cut -d: -f1)
  [ -n "$last_topgg" ] && ok "top.gg has hit the webhook (log line $last_topgg)" || no "no top.gg hits in log"
  [ -n "$last_patreon" ] && ok "patreon has hit the webhook (log line $last_patreon)" || echo "  note: no patreon hits in log yet (no patron events since log start)"
else
  echo "  log.txt not readable here; run as a user with access"
fi
# live handler tests, secrets read at runtime (never stored in this script)
TOPGG=$(grep -oP "topgg_secret = '\K[^']+" "$WH" 2>/dev/null)
PAT=$(grep -oP "patreon_secret = '\K[^']+" "$WH" 2>/dev/null)
if [ -n "$TOPGG" ]; then
  tg=$(curl -s --max-time 10 "$WEB/webhook.php" -H "Authorization: $TOPGG" -H "Content-Type: application/json" -d '{"type":"test"}')
  echo "$tg" | grep -qi "test received" && ok "top.gg handler responds to test payload" || no "top.gg test: $tg"
fi
if [ -n "$PAT" ]; then
  body='{"data":{"attributes":{"currently_entitled_amount_cents":0}},"included":[{"type":"user","attributes":{"social_connections":{"discord":{"user_id":"1"}}}}]}'
  sig=$(printf '%s' "$body" | openssl dgst -md5 -hmac "$PAT" | sed 's/^.*= //')
  pr=$(curl -s --max-time 10 "$WEB/webhook.php" -H "X-Patreon-Signature: $sig" -H "X-Patreon-Event: members:pledge:update" -H "Content-Type: application/json" --data-binary "$body")
  echo "$pr" | grep -qiE "patron 1|low pledge" && ok "patreon signature verified and handler ran (no real patron changed)" || no "patreon test: $pr"
fi

echo "----"
echo "PASS=$pass FAIL=$fail"
[ "$fail" = "0" ] && echo "ALL GOOD" || echo "SEE FAILURES ABOVE"
