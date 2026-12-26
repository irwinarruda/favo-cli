#!/bin/sh
name=${0##*/}
[ -n "$FAKE_LOG" ] && echo "$name $1 $2" >> "$FAKE_LOG"
[ -n "$T_START" ] && sleep $T_START
net() { [ -n "$T_NET" ] && sleep $T_NET; }
case "$name $1" in
  "claude --version") echo "2.1.316 (Claude Code)";;
  "codex --version") echo "codex-cli 0.1.0";;
  "agy --version") echo "1.5.14";;
  "opencode --version") echo "opencode v2.2.5";;
  "opencode --help") echo "--standalone  Run with a private server";;
  "opencode auth") echo "OpenAI  OAuth  stored";;
  "claude auth") echo '{"loggedIn":true,"email":"bee@hive.dev","subscriptionType":"max"}';;
  "claude -p") while read -r l; do case "$l" in
      *'"initialize"'*) echo '{"type":"control_response","response":{"subtype":"success","request_id":"init","response":{}}}';;
      *get_usage*) net; echo '{"type":"control_response","response":{"subtype":"success","request_id":"usage","response":{"rate_limits_available":true,"rate_limits":{"five_hour":{"utilization":32,"resets_at":"2027-01-01T00:00:00.000000+00:00"}}}}}';;
    esac; done;;
  "codex app-server") while read -r l; do case "$l" in
      *account/read*) echo '{"id":2,"result":{"account":{"type":"chatgpt","email":"bee@hive.dev","planType":"plus"}}}';;
      *rateLimits*) id=${l#*\"id\":}; id=${id%%,*}; net; echo "{\"id\":$id,\"result\":{\"rateLimits\":{\"limitId\":\"codex\",\"primary\":{\"usedPercent\":10,\"windowDurationMins\":300,\"resetsAt\":1799000000}}}}";;
      *'"initialize"'*) echo '{"id":1,"result":{}}';;
    esac; done;;
  "agy acp") while read -r l; do case "$l" in
      *session/list*) [ "$3" = --log-file ] && echo 'applyAuthResult: email=bee@hive.dev, authMethod=consumer, quotaProject=' > "$4"; echo '{"jsonrpc":"2.0","id":2,"result":{"sessions":[]}}';;
      *'"authenticate"'*) net; echo '{"jsonrpc":"2.0","id":3,"result":{"_meta":{"antigravity":{"tier":{"name":"Google AI Pro"}}}}}';;
      *'"initialize"'*) echo '{"jsonrpc":"2.0","id":1,"result":{}}';;
    esac; done;;
  "agy -p") net; echo '{"conversation_id":"","status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-5h","window":"5h","remaining_fraction":0.77,"reset_time":"2027-01-01T00:00:00Z"}]}]}}}';;
esac
