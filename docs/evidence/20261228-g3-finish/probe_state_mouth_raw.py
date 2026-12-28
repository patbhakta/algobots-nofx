import json, subprocess, urllib.request

TOK = open("/tmp/probe_jwt").read().strip()

def get(url):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + TOK})
    return json.load(urllib.request.urlopen(req, timeout=120))

raw_path = "/var/lib/docker/volumes/algobots_demostate/_data/decision_log.jsonl"
raw_rows = [json.loads(l) for l in subprocess.run(["tail", "-40", raw_path],
            capture_output=True, text=True).stdout.strip().splitlines()]

report = {}
for acct in ("coin", "patb"):
    mouth = get(f"http://100.82.57.72:8000/demo/api/engine/decisions?account={acct}&limit=8")
    md = mouth["decisions"]
    mouth_by_id = {r.get("decision_id"): r for r in md}
    diffs, checked = 0, 0
    for rr in reversed(raw_rows):
        did = rr.get("decision_id") or ""
        if not did.startswith(acct + ":"):
            continue
        m = mouth_by_id.get(did)
        if not m:
            continue
        checked += 1
        for f in ("side", "qty", "stake", "pnl", "won", "outcome", "event"):
            a, b = rr.get(f), m.get(f)
            if a is not None and b is not None and str(a) != str(b):
                diffs += 1
                print(f"DIFF {did} {f}: raw={a} mouth={b}")
        # raw carries decision status + nested execution.status; the mouth
        # (engine.decisions/1) flattens execution.status into execution_status
        raw_exec = (rr.get("execution") or {}).get("status")
        if raw_exec and m.get("execution_status") and str(raw_exec) != str(m["execution_status"]):
            diffs += 1
            print(f"DIFF {did} execution: raw={raw_exec} mouth={m['execution_status']}")
    state = get("http://100.82.57.72:8000/demo/api/state")
    st = state["strategies"][acct]["last_decision"]
    latest = md[0]
    agree = (st["event"] == latest["event"] and st["status"] == latest["status"]
             and st["side"] == latest["side"])
    report[acct] = dict(checked=checked, diffs=diffs, agree=agree,
                        state_event=st["event"], mouth_event=latest["event"])
    print(acct, report[acct])

print("VERDICT:", "PASS" if all(v["diffs"] == 0 and v["checked"] > 0 and v["agree"]
      for v in report.values()) else "FAIL")
